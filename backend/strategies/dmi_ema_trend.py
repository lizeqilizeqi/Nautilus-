"""
Directional Movement (+DI / −DI from ``DirectionalMovement``) aligned with EMA trend.

When +DI dominates −DI and price sits in a fast>slow EMA uptrend, go long; mirror for shorts.
This is a compact alternative to a full ADX filter when only DI direction is needed.
"""

from decimal import Decimal

from nautilus_trader.config import StrategyConfig
from nautilus_trader.core.data import Data
from nautilus_trader.indicators.averages import ExponentialMovingAverage
from nautilus_trader.indicators.trend import DirectionalMovement
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.enums import OrderSide
from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.instruments import Instrument
from nautilus_trader.trading.strategy import Strategy


class DmiEmaTrendConfig(StrategyConfig, frozen=True):
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    dm_period: int = 14
    fast_period: int = 8
    slow_period: int = 21
    min_di_sum: float = 0.0
    trade_size: Decimal = Decimal("100000")


class DmiEmaTrendStrategy(Strategy):
    def __init__(self, config: DmiEmaTrendConfig) -> None:
        super().__init__(config)
        self.instrument_id = InstrumentId.from_str(config.instrument_id)
        self.bar_type = BarType.from_str(config.bar_type)
        self.trade_size = config.trade_size
        self.min_di_sum = float(config.min_di_sum)
        self.dm = DirectionalMovement(config.dm_period)
        self.fast = ExponentialMovingAverage(config.fast_period)
        self.slow = ExponentialMovingAverage(config.slow_period)
        self.instrument: Instrument | None = None

    def on_start(self) -> None:
        self.instrument = self.cache.instrument(self.instrument_id)
        if self.instrument is None:
            self.log.error(f"Instrument not found: {self.instrument_id}")
            self.stop()
            return
        self.subscribe_bars(self.bar_type)
        self.log.info(
            f"DMI+EMA trend started — dm={self.config.dm_period} "
            f"fast={self.config.fast_period} slow={self.config.slow_period}"
        )

    def on_bar(self, bar: Bar) -> None:
        self.dm.handle_bar(bar)
        self.fast.handle_bar(bar)
        self.slow.handle_bar(bar)
        if not self.dm.initialized or not self.fast.initialized or not self.slow.initialized:
            return

        pos = float(self.dm.pos)
        neg = float(self.dm.neg)
        if pos + neg < self.min_di_sum:
            return

        close = float(bar.close)
        f = float(self.fast.value)
        s = float(self.slow.value)

        if pos > neg and f > s and close > s:
            for p in self.cache.positions_open(instrument_id=self.instrument_id):
                if p.is_short:
                    self.close_position(p)
            if self.portfolio.is_flat(self.instrument_id):
                self._buy()
        elif neg > pos and f < s and close < s:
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
