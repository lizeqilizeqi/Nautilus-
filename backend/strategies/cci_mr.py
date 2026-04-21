"""
CCI mean-reversion — common in oscillator / futures scalping literature.

Long: CCI crosses up through ``oversold`` (e.g. −100). Short: CCI crosses down through ``overbought`` (e.g. +100).
"""

from decimal import Decimal

from nautilus_trader.config import StrategyConfig
from nautilus_trader.core.data import Data
from nautilus_trader.indicators.averages import MovingAverageType
from nautilus_trader.indicators.momentum import CommodityChannelIndex
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.enums import OrderSide
from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.instruments import Instrument
from nautilus_trader.trading.strategy import Strategy


class CCIMeanReversionConfig(StrategyConfig, frozen=True):
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    cci_period: int = 20
    cci_oversold: float = -100.0
    cci_overbought: float = 100.0
    trade_size: Decimal = Decimal("100000")


class CCIMeanReversionStrategy(Strategy):
    def __init__(self, config: CCIMeanReversionConfig) -> None:
        super().__init__(config)
        self.instrument_id = InstrumentId.from_str(config.instrument_id)
        self.bar_type = BarType.from_str(config.bar_type)
        self.trade_size = config.trade_size
        self.oversold = float(config.cci_oversold)
        self.overbought = float(config.cci_overbought)
        self.cci = CommodityChannelIndex(config.cci_period, 0.015, MovingAverageType.SIMPLE)
        self._prev_cci: float | None = None
        self.instrument: Instrument | None = None

    def on_start(self) -> None:
        self.instrument = self.cache.instrument(self.instrument_id)
        if self.instrument is None:
            self.log.error(f"Instrument not found: {self.instrument_id}")
            self.stop()
            return
        self.subscribe_bars(self.bar_type)
        self.log.info(
            f"CCI mean-reversion started — period={self.config.cci_period} "
            f"oversold={self.oversold} overbought={self.overbought}"
        )

    def on_bar(self, bar: Bar) -> None:
        self.cci.handle_bar(bar)
        if not self.cci.initialized:
            return

        cur = float(self.cci.value)
        prev = self._prev_cci

        if prev is not None:
            if prev < self.oversold <= cur:
                self._close_shorts()
                if self.portfolio.is_flat(self.instrument_id):
                    self._buy()
            elif prev > self.overbought >= cur:
                self._close_longs()
                if self.portfolio.is_flat(self.instrument_id):
                    self._sell()

        self._prev_cci = cur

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
