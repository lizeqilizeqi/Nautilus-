"""
Conservative trend follower with a volatility floor (ATR/close).

Typical use case: directional bias on derivatives-style risk (low leverage mindset in config
elsewhere). Only opens when trend (EMA stack + price vs slow EMA) and volatility are sufficient.
"""

from decimal import Decimal

from nautilus_trader.config import StrategyConfig
from nautilus_trader.core.data import Data
from nautilus_trader.indicators.averages import ExponentialMovingAverage
from nautilus_trader.indicators.averages import MovingAverageType
from nautilus_trader.indicators.volatility import AverageTrueRange
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.enums import OrderSide
from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.instruments import Instrument
from nautilus_trader.trading.strategy import Strategy


class EmaAtrFuturesConfig(StrategyConfig, frozen=True):
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    fast_period: int = 8
    slow_period: int = 21
    atr_period: int = 14
    min_atr_ratio: float = 0.00005
    trade_size: Decimal = Decimal("100000")


class EmaAtrFuturesStrategy(Strategy):
    """
    Long regime: fast EMA > slow EMA, close above slow EMA, ATR/close >= floor → buy if flat.
    Short regime: fast < slow, close below slow, same vol floor → sell if flat.
    Opposite regime closes the existing side first (similar to SMA template).
    """

    def __init__(self, config: EmaAtrFuturesConfig) -> None:
        super().__init__(config)
        self.instrument_id = InstrumentId.from_str(config.instrument_id)
        self.bar_type = BarType.from_str(config.bar_type)
        self.trade_size = config.trade_size
        self.min_atr_ratio = float(config.min_atr_ratio)
        self.fast = ExponentialMovingAverage(config.fast_period)
        self.slow = ExponentialMovingAverage(config.slow_period)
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
            f"EMA+ATR trend strategy started — fast={self.config.fast_period} "
            f"slow={self.config.slow_period} atr={self.config.atr_period}"
        )

    def on_bar(self, bar: Bar) -> None:
        self.fast.handle_bar(bar)
        self.slow.handle_bar(bar)
        self.atr.handle_bar(bar)
        if not self.fast.initialized or not self.slow.initialized or not self.atr.initialized:
            return

        close = float(bar.close)
        if close <= 0:
            return
        atr_ratio = float(self.atr.value) / close
        vol_ok = atr_ratio >= self.min_atr_ratio
        f = float(self.fast.value)
        s = float(self.slow.value)

        if f > s and close > s and vol_ok:
            if not self.portfolio.is_flat(self.instrument_id):
                for p in self.cache.positions_open(instrument_id=self.instrument_id):
                    if p.is_short:
                        self.close_position(p)
            if self.portfolio.is_flat(self.instrument_id):
                self._buy()
        elif f < s and close < s and vol_ok:
            if not self.portfolio.is_flat(self.instrument_id):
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
