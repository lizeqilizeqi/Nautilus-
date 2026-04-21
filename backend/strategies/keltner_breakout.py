"""
Keltner-style channel breakout: EMA of typical price ± ATR multiple.

Common in trend-following literature (volatility-scaled bands vs fixed Donchian width).
Long when close breaks above upper band; short below lower band.
"""

from decimal import Decimal

from nautilus_trader.config import StrategyConfig
from nautilus_trader.core.data import Data
from nautilus_trader.indicators.averages import ExponentialMovingAverage, MovingAverageType
from nautilus_trader.indicators.volatility import AverageTrueRange
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.enums import OrderSide
from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.instruments import Instrument
from nautilus_trader.trading.strategy import Strategy


class KeltnerBreakoutConfig(StrategyConfig, frozen=True):
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    ema_period: int = 20
    atr_period: int = 14
    channel_mult: float = 2.0
    trade_size: Decimal = Decimal("100000")


class KeltnerBreakoutStrategy(Strategy):
    def __init__(self, config: KeltnerBreakoutConfig) -> None:
        super().__init__(config)
        self.instrument_id = InstrumentId.from_str(config.instrument_id)
        self.bar_type = BarType.from_str(config.bar_type)
        self.trade_size = config.trade_size
        self.channel_mult = float(config.channel_mult)
        self.mid = ExponentialMovingAverage(config.ema_period)
        self.atr = AverageTrueRange(config.atr_period, MovingAverageType.WILDER)
        self.instrument: Instrument | None = None

    def on_start(self) -> None:
        self.instrument = self.cache.instrument(self.instrument_id)
        if self.instrument is None:
            self.log.error(f"Instrument not found: {self.instrument_id}")
            self.stop()
            return
        self.subscribe_bars(self.bar_type)
        self.log.info(
            f"Keltner breakout started — ema={self.config.ema_period} "
            f"atr={self.config.atr_period} mult={self.channel_mult}"
        )

    def on_bar(self, bar: Bar) -> None:
        tp = (float(bar.high) + float(bar.low) + float(bar.close)) / 3.0
        self.mid.update_raw(tp)
        self.atr.handle_bar(bar)
        if not self.mid.initialized or not self.atr.initialized:
            return

        mid = float(self.mid.value)
        atr_v = float(self.atr.value)
        upper = mid + self.channel_mult * atr_v
        lower = mid - self.channel_mult * atr_v
        close = float(bar.close)

        if close > upper:
            for p in self.cache.positions_open(instrument_id=self.instrument_id):
                if p.is_short:
                    self.close_position(p)
            if self.portfolio.is_flat(self.instrument_id):
                self._buy()
        elif close < lower:
            for p in self.cache.positions_open(instrument_id=self.instrument_id):
                if p.is_long:
                    self.close_position(p)
            if self.portfolio.is_flat(self.instrument_id):
                self._sell()

    def _buy(self) -> None:
        assert self.instrument is not None
        order = self.order_factory.market(
            instrument_id=self.instrument_id,
            order_side=OrderSide.BUY,
            quantity=self.instrument.make_qty(self.trade_size),
        )
        self.submit_order(order)

    def _sell(self) -> None:
        assert self.instrument is not None
        order = self.order_factory.market(
            instrument_id=self.instrument_id,
            order_side=OrderSide.SELL,
            quantity=self.instrument.make_qty(self.trade_size),
        )
        self.submit_order(order)

    def on_data(self, data: Data) -> None:
        pass

    def on_stop(self) -> None:
        self.close_all_positions(self.instrument_id)
        self.unsubscribe_bars(self.bar_type)
