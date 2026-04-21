"""
Nautilus Trader Core Integration
Real integration with Nautilus Trader engine - NOT MOCK DATA
Uses low-level BacktestEngine API for direct control
"""

import logging
import os
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Any
from datetime import datetime, timezone
from decimal import Decimal

logger = logging.getLogger(__name__)

from nautilus_trader.backtest.engine import BacktestEngine, BacktestEngineConfig
from nautilus_trader.config import LoggingConfig
from nautilus_trader.model.identifiers import TraderId, Venue, InstrumentId
from nautilus_trader.model.currencies import USD
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.objects import Money, Price, Quantity
from nautilus_trader.model.enums import AccountType, OmsType
from nautilus_trader.persistence.catalog import ParquetDataCatalog

# Import our real strategies
from strategies.sma_crossover import SMACrossoverStrategy, SMACrossoverConfig
from strategies.rsi_strategy import RSIStrategy, RSIStrategyConfig
from strategies.macd_strategy import MACDStrategy, MACDStrategyConfig
from strategies.bollinger_spot import BollingerSpotStrategy, BollingerSpotConfig
from strategies.ema_atr_trend import EmaAtrFuturesStrategy, EmaAtrFuturesConfig
from strategies.stoch_scalp import StochScalpStrategy, StochScalpConfig
from strategies.donchian_breakout import DonchianBreakoutStrategy, DonchianBreakoutConfig
from strategies.cci_mr import CCIMeanReversionStrategy, CCIMeanReversionConfig
from strategies.keltner_breakout import KeltnerBreakoutStrategy, KeltnerBreakoutConfig
from strategies.dmi_ema_trend import DmiEmaTrendStrategy, DmiEmaTrendConfig

import backtest_progress as _bt_progress
import binance_hist_klines as _bin_hist


def _bars_from_quote_ticks_minute(quote_ticks: list, bar_type: BarType) -> List[Bar]:
    """Aggregate quote ticks into 1-minute BID INTERNAL bars (same bar_type the strategies subscribe to)."""
    if not quote_ticks:
        return []
    ns_per_min = 60_000_000_000
    buckets: dict[int, list] = defaultdict(list)
    for tick in quote_ticks:
        ts = int(tick.ts_event)
        bucket_start = ts - (ts % ns_per_min)
        buckets[bucket_start].append(tick)
    out: list[Bar] = []
    for ts_start in sorted(buckets.keys()):
        ticks = sorted(buckets[ts_start], key=lambda t: int(t.ts_event))
        bids = [float(t.bid_price) for t in ticks]
        if not bids:
            continue
        o, c = bids[0], bids[-1]
        hi, lo = max(bids), min(bids)
        ts_close = ts_start + ns_per_min - 1
        out.append(
            Bar(
                bar_type=bar_type,
                open=Price.from_str(f"{o:.5f}"),
                high=Price.from_str(f"{hi:.5f}"),
                low=Price.from_str(f"{lo:.5f}"),
                close=Price.from_str(f"{c:.5f}"),
                volume=Quantity.from_str(str(max(1, len(ticks)) * 100_000)),
                ts_event=ts_close,
                ts_init=ts_close,
            ),
        )
    return out


def _cap_trade_size_for_balance(
    instrument: Any,
    starting_balance: float,
    ref_price: float,
    trade_size: Decimal,
) -> Decimal:
    """
    Strategies default to large notionals (e.g. 100_000 base units). With a small USD
    margin balance (e.g. $1_000) the SIM venue rejects market orders → thousands of
    unfilled orders and zero closed trades. Cap notional to a fraction of cash.
    """
    if starting_balance <= 0 or ref_price <= 0 or trade_size <= 0:
        return trade_size
    # Rough budget: notional (units × ref_price) <= 35% of starting USD cash.
    max_units = (float(starting_balance) * 0.35) / ref_price
    if max_units <= 0:
        return trade_size
    cap = Decimal(str(max(1e-9, max_units)))
    capped = min(trade_size, cap)
    try:
        min_q = getattr(instrument, "min_quantity", None)
        if min_q is not None:
            min_u = Decimal(str(min_q.as_double()))
            if min_u > 0 and capped < min_u and cap >= min_u:
                capped = min_u
    except Exception:
        pass
    return capped if capped > 0 else trade_size


