"""
Stochastic %K / %D oscillator — more frequent signals than plain RSI on the same bar size.

Conservative variant: require %K and %D to be in the same extreme zone when the cross happens,
reducing random crosses in the middle of the range.
"""

from decimal import Decimal

from nautilus_trader.config import StrategyConfig
from nautilus_trader.core.data import Data
from nautilus_trader.indicators.momentum import Stochastics
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.enums import OrderSide
from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.instruments import Instrument
from nautilus_trader.trading.strategy import Strategy


class StochScalpConfig(StrategyConfig, frozen=True):
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    period_k: int = 9
    period_d: int = 3
    slowing: int = 3
    oversold: float = 25.0
    overbought: float = 75.0
    trade_size: Decimal = Decimal("100000")


class StochScalpStrategy(Strategy):
    """
    Long: %K crosses above %D while both are below oversold threshold.
    Short: %K crosses below %D while both are above overbought threshold.
    """

    def __init__(self, config: StochScalpConfig) -> None:
        super().__init__(config)
        self.instrument_id = InstrumentId.from_str(config.instrument_id)
        self.bar_type = BarType.from_str(config.bar_type)
        self.trade_size = config.trade_size
        self.oversold = float(config.oversold)
        self.overbought = float(config.overbought)
        self.stoch = Stochastics(config.period_k, config.period_d, slowing=config.slowing)
        self._prev_k: float | None = None
        self._prev_d: float | None = None
        self.instrument: Instrument | None = None

    def on_start(self) -> None:
        self.instrument = self.cache.instrument(self.instrument_id)
        if self.instrument is None:
            self.log.error(f"Instrument not found: {self.instrument_id}")
            self.stop()
            return
        self.subscribe_bars(self.bar_type)
        self.log.info(
            f"Stochastic scalp strategy started — K={self.config.period_k} D={self.config.period_d} "
            f"slowing={self.config.slowing}"
        )

    def on_bar(self, bar: Bar) -> None:
        self.stoch.handle_bar(bar)
        if not self.stoch.initialized:
            return

        k = float(self.stoch.value_k)
        d = float(self.stoch.value_d)
        pk = self._prev_k
        pd = self._prev_d

        if pk is not None and pd is not None:
            cross_up = pk <= pd and k > d
            cross_dn = pk >= pd and k < d
            if cross_up and k < self.oversold and d < self.oversold:
                self._close_shorts()
                if self.portfolio.is_flat(self.instrument_id):
                    self._buy()
            elif cross_dn and k > self.overbought and d > self.overbought:
                self._close_longs()
                if self.portfolio.is_flat(self.instrument_id):
                    self._sell()

        self._prev_k = k
        self._prev_d = d

    def _close_longs(self) -> None:
        for pos in self.cache.positions_open(instrument_id=self.instrument_id):
            if pos.is_long:
                self.close_position(pos)

    def _close_shorts(self) -> None:
        for pos in self.cache.positions_open(instrument_id=self.instrument_id):
            if pos.is_short:
                self.close_position(pos)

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
