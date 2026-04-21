"""
Donchian-style channel breakout (classic trend / “turtle” style on bars).

Long when close exceeds the highest high of the prior ``channel_period`` bars;
short when close falls below the lowest low of that lookback. Uses market orders.
"""

from collections import deque
from decimal import Decimal

from nautilus_trader.config import StrategyConfig
from nautilus_trader.core.data import Data
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.enums import OrderSide
from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.instruments import Instrument
from nautilus_trader.trading.strategy import Strategy


class DonchianBreakoutConfig(StrategyConfig, frozen=True):
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    channel_period: int = 20
    trade_size: Decimal = Decimal("100000")


class DonchianBreakoutStrategy(Strategy):
    def __init__(self, config: DonchianBreakoutConfig) -> None:
        super().__init__(config)
        self.instrument_id = InstrumentId.from_str(config.instrument_id)
        self.bar_type = BarType.from_str(config.bar_type)
        self.trade_size = config.trade_size
        self.channel_period = int(config.channel_period)
        self._highs: deque[float] = deque(maxlen=self.channel_period + 1)
        self._lows: deque[float] = deque(maxlen=self.channel_period + 1)
        self.instrument: Instrument | None = None

    def on_start(self) -> None:
        self.instrument = self.cache.instrument(self.instrument_id)
        if self.instrument is None:
            self.log.error(f"Instrument not found: {self.instrument_id}")
            self.stop()
            return
        self.subscribe_bars(self.bar_type)
        self.log.info(f"Donchian breakout started — period={self.channel_period}")

    def on_bar(self, bar: Bar) -> None:
        hi = float(bar.high)
        lo = float(bar.low)
        close = float(bar.close)
        self._highs.append(hi)
        self._lows.append(lo)
        if len(self._highs) < self.channel_period + 1:
            return

        hist_h = list(self._highs)[:-1][-self.channel_period :]
        hist_l = list(self._lows)[:-1][-self.channel_period :]
        upper = max(hist_h)
        lower = min(hist_l)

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