class NautilusTradingSystem:
    """
    Real Nautilus Trader integration for web interface.
    This is NOT a mock - it uses actual Nautilus BacktestEngine.
    """
    
    def __init__(self, catalog_path: str = None):
        """
        Initialize the trading system.
        
        Args:
            catalog_path: Path to Nautilus data catalog
        """
        self.trader_id = TraderId("TRADER-001")
        self.catalog_path = catalog_path or "/home/ubuntu/nautilus_data/catalog"
        
        # Engine
        self.engine: Optional[BacktestEngine] = None
        
        # Catalog for data
        self.catalog: Optional[ParquetDataCatalog] = None
        
        # State tracking
        self.strategies: Dict[str, Any] = {}
        self.backtest_results: Dict[str, Any] = {}
        self.is_initialized = False
        self.instruments = []
        
    def initialize(self) -> Dict[str, Any]:
        """
        Initialize the Nautilus engine and load data catalog.
        """
        try:
            # Load data catalog (directory expected; auto-create empty dir for local dev)
            if os.path.exists(self.catalog_path) and not os.path.isdir(self.catalog_path):
                return {
                    "success": False,
                    "message": (
                        f"Catalog path is not a directory (remove the conflicting file): {self.catalog_path}. "
                        "Expected a folder like nautilus-web-ui/nautilus_data/catalog/"
                    ),
                }
            if not os.path.exists(self.catalog_path):
                os.makedirs(self.catalog_path, exist_ok=True)
                logger.info("Created empty catalog directory: %s", self.catalog_path)

            self.catalog = ParquetDataCatalog(self.catalog_path)
            self.instruments = self.catalog.instruments()

            logger.info("Loaded catalog from %s", self.catalog_path)
            logger.info("Available instruments: %d", len(self.instruments))
            for instrument in self.instruments:
                logger.info("  - %s", instrument.id)
            
            self.is_initialized = True
            
            return {
                "success": True,
                "message": "Nautilus Trading System initialized",
                "trader_id": str(self.trader_id),
                "catalog_path": self.catalog_path,
                "instruments_count": len(self.instruments)
            }
            
        except Exception as e:
            import traceback
            return {
                "success": False,
                "message": f"Failed to initialize: {str(e)}",
                "error": str(e),
                "trace": traceback.format_exc()
            }
    
    def get_system_info(self) -> Dict[str, Any]:
        """Get system information."""
        return {
            "is_initialized": self.is_initialized,
            "trader_id": str(self.trader_id),
            "catalog_path": self.catalog_path,
            "instruments_count": len(self.instruments) if self.instruments else 0,
            "strategies_count": len(self.strategies),
            "backtests_count": len(self.backtest_results),
        }
    
    def start_strategy(self, strategy_id: str) -> bool:
        """Mark strategy as running. Called by the strategies router on start."""
        if strategy_id in self.strategies:
            self.strategies[strategy_id]["status"] = "running"
            return True
        return False

    def stop_strategy(self, strategy_id: str) -> bool:
        """Mark strategy as stopped. Called by the strategies router on stop."""
        if strategy_id in self.strategies:
            self.strategies[strategy_id]["status"] = "stopped"
            return True
        return False

    def create_strategy(self, config: Dict[str, Any]) -> Dict[str, Any]:
        """
        Create a real Nautilus strategy.
        
        Args:
            config: Strategy configuration
        """
        try:
            strategy_id = config.get("id", f"strategy_{len(self.strategies) + 1}")
            strategy_type = config.get("type", "sma_crossover")
            
            if strategy_type == "sma_crossover":
                strategy_config = SMACrossoverConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    fast_period=config.get("fast_period", 10),
                    slow_period=config.get("slow_period", 20),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "SMA Crossover")
            elif strategy_type == "rsi":
                strategy_config = RSIStrategyConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    rsi_period=config.get("rsi_period", 14),
                    oversold_level=config.get("oversold_level", 30.0),
                    overbought_level=config.get("overbought_level", 70.0),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "RSI Mean-Reversion")
            elif strategy_type == "macd":
                fast = int(config.get("fast_period", 12))
                slow = int(config.get("slow_period", 26))
                signal = int(config.get("signal_period", 9))
                name = config.get("name", "MACD Crossover")
                # MACD doesn't map to a Nautilus engine config — stored as plain dict
                self.strategies[strategy_id] = {
                    "id": strategy_id,
                    "name": name,
                    "type": strategy_type,
                    "config": {
                        "fast_period": fast,
                        "slow_period": slow,
                        "signal_period": signal,
                        "instrument_id": config.get("instrument_id", "EUR/USD.SIM"),
                        "bar_type": config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                        "trade_size": str(config.get("trade_size", "100000")),
                    },
                    "status": "created",
                    "created_at": datetime.now(timezone.utc).isoformat(),
                }
                return {
                    "success": True,
                    "message": f"Strategy {strategy_id} created",
                    "strategy_id": strategy_id,
                    "type": strategy_type,
                }
            elif strategy_type == "bollinger_spot":
                strategy_config = BollingerSpotConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    bb_period=int(config.get("bb_period", 20)),
                    bb_k=float(config.get("bb_k", 2.0)),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "Bollinger Spot")
            elif strategy_type == "ema_atr_futures":
                strategy_config = EmaAtrFuturesConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    fast_period=int(config.get("fast_period", 8)),
                    slow_period=int(config.get("slow_period", 21)),
                    atr_period=int(config.get("atr_period", 14)),
                    min_atr_ratio=float(config.get("min_atr_ratio", 0.00005)),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "EMA + ATR Trend")
            elif strategy_type == "stoch_scalp":
                strategy_config = StochScalpConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    period_k=int(config.get("period_k", 9)),
                    period_d=int(config.get("period_d", 3)),
                    slowing=int(config.get("slowing", 3)),
                    oversold=float(config.get("oversold", 25.0)),
                    overbought=float(config.get("overbought", 75.0)),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "Stochastic Scalp")
            elif strategy_type == "donchian_breakout":
                strategy_config = DonchianBreakoutConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    channel_period=int(config.get("channel_period", 20)),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "Donchian Breakout")
            elif strategy_type == "cci_mr":
                strategy_config = CCIMeanReversionConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    cci_period=int(config.get("cci_period", 20)),
                    cci_oversold=float(config.get("cci_oversold", -100.0)),
                    cci_overbought=float(config.get("cci_overbought", 100.0)),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "CCI Mean Reversion")
            elif strategy_type == "keltner_breakout":
                strategy_config = KeltnerBreakoutConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    ema_period=int(config.get("ema_period", 20)),
                    atr_period=int(config.get("atr_period", 14)),
                    channel_mult=float(config.get("channel_mult", 2.0)),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "Keltner Breakout")
            elif strategy_type == "dmi_ema_trend":
                strategy_config = DmiEmaTrendConfig(
                    strategy_id=strategy_id,
                    instrument_id=config.get("instrument_id", "EUR/USD.SIM"),
                    bar_type=config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"),
                    dm_period=int(config.get("dm_period", 14)),
                    fast_period=int(config.get("fast_period", 8)),
                    slow_period=int(config.get("slow_period", 21)),
                    min_di_sum=float(config.get("min_di_sum", 0.0)),
                    trade_size=Decimal(str(config.get("trade_size", "100000"))),
                )
                name = config.get("name", "DMI + EMA Trend")
            else:
                return {
                    "success": False,
                    "message": f"Unknown strategy type: {strategy_type}",
                }

            # Store strategy info
            self.strategies[strategy_id] = {
                "id": strategy_id,
                "name": name,
                "type": strategy_type,
                "config": strategy_config,
                "status": "created",
                "created_at": datetime.now(timezone.utc).isoformat(),
            }

            return {
                "success": True,
                "message": f"Strategy {strategy_id} created",
                "strategy_id": strategy_id,
                "type": strategy_type,
            }
                
        except Exception as e:
            import traceback
            return {
                "success": False,
                "message": f"Failed to create strategy: {str(e)}",
                "error": str(e),
                "trace": traceback.format_exc()
            }
    
    def run_backtest(
        self,
        strategy_id: str,
        start_date: str = "2020-01-01",
        end_date: str = "2020-01-31",
        starting_balance: float = 100000.0
    ) -> Dict[str, Any]:
        """
        Run a real backtest using Nautilus BacktestEngine (low-level API).
        
        Args:
            strategy_id: ID of the strategy to backtest
            start_date: Start date for backtest (YYYY-MM-DD)
            end_date: End date for backtest (YYYY-MM-DD)
            starting_balance: Starting account balance
        """
        engine = None
        try:
            if not self.is_initialized:
                _bt_progress.set_milestone(6, "init_catalog")
                _bt_progress.append("Catalog not loaded yet; auto-initializing (Parquet data directory)…")
                init_result = self.initialize()
                if not init_result.get("success"):
                    _bt_progress.append(f"Initialize failed: {init_result.get('message', 'unknown')}")
                    _bt_progress.set_milestone(100, "error")
                    return {
                        "success": False,
                        "message": init_result.get("message", "Failed to initialize catalog."),
                        "error": init_result.get("error"),
                        "trace": init_result.get("trace"),
                    }
                _bt_progress.append(
                    f"Initialize OK — {init_result.get('instruments_count', 0)} instrument(s) "
                    f"under {init_result.get('catalog_path', self.catalog_path)}"
                )
                _bt_progress.set_milestone(12, "init_catalog")

            if strategy_id not in self.strategies:
                _bt_progress.append(f"Aborted: strategy id not found: {strategy_id}")
                _bt_progress.set_milestone(100, "error")
                return {
                    "success": False,
                    "message": f"Strategy {strategy_id} not found"
                }
            
            strategy_info = self.strategies[strategy_id]
            strategy_config = strategy_info["config"]
            strategy_type = strategy_info["type"]

            # Resolve instrument_id safely for both config objects and plain dicts
            if isinstance(strategy_config, dict):
                cfg_instrument_id = strategy_config.get("instrument_id", "EUR/USD.SIM")
                cfg_bar_type = strategy_config.get("bar_type", "EUR/USD.SIM-1-MINUTE-BID-INTERNAL")
            else:
                cfg_instrument_id = strategy_config.instrument_id
                cfg_bar_type = str(strategy_config.bar_type)

            logger.info("Starting backtest for %s", strategy_id)
            logger.info("Period: %s to %s", start_date, end_date)
            logger.info("Starting balance: $%.2f", starting_balance)

            _bt_progress.append(
                f"Real-data backtest: strategy={strategy_id} type={strategy_type} "
                f"instrument={cfg_instrument_id} window={start_date} → {end_date} balance={starting_balance:,.0f} USD"
            )
            _bt_progress.set_milestone(14, "real_start")

            # Create BacktestEngine with configuration
            engine_config = BacktestEngineConfig(
                trader_id=self.trader_id,
                logging=LoggingConfig(log_level="INFO"),
            )

            engine = BacktestEngine(config=engine_config)
            _bt_progress.append("Created BacktestEngine.")
            _bt_progress.set_milestone(22, "engine_create")

            # Add venue (simulated exchange)
            VENUE = Venue("SIM")
            engine.add_venue(
                venue=VENUE,
                oms_type=OmsType.HEDGING,
                account_type=AccountType.MARGIN,
                base_currency=USD,
                starting_balances=[Money(starting_balance, USD)],
            )
            _bt_progress.append("Configured SIM venue (margin account, USD).")
            _bt_progress.set_milestone(26, "venue")

            # Resolve instrument: Parquet catalog first, else SIM test instrument (for API backfill)
            instrument = None
            from_catalog = False
            for instr in self.instruments:
                if str(instr.id) == cfg_instrument_id:
                    instrument = instr
                    from_catalog = True
                    break

            if not instrument:
                instrument = _bin_hist.resolve_sim_instrument(cfg_instrument_id, VENUE)
                if instrument:
                    _bt_progress.append(
                        f"Instrument {cfg_instrument_id} not in Parquet catalog — using SIM test instrument "
                        f"({instrument.id}); OHLCV can be filled from Binance public klines."
                    )

            if not instrument:
                if self.instruments:
                    sample = ", ".join(str(i.id) for i in self.instruments[:8])
                    more = " …" if len(self.instruments) > 8 else ""
                    msg = (
                        f"Instrument {cfg_instrument_id} not in catalog and cannot be built as a SIM test pair. "
                        f"Available ids ({len(self.instruments)}): {sample}{more}"
                    )
                else:
                    msg = (
                        f"Instrument {cfg_instrument_id} not in catalog (0 instruments under {self.catalog_path}) "
                        "and id is not a supported BASE/QUOTE.SIM pattern for API backfill."
                    )
                _bt_progress.append(f"Aborted: cannot resolve instrument {cfg_instrument_id}.")
                _bt_progress.set_milestone(100, "error")
                return {"success": False, "message": msg}

            engine.add_instrument(instrument)
            _bt_progress.append(
                f"Using instrument {instrument.id} ({'Parquet catalog' if from_catalog else 'SIM + optional Binance'})"
            )
            _bt_progress.set_milestone(32, "instrument")

            bar_type_internal = BarType.from_str(str(cfg_bar_type))
            bars: List[Bar] = []
            bars_from_binance = False

            if from_catalog and self.catalog is not None:
                _bt_progress.set_milestone(36, "load_bars")
                _bt_progress.append(f"Loading bars: {cfg_bar_type} (Parquet catalog)…")
                try:
                    raw_bars = self.catalog.bars(bar_types=[str(cfg_bar_type)], start=start_date, end=end_date)
                    bars = list(raw_bars or [])
                except Exception as exc:
                    logger.warning("catalog.bars failed (%s), will try quote ticks", exc)
                    _bt_progress.append(f"catalog.bars failed ({exc!s}); trying quote_ticks aggregation…")

                if not bars:
                    logger.info(
                        "Loading quote ticks for %s (will aggregate to 1m bars if needed)...",
                        instrument.id,
                    )
                    _bt_progress.append(f"No Parquet bar rows; loading quote_ticks for {instrument.id}…")
                    quote_ticks = self.catalog.quote_ticks(
                        instrument_ids=[str(instrument.id)],
                        start=start_date,
                        end=end_date,
                    )
                    if quote_ticks:
                        tick_bar_type = BarType.from_str(
                            _bin_hist.single_side_ohlcv_bar_type_to_last(
                                _bin_hist.internal_bar_type_to_external(str(cfg_bar_type)),
                            ),
                        )
                        bars = _bars_from_quote_ticks_minute(quote_ticks, tick_bar_type)
                        logger.info("Aggregated %d ticks → %d bars", len(quote_ticks), len(bars))
                        _bt_progress.append(
                            f"Aggregated {len(quote_ticks)} quote ticks → {len(bars)} 1-minute bars."
                        )
            else:
                _bt_progress.append("Skipping Parquet bar/tick load (instrument not from local catalog).")

            if not bars:
                binance_sym = _bin_hist.instrument_id_to_binance_spot_symbol(cfg_instrument_id)
                if binance_sym:
                    _bt_progress.set_milestone(40, "binance_fetch")
                    _bt_progress.append(
                        f"No local OHLCV; fetching 1m spot klines from Binance public REST ({binance_sym})… "
                        f"(SIM {cfg_instrument_id} ≈ {binance_sym} USDT prices — not interbank {cfg_instrument_id})"
                    )
                    try:
                        klines = _bin_hist.fetch_binance_spot_klines_1m_sync(
                            binance_sym, start_date, end_date
                        )
                        ext_bt_raw = _bin_hist.internal_bar_type_to_external(str(cfg_bar_type))
                        ext_bt_str = _bin_hist.single_side_ohlcv_bar_type_to_last(ext_bt_raw)
                        if ext_bt_str != ext_bt_raw:
                            _bt_progress.append(
                                f"Bar type for SIM execution: {ext_bt_raw} → {ext_bt_str} "
                                "(single-feed OHLC must use LAST so the matching engine can fill market orders)."
                            )
                        bar_type_ext = BarType.from_str(ext_bt_str)
                        bars = _bin_hist.binance_klines_to_bars(bar_type_ext, klines)
                        bars_from_binance = True
                        _bt_progress.append(
                            f"Binance klines: {len(bars)} 1-minute bars (bar_type={ext_bt_str} for engine.add_data)."
                        )
                    except Exception as exc:
                        logger.warning("Binance klines fetch failed: %s", exc)
                        _bt_progress.append(f"Binance klines failed: {exc!s}")

            if not bars:
                _bt_progress.append(
                    f"Aborted: no bars for {instrument.id} in [{start_date}, {end_date}] "
                    "(no Parquet series and Binance fetch failed or unsupported mapping)."
                )
                _bt_progress.set_milestone(100, "error")
                return {
                    "success": False,
                    "message": (
                        f"No OHLCV for {instrument.id} between {start_date} and {end_date} "
                        f"(bar type {cfg_bar_type}). "
                        f"Local catalog: {self.catalog_path}. "
                        "Either add Parquet bars/ticks, or ensure this SIM pair maps to a Binance spot symbol "
                        "(e.g. EUR/USD.SIM → EURUSDT public klines), or use Demo mode."
                    ),
                }

            logger.info("Loaded %d bars for backtest", len(bars))
            _bt_progress.append(f"Loaded {len(bars)} bars into engine; wiring strategy ({strategy_type})…")
            _bt_progress.set_milestone(48, "wire_strategy")
            engine.add_data(bars)

            effective_bar_type_str = str(cfg_bar_type)
            if bars_from_binance:
                effective_bar_type_str = _bin_hist.internal_bar_type_to_external(effective_bar_type_str)
                effective_bar_type_str = _bin_hist.single_side_ohlcv_bar_type_to_last(
                    effective_bar_type_str
                )

            ref_px = float(bars[-1].close.as_double())
            if isinstance(strategy_config, dict):
                raw_ts = Decimal(str(strategy_config.get("trade_size", "100000")))
            else:
                raw_ts = Decimal(str(getattr(strategy_config, "trade_size", "100000")))
            eff_ts = _cap_trade_size_for_balance(instrument, starting_balance, ref_px, raw_ts)
            if eff_ts < raw_ts:
                _bt_progress.append(
                    f"Capped trade_size {raw_ts} → {eff_ts} units (balance={starting_balance:,.0f} USD, "
                    f"ref close≈{ref_px:.5f}) so SIM market orders stay within margin."
                )

            # Normalize persisted dict configs into typed StrategyConfig objects
            scfg: Any = strategy_config
            if isinstance(scfg, dict):
                if strategy_type == "rsi":
                    scfg = RSIStrategyConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        rsi_period=int(scfg.get("rsi_period", 14)),
                        oversold_level=float(scfg.get("oversold_level", 30.0)),
                        overbought_level=float(scfg.get("overbought_level", 70.0)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "macd":
                    scfg = MACDStrategyConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        fast_period=int(scfg.get("fast_period", 12)),
                        slow_period=int(scfg.get("slow_period", 26)),
                        signal_period=int(scfg.get("signal_period", 9)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "bollinger_spot":
                    scfg = BollingerSpotConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        bb_period=int(scfg.get("bb_period", 20)),
                        bb_k=float(scfg.get("bb_k", 2.0)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "ema_atr_futures":
                    scfg = EmaAtrFuturesConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        fast_period=int(scfg.get("fast_period", 8)),
                        slow_period=int(scfg.get("slow_period", 21)),
                        atr_period=int(scfg.get("atr_period", 14)),
                        min_atr_ratio=float(scfg.get("min_atr_ratio", 0.00005)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "stoch_scalp":
                    scfg = StochScalpConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        period_k=int(scfg.get("period_k", 9)),
                        period_d=int(scfg.get("period_d", 3)),
                        slowing=int(scfg.get("slowing", 3)),
                        oversold=float(scfg.get("oversold", 25.0)),
                        overbought=float(scfg.get("overbought", 75.0)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "donchian_breakout":
                    scfg = DonchianBreakoutConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        channel_period=int(scfg.get("channel_period", 20)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "cci_mr":
                    scfg = CCIMeanReversionConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        cci_period=int(scfg.get("cci_period", 20)),
                        cci_oversold=float(scfg.get("cci_oversold", -100.0)),
                        cci_overbought=float(scfg.get("cci_overbought", 100.0)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "keltner_breakout":
                    scfg = KeltnerBreakoutConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        ema_period=int(scfg.get("ema_period", 20)),
                        atr_period=int(scfg.get("atr_period", 14)),
                        channel_mult=float(scfg.get("channel_mult", 2.0)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "dmi_ema_trend":
                    scfg = DmiEmaTrendConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        dm_period=int(scfg.get("dm_period", 14)),
                        fast_period=int(scfg.get("fast_period", 8)),
                        slow_period=int(scfg.get("slow_period", 21)),
                        min_di_sum=float(scfg.get("min_di_sum", 0.0)),
                        trade_size=eff_ts,
                    )
                elif strategy_type == "sma_crossover":
                    scfg = SMACrossoverConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        fast_period=int(scfg.get("fast_period", 10)),
                        slow_period=int(scfg.get("slow_period", 20)),
                        trade_size=eff_ts,
                    )
                else:
                    scfg = SMACrossoverConfig(
                        strategy_id=strategy_id,
                        instrument_id=str(scfg.get("instrument_id", "EUR/USD.SIM")),
                        bar_type=effective_bar_type_str,
                        fast_period=int(scfg.get("fast_period", 10)),
                        slow_period=int(scfg.get("slow_period", 20)),
                        trade_size=eff_ts,
                    )
            elif bars_from_binance and hasattr(scfg, "dict"):
                _payload = scfg.dict()
                _payload["bar_type"] = effective_bar_type_str
                _payload["trade_size"] = str(eff_ts)
                scfg = type(scfg)(**_payload)
            else:
                # Typed StrategyConfig from DB (not a plain dict) — still apply balance cap.
                if hasattr(scfg, "dict"):
                    _d = scfg.dict()
                    _d["trade_size"] = eff_ts
                    scfg = type(scfg)(**_d)

            # Create and add strategy (dispatch by type)
            if strategy_type == "rsi":
                strategy = RSIStrategy(config=scfg)
            elif strategy_type == "macd":
                strategy = MACDStrategy(config=scfg)
            elif strategy_type == "bollinger_spot":
                strategy = BollingerSpotStrategy(config=scfg)
            elif strategy_type == "ema_atr_futures":
                strategy = EmaAtrFuturesStrategy(config=scfg)
            elif strategy_type == "stoch_scalp":
                strategy = StochScalpStrategy(config=scfg)
            elif strategy_type == "donchian_breakout":
                strategy = DonchianBreakoutStrategy(config=scfg)
            elif strategy_type == "cci_mr":
                strategy = CCIMeanReversionStrategy(config=scfg)
            elif strategy_type == "keltner_breakout":
                strategy = KeltnerBreakoutStrategy(config=scfg)
            elif strategy_type == "dmi_ema_trend":
                strategy = DmiEmaTrendStrategy(config=scfg)
            else:
                strategy = SMACrossoverStrategy(config=scfg)
            engine.add_strategy(strategy=strategy)
            
            # Run backtest
            logger.info("Running backtest...")
            _bt_progress.append("Running NautilusTrader BacktestEngine (this step may take a while)…")
            _bt_progress.set_milestone(55, "engine_replay")
            _bt_progress.set_engine_busy(True)
            if len(bars) > 20_000:
                _bt_progress.append(
                    f"Heavy replay: {len(bars):_} one-minute bars — CPU-bound; activity log will not advance until this step completes."
                )
            engine.run()
            _bt_progress.set_engine_busy(False)
            
            logger.info("Backtest completed")
            _bt_progress.append("Engine run finished; collecting account, orders, and positions…")
            _bt_progress.set_milestone(78, "collect_results")
            
            # Extract results from engine
            # Get account
            accounts = list(engine.cache.accounts())
            account = accounts[0] if accounts else None
            
            # Get all orders
            orders = list(engine.cache.orders())
            
            # Get all positions
            positions = list(engine.cache.positions())
            
            # Calculate statistics
            total_pnl = 0.0
            if account:
                total_pnl = float(account.balance_total(USD).as_double()) - starting_balance
            
            winning_trades = 0
            losing_trades = 0
            total_trades = len([p for p in positions if p.is_closed])
            
            for position in positions:
                if position.is_closed:
                    pnl = float(position.realized_pnl.as_double()) if position.realized_pnl else 0.0
                    if pnl > 0:
                        winning_trades += 1
                    elif pnl < 0:
                        losing_trades += 1
            
            win_rate = (winning_trades / total_trades * 100) if total_trades > 0 else 0.0
            
            equity_curve = self._build_equity_curve(positions, starting_balance, start_date)
            max_drawdown = self._calc_max_drawdown(equity_curve)
            sharpe_ratio = self._calc_sharpe(equity_curve)

            # Store results
            backtest_result = {
                "strategy_id": strategy_id,
                "start_date": start_date,
                "end_date": end_date,
                "starting_balance": starting_balance,
                "ending_balance": float(account.balance_total(USD).as_double()) if account else starting_balance,
                "total_pnl": total_pnl,
                "total_trades": total_trades,
                "winning_trades": winning_trades,
                "losing_trades": losing_trades,
                "win_rate": win_rate,
                "max_drawdown": max_drawdown,
                "sharpe_ratio": sharpe_ratio,
                "total_orders": len(orders),
                "completed_at": datetime.now(timezone.utc).isoformat(),
                "equity_curve": equity_curve,
                "orders": [self._order_to_dict(o) for o in orders[:200]],
                "positions": [self._position_to_dict(p) for p in positions[:200]],
            }
            
            self.backtest_results[strategy_id] = backtest_result
            self.strategies[strategy_id]["status"] = "backtested"
            self.strategies[strategy_id]["last_backtest"] = datetime.now(timezone.utc).isoformat()
            
            logger.info("Total PnL: $%.2f", total_pnl)
            logger.info("Total Trades: %d", total_trades)
            logger.info("Win Rate: %.2f%%", win_rate)
            _bt_progress.append(
                f"Done. PnL={total_pnl:,.2f} USD trades={total_trades} win_rate={win_rate:.1f}% orders={len(orders)}"
            )
            _bt_progress.set_milestone(100, "complete")
            
            return {
                "success": True,
                "message": "Backtest completed successfully",
                "result": backtest_result
            }

        except Exception as e:
            import traceback
            error_trace = traceback.format_exc()
            logger.error("Backtest failed: %s", e)
            logger.debug(error_trace)
            _bt_progress.set_engine_busy(False)
            _bt_progress.append(f"Error: {e!s}")
            _bt_progress.set_milestone(100, "error")

            return {
                "success": False,
                "message": f"Backtest failed: {str(e)}",
                "error": str(e),
                "trace": error_trace
            }
        finally:
            if engine is not None:
                try:
                    engine.dispose()
                except Exception:
                    pass
    
    def get_backtest_results(self, strategy_id: str) -> Optional[Dict[str, Any]]:
        """Get backtest results for a strategy."""
        return self.backtest_results.get(strategy_id)
    
    def get_all_strategies(self) -> List[Dict[str, Any]]:
        """Get all strategies."""
        return list(self.strategies.values())
    
    def get_strategy(self, strategy_id: str) -> Optional[Dict[str, Any]]:
        """Get a specific strategy."""
        return self.strategies.get(strategy_id)
    
    def _build_equity_curve(self, positions, starting_balance: float, start_date: str) -> List[Dict]:
        """Build equity curve time-series from closed positions."""
        equity_curve = [{"time": f"{start_date}T00:00:00", "equity": starting_balance}]
        running = starting_balance
        closed = [p for p in positions if p.is_closed]
        for pos in sorted(closed, key=lambda p: p.ts_closed or 0):
            pnl = float(pos.realized_pnl.as_double()) if pos.realized_pnl else 0.0
            running += pnl
            ts_secs = (pos.ts_closed or 0) / 1e9
            try:
                time_str = datetime.fromtimestamp(ts_secs, tz=timezone.utc).isoformat()
            except Exception:
                time_str = datetime.now(timezone.utc).isoformat()
            equity_curve.append({"time": time_str, "equity": round(running, 2)})
        return equity_curve

    def _calc_max_drawdown(self, equity_curve: List[Dict]) -> float:
        """Calculate maximum drawdown percentage from equity curve."""
        max_dd = 0.0
        peak = 0.0
        for point in equity_curve:
            eq = point["equity"]
            if eq > peak:
                peak = eq
            if peak > 0:
                dd = (peak - eq) / peak * 100
                if dd > max_dd:
                    max_dd = dd
        return round(max_dd, 2)

    def _calc_sharpe(self, equity_curve: List[Dict]) -> float:
        """Approximate annualised Sharpe ratio from equity curve returns."""
        import statistics
        if len(equity_curve) < 3:
            return 0.0
        returns = []
        for i in range(1, len(equity_curve)):
            prev = equity_curve[i - 1]["equity"]
            curr = equity_curve[i]["equity"]
            if prev > 0:
                returns.append((curr - prev) / prev)
        if len(returns) < 2:
            return 0.0
        try:
            mean_r = statistics.mean(returns)
            std_r = statistics.stdev(returns)
            return round((mean_r / std_r) * (252 ** 0.5), 3) if std_r > 0 else 0.0
        except Exception:
            return 0.0

    def run_demo_backtest(
        self,
        fast_period: int = 10,
        slow_period: int = 20,
        starting_balance: float = 100000.0,
        num_bars: int = 500,
        *,
        emit_progress: bool = True,
    ) -> Dict[str, Any]:
        """
        Run a demo backtest using synthetic price data.
        Works without a real data catalog – uses TestInstrumentProvider.

        emit_progress: set False when invoked from parameter sweep so outer loop owns milestones.
        """
        import random
        engine = None

        def _mile(pct: int, phase: str) -> None:
            if emit_progress:
                _bt_progress.set_milestone(pct, phase)

        def _eng(busy: bool) -> None:
            if emit_progress:
                _bt_progress.set_engine_busy(busy)

        try:
            _bt_progress.append(
                f"Demo backtest: synthetic EUR/USD bars={num_bars} SMA fast={fast_period} slow={slow_period} "
                f"balance={starting_balance:,.0f} USD"
            )
            _mile(10, "demo_start")
            from nautilus_trader.test_kit.providers import TestInstrumentProvider
            from nautilus_trader.model.data import Bar, BarType
            from nautilus_trader.model.objects import Price, Quantity

            engine_config = BacktestEngineConfig(
                trader_id=TraderId("DEMO-001"),
                logging=LoggingConfig(log_level="WARNING"),
            )
            engine = BacktestEngine(config=engine_config)
            _bt_progress.append("Demo engine created; adding SIM venue and test instrument…")
            _mile(22, "demo_engine_setup")

            VENUE = Venue("SIM")
            engine.add_venue(
                venue=VENUE,
                oms_type=OmsType.HEDGING,
                account_type=AccountType.MARGIN,
                base_currency=USD,
                starting_balances=[Money(starting_balance, USD)],
            )

            # Use a well-known test instrument
            try:
                instrument = TestInstrumentProvider.default_fx_ccy("EUR/USD", venue=VENUE)
            except TypeError:
                instrument = TestInstrumentProvider.default_fx_ccy("EUR/USD")

            engine.add_instrument(instrument)

            # Generate synthetic bar data (geometric brownian motion with slight upward drift).
            # Use LAST-EXTERNAL so SimulatedExchange processes bars into trade ticks (BID-INTERNAL is skipped).
            bar_type = BarType.from_str(f"{instrument.id}-1-MINUTE-LAST-EXTERNAL")
            bars = []
            current_price = 1.10000
            start_ts = 1_609_459_200_000_000_000  # 2021-01-01 00:00:00 UTC (nanoseconds)
            bar_ns = 60_000_000_000  # 1 minute in nanoseconds

            random.seed(42)
            _bt_progress.append(f"Generating {num_bars} synthetic 1-minute bars (GBM-style)…")
            _mile(35, "demo_generate")
            for i in range(num_bars):
                change_pct = random.gauss(0.00003, 0.00030)
                open_p = current_price
                close_p = max(0.5, current_price * (1 + change_pct))
                high_p = max(open_p, close_p) * (1 + abs(random.gauss(0, 0.00008)))
                low_p = min(open_p, close_p) * (1 - abs(random.gauss(0, 0.00008)))
                ts = start_ts + i * bar_ns

                bar = Bar(
                    bar_type=bar_type,
                    open=Price.from_str(f"{open_p:.5f}"),
                    high=Price.from_str(f"{high_p:.5f}"),
                    low=Price.from_str(f"{low_p:.5f}"),
                    close=Price.from_str(f"{close_p:.5f}"),
                    volume=Quantity.from_str("1000000"),
                    ts_event=ts,
                    ts_init=ts,
                )
                bars.append(bar)
                current_price = close_p

            engine.add_data(bars)
            _bt_progress.append("Bars loaded; attaching SMA crossover strategy…")
            _mile(48, "demo_strategy")

            demo_ref = float(bars[-1].close.as_double())
            demo_ts = _cap_trade_size_for_balance(
                instrument, starting_balance, demo_ref, Decimal("100000")
            )
            strategy_config = SMACrossoverConfig(
                strategy_id="demo_sma",
                instrument_id=str(instrument.id),
                bar_type=str(bar_type),
                fast_period=fast_period,
                slow_period=slow_period,
                trade_size=demo_ts,
            )
            strategy = SMACrossoverStrategy(config=strategy_config)
            engine.add_strategy(strategy=strategy)

            logger.info("Running demo backtest (%d bars, fast=%d, slow=%d)...", num_bars, fast_period, slow_period)
            _bt_progress.append("Running BacktestEngine on synthetic data…")
            _mile(55, "engine_replay")
            _eng(True)
            engine.run()
            _eng(False)
            logger.info("Demo backtest complete")
            _bt_progress.append("Engine finished; aggregating PnL and trade stats…")
            _mile(80, "collect_results")

            accounts = list(engine.cache.accounts())
            account = accounts[0] if accounts else None
            orders = list(engine.cache.orders())
            positions = list(engine.cache.positions())

            final_balance = float(account.balance_total(USD).as_double()) if account else starting_balance
            total_pnl = final_balance - starting_balance

            closed_pos = [p for p in positions if p.is_closed]
            winning = sum(1 for p in closed_pos if p.realized_pnl and float(p.realized_pnl.as_double()) > 0)
            losing = sum(1 for p in closed_pos if p.realized_pnl and float(p.realized_pnl.as_double()) < 0)
            total_trades = len(closed_pos)
            win_rate = (winning / total_trades * 100) if total_trades > 0 else 0.0

            equity_curve = self._build_equity_curve(positions, starting_balance, "2021-01-01")
            max_drawdown = self._calc_max_drawdown(equity_curve)
            sharpe_ratio = self._calc_sharpe(equity_curve)

            result = {
                "strategy_id": "demo",
                "strategy_name": f"SMA Crossover (fast={fast_period}, slow={slow_period})",
                "start_date": "2021-01-01",
                "end_date": "2021-01-08",
                "starting_balance": starting_balance,
                "ending_balance": round(final_balance, 2),
                "total_pnl": round(total_pnl, 2),
                "total_trades": total_trades,
                "winning_trades": winning,
                "losing_trades": losing,
                "win_rate": round(win_rate, 2),
                "max_drawdown": max_drawdown,
                "sharpe_ratio": sharpe_ratio,
                "total_orders": len(orders),
                "completed_at": datetime.now(timezone.utc).isoformat(),
                "equity_curve": equity_curve,
                "orders": [self._order_to_dict(o) for o in orders[:200]],
                "positions": [self._position_to_dict(p) for p in positions[:200]],
                "fast_period": fast_period,
                "slow_period": slow_period,
                "num_bars": num_bars,
            }

            engine.dispose()
            engine = None
            _bt_progress.append(
                f"Demo complete. PnL={result['total_pnl']} trades={result['total_trades']} win_rate={result['win_rate']}%"
            )
            _mile(100, "complete")
            return {"success": True, "result": result}

        except Exception as e:
            import traceback
            error_trace = traceback.format_exc()
            logger.error("Demo backtest failed: %s", e)
            logger.debug(error_trace)
            _eng(False)
            _bt_progress.append(f"Demo error: {e!s}")
            _mile(100, "error")
            if engine is not None:
                try:
                    engine.dispose()
                except Exception:
                    pass
            return {
                "success": False,
                "message": str(e),
                "error": str(e),
                "trace": error_trace,
            }

    def _order_to_dict(self, order) -> Dict[str, Any]:
        """Convert Nautilus Order to dictionary."""
        return {
            "id": str(order.client_order_id),
            "instrument_id": str(order.instrument_id),
            "side": str(order.side),
            "type": str(order.order_type),
            "quantity": float(order.quantity),
            "status": str(order.status),
            "filled_qty": float(order.filled_qty),
            "avg_px": float(order.avg_px) if order.avg_px else None,
            "ts_init": order.ts_init,
        }
    
    def _position_to_dict(self, position) -> Dict[str, Any]:
        """Convert Nautilus Position to dictionary."""
        return {
            "id": str(position.id),
            "instrument_id": str(position.instrument_id),
            "side": str(position.side),
            "quantity": float(position.quantity),
            "avg_px_open": float(position.avg_px_open),
            "avg_px_close": float(position.avg_px_close) if position.avg_px_close else None,
            "realized_pnl": float(position.realized_pnl.as_double()) if position.realized_pnl else 0.0,
            "unrealized_pnl": 0.0,
            "is_open": position.is_open,
            "is_closed": position.is_closed,
            "ts_opened": position.ts_opened,
            "ts_closed": position.ts_closed if position.is_closed else None,
        }


# Global instance
nautilus_system = NautilusTradingSystem()

