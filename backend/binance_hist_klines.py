"""
Historical 1-minute OHLCV from Binance **public** Spot REST (no API key).

Used when the local Parquet catalog has no bars: `GET /api/v3/klines`.
Docs: https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints

Note: SIM instruments like EUR/USD.SIM are mapped to liquid USDT spot pairs (e.g. EURUSDT)
as a *price proxy* for backtesting — not identical to interbank EUR/USD.
"""

from __future__ import annotations

import os
import re
import time
from datetime import datetime, timezone
from typing import List, Optional

import httpx
from nautilus_trader.model.data import Bar, BarType
from nautilus_trader.model.identifiers import Venue
from nautilus_trader.model.objects import Price, Quantity

# Override with https://testnet.binance.vision for Binance Spot testnet klines.
_BINANCE_SPOT = os.getenv("BINANCE_SPOT_API_URL", "https://api.binance.com").rstrip("/")


def internal_bar_type_to_external(bar_type_str: str) -> str:
    """
    BacktestEngine.add_data() requires Bar.aggregation_source == EXTERNAL.
    Strategies saved with *-INTERNAL must subscribe to *-EXTERNAL when bars are API-sourced OHLCV.
    """
    s = bar_type_str.strip()
    if s.endswith("-INTERNAL"):
        return s[: -len("-INTERNAL")] + "-EXTERNAL"
    return s


def single_side_ohlcv_bar_type_to_last(bar_type_str: str) -> str:
    """
    SimulatedExchange updates the book from EXTERNAL bars only.

    For ``PriceType.BID`` / ``ASK`` bars, Nautilus expects *paired* bid and ask bars with the same
    ``ts_init`` before it synthesizes quote ticks. A single OHLC stream (Binance klines, or one
    BID bar series) never satisfies that, so bid/ask stay uninitialized and **every market order is
    rejected** (``no market for …``).

    Map single-sided OHLC to ``LAST`` so the engine drives the book via trade ticks from OHLC.
    """
    s = bar_type_str.strip()
    s = s.replace("-BID-", "-LAST-").replace("-ASK-", "-LAST-")
    return s


def instrument_id_to_binance_spot_symbol(instrument_id: str) -> Optional[str]:
    """
    Map Nautilus-style SIM ids to Binance spot symbols (USDT quote).

    Examples:
      EUR/USD.SIM -> EURUSDT
      BTC/USD.SIM -> BTCUSDT
    """
    u = instrument_id.strip().upper().replace(" ", "")
    m = re.match(r"^([A-Z]{3})/([A-Z]{3})\.SIM$", u)
    if not m:
        return None
    base, quote = m.group(1), m.group(2)
    if quote == "USD":
        return f"{base}USDT"
    if quote == "USDT":
        return f"{base}USDT"
    return None


def fetch_binance_spot_klines_1m_sync(
    symbol: str,
    start_date: str,
    end_date: str,
    pause_s: float = 0.06,
) -> List[list]:
    """
    Paginate Binance klines (max 1000 per request). `symbol` e.g. EURUSDT.

    start_date / end_date: YYYY-MM-DD (interpreted as UTC midnight boundaries).
    """
    start_dt = datetime.fromisoformat(f"{start_date}T00:00:00+00:00").astimezone(timezone.utc)
    end_dt = datetime.fromisoformat(f"{end_date}T23:59:59.999999+00:00").astimezone(timezone.utc)
    start_ms = int(start_dt.timestamp() * 1000)
    end_ms = int(end_dt.timestamp() * 1000)

    all_rows: List[list] = []
    cur = start_ms
    url = f"{_BINANCE_SPOT}/api/v3/klines"

    with httpx.Client(timeout=45.0) as client:
        while cur <= end_ms:
            params = {
                "symbol": symbol.upper(),
                "interval": "1m",
                "startTime": cur,
                "endTime": end_ms,
                "limit": 1000,
            }
            r = client.get(url, params=params)
            r.raise_for_status()
            chunk = r.json()
            if not chunk:
                break
            all_rows.extend(chunk)
            last_open = int(chunk[-1][0])
            nxt = last_open + 60_000
            if nxt <= cur:
                break
            cur = nxt
            if len(chunk) < 1000:
                break
            time.sleep(pause_s)

    return all_rows


def binance_klines_to_bars(bar_type: BarType, klines: List[list]) -> List[Bar]:
    """Convert Binance kline rows to Nautilus Bar (close time as ts_event)."""
    out: List[Bar] = []
    for k in klines:
        o, h, low, c = float(k[1]), float(k[2]), float(k[3]), float(k[4])
        vol = float(k[5])
        close_time_ms = int(k[6])
        ts_ns = close_time_ms * 1_000_000
        vol_int = int(max(1, min(vol, 10_000_000)))
        out.append(
            Bar(
                bar_type=bar_type,
                open=Price.from_str(f"{o:.5f}"),
                high=Price.from_str(f"{h:.5f}"),
                low=Price.from_str(f"{low:.5f}"),
                close=Price.from_str(f"{c:.5f}"),
                volume=Quantity.from_str(str(vol_int)),
                ts_event=ts_ns,
                ts_init=ts_ns,
            ),
        )
    return out


def resolve_sim_instrument(instrument_id: str, venue: Venue):
    """
    Build a test SIM instrument when the Parquet catalog does not contain this id.
    Parses BASE/QUOTE.SIM and uses TestInstrumentProvider FX/crypto helpers.
    """
    from nautilus_trader.test_kit.providers import TestInstrumentProvider

    u = instrument_id.strip().upper().replace(" ", "")
    m = re.match(r"^([A-Z]{3})/([A-Z]{3})\.SIM$", u)
    if not m:
        return None
    base, quote = m.group(1), m.group(2)
    pair = f"{base}/{quote}"

    if base == "BTC" and quote in ("USD", "USDT"):
        try:
            return TestInstrumentProvider.btcusdt_binance()
        except Exception:
            return None
    if base == "ETH" and quote in ("USD", "USDT"):
        try:
            return TestInstrumentProvider.ethusdt_binance()
        except Exception:
            return None

    try:
        return TestInstrumentProvider.default_fx_ccy(pair, venue=venue)
    except TypeError:
        try:
            return TestInstrumentProvider.default_fx_ccy(pair)
        except Exception:
            return None
    except Exception:
        return None
