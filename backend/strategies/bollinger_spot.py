"""
Bollinger band mean-reversion — suited to single-stream OHLC (e.g. Binance spot klines proxy).

Entry: price re-enters the band after poking outside (bounce).
Exit: touch middle band (mean target). Uses market orders like other built-ins.
"""

from decimal import Decimal

from nautilus_trader.config import StrategyConfig
from nautilus_trader.core.data import Data
from nautilus_trader.indicators.averages import MovingAverageType
from nautilus_trader.indicators.volatility import BollingerBands
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.enums import OrderSide
from nautilus_trader.model.identifiers import InstrumentId
from nautilus_trader.model.instruments import Instrument
from nautilus_trader.trading.strategy import Strategy


class BollingerSpotConfig(StrategyConfig, frozen=True):
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    bb_period: int = 20
    bb_k: float = 2.0
    trade_size: Decimal = Decimal("100000")


class BollingerSpotStrategy(Strategy):
    """
    Long: prior close was at/below lower band and current close is back at/above lower band.
    Short: prior close was at/above upper band and current close is back at/below upper band.
    Close longs when close >= middle; close shorts when close <= middle.
    """

    def __init__(self, config: BollingerSpotConfig) -> None:
        super().__init__(config)
        self.instrument_id = InstrumentId.from_str(config.instrument_id)
        self.bar_type = BarType.from_str(config.bar_type)
        self.trade_size = config.trade_size
        self.bb = BollingerBands(config.bb_period, float(config.bb_k), MovingAverageType.SIMPLE)
        self._prev_close: float | None = None
        self._prev_lower: float | None = None
        self._prev_upper: float | None = None
        self._prev_middle: float | None = None
        self.instrument: Instrument | None = None

    def on_start(self) -> None:
        self.instrument = self.cache.instrument(self.instrument_id)
        if self.instrument is None:
            self.log.error(f"Instrument not found: {self.instrument_id}")
            self.stop()
            return
        self.subscribe_bars(self.bar_type)
        self.log.info(
            f"Bollinger spot strategy started — period={self.config.bb_period} k={self.config.bb_k}"
        )

    def on_bar(self, bar: Bar) -> None:
        close = float(bar.close)
        self.bb.handle_bar(bar)
        if not self.bb.initialized:
            self._prev_close = close
            return

        pl = self._prev_lower
        pu = self._prev_upper
        pm = self._prev_middle
        pc = self._prev_close

        if pl is not None and pu is not None and pm is not None and pc is not None:
            # Mean take-profit
            if self.portfolio.is_net_long(self.instrument_id) and close >= self.bb.middle:
                self._close_longs()
            elif self.portfolio.is_net_short(self.instrument_id) and close <= self.bb.middle:
                self._close_shorts()

            # Bounce from below lower → long
            if pc <= pl and close > pl and pl > 0:
                self._close_shorts()
                if self.portfolio.is_flat(self.instrument_id):
                    self._buy()
            # Bounce from above upper → short
            elif pc >= pu and close < pu and pu > 0:
                self._close_longs()
                if self.portfolio.is_flat(self.instrument_id):
                    self._sell()

        self._prev_close = close
        self._prev_lower = self.bb.lower
        self._prev_upper = self.bb.upper
        self._prev_middle = self.bb.middle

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
