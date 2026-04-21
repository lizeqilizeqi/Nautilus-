"""
MACD-style crossover strategy for NautilusTrader BacktestEngine.

Uses the library's ``MovingAverageConvergenceDivergence`` (fast EMA − slow EMA)
plus an exponential moving average of that spread as the "signal" line.
"""

from decimal import Decimal

from nautilus_trader.config import StrategyConfig
from nautilus_trader.indicators.averages import ExponentialMovingAverage
from nautilus_trader.indicators.averages import MovingAverageType
from nautilus_trader.indicators.trend import MovingAverageConvergenceDivergence
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.enums import OrderSide
from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.instruments import Instrument
from nautilus_trader.trading.strategy import Strategy


class MACDStrategyConfig(StrategyConfig, frozen=True):
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    fast_period: int = 12
    slow_period: int = 26
    signal_period: int = 9
    trade_size: Decimal = Decimal("100000")


class MACDStrategy(Strategy):
    """MACD line vs signal line crossover (backtest-friendly)."""

    def __init__(self, config: MACDStrategyConfig) -> None:
        super().__init__(config)
        self.instrument_id = InstrumentId.from_str(config.instrument_id)
        self.bar_type = BarType.from_str(config.bar_type)
        self.trade_size = config.trade_size

        self.macd = MovingAverageConvergenceDivergence(
            config.fast_period,
            config.slow_period,
            MovingAverageType.EXPONENTIAL,
        )
        self.signal = ExponentialMovingAverage(config.signal_period)
        self._prev_macd: float | None = None
        self._prev_signal: float | None = None
        self.instrument: Instrument | None = None

    def on_start(self) -> None:
        self.instrument = self.cache.instrument(self.instrument_id)
        if self.instrument is None:
            self.log.error(f"Instrument not found: {self.instrument_id}")
            self.stop()
            return
        self.subscribe_bars(self.bar_type)
        self.log.info(
            f"MACD strategy started — fast={self.config.fast_period} "
            f"slow={self.config.slow_period} signal={self.config.signal_period}"
        )

    def on_bar(self, bar: Bar) -> None:
        self.macd.handle_bar(bar)
        if not self.macd.initialized:
            return

        macd_val = float(self.macd.value)
        self.signal.update_raw(macd_val)
        if not self.signal.initialized:
            self._prev_macd = macd_val
            self._prev_signal = float(self.signal.value)
            return

        signal_val = float(self.signal.value)
        prev_m = self._prev_macd
        prev_s = self._prev_signal

        if prev_m is not None and prev_s is not None:
            if prev_m <= prev_s and macd_val > signal_val:
                if not self.portfolio.is_net_long(self.instrument_id):
                    self._close_shorts()
                    if self.portfolio.is_flat(self.instrument_id):
                        self._buy()
            elif prev_m >= prev_s and macd_val < signal_val:
                if not self.portfolio.is_net_short(self.instrument_id):
                    self._close_longs()
                    if self.portfolio.is_flat(self.instrument_id):
                        self._sell()

        self._prev_macd = macd_val
        self._prev_signal = signal_val

    def _close_shorts(self) -> None:
        for position in self.cache.positions_open(instrument_id=self.instrument_id):
            if position.is_short:
                self.close_position(position)

    def _close_longs(self) -> None:
        for position in self.cache.positions_open(instrument_id=self.instrument_id):
            if position.is_long:
                self.close_position(position)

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

    def on_stop(self) -> None:
        self.close_all_positions(self.instrument_id)
