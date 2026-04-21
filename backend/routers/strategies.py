"""
Strategies router — full CRUD with SQLite persistence.
Supports: sma_crossover, rsi, macd, bollinger_spot, ema_atr_futures, stoch_scalp, donchian_breakout, cci_mr, keltner_breakout, dmi_ema_trend
"""

import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

import database
from auth_jwt import get_current_user
import state as _state


def _nautilus():
    """Accessor so tests can patch state.nautilus_system at runtime."""
    return _state.nautilus_system

router = APIRouter(prefix="/api", tags=["strategies"])

# ── Supported strategy types ──────────────────────────────────────────────────

_STRATEGY_TYPES = {
    "sma_crossover": {
        "label": "SMA Crossover",
        "description": "Buy when fast SMA crosses above slow SMA, sell on cross-down.",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "fast_period": 10,
            "slow_period": 20,
            "trade_size": "100000",
        },
    },
    "rsi": {
        "label": "RSI Mean-Reversion",
        "description": "Enter long on RSI oversold cross-up, short on overbought cross-down.",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "rsi_period": 14,
            "oversold_level": 30.0,
            "overbought_level": 70.0,
            "trade_size": "100000",
        },
    },
    "macd": {
        "label": "MACD Crossover",
        "description": "Buy when MACD line crosses above signal line, sell on cross-down.",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "fast_period": 12,
            "slow_period": 26,
            "signal_period": 9,
            "trade_size": "100000",
        },
    },
    "bollinger_spot": {
        "label": "Bollinger Spot (mean reversion)",
        "description": "Spot-style mean reversion: long after price re-enters above the lower band; exit toward the middle band.",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "bb_period": 20,
            "bb_k": 2.0,
            "trade_size": "100000",
        },
    },
    "ema_atr_futures": {
        "label": "EMA + ATR trend (conservative)",
        "description": "Trend following with EMA stack and an ATR/close volatility floor; suited to directional futures-style tests on SIM.",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "fast_period": 8,
            "slow_period": 21,
            "atr_period": 14,
            "min_atr_ratio": 0.00005,
            "trade_size": "100000",
        },
    },
    "stoch_scalp": {
        "label": "Stochastic scalp (frequent signals)",
        "description": "Stochastic %K/%D crosses in overbought/oversold zones — more signals per bar series than plain RSI.",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "period_k": 9,
            "period_d": 3,
            "slowing": 3,
            "oversold": 25.0,
            "overbought": 75.0,
            "trade_size": "100000",
        },
    },
    "donchian_breakout": {
        "label": "Donchian channel breakout",
        "description": "Classic N-bar high/low breakout: go long when close exceeds the prior period high; short below the prior period low.",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "channel_period": 20,
            "trade_size": "100000",
        },
    },
    "cci_mr": {
        "label": "CCI mean reversion",
        "description": "Commodity Channel Index oscillator: long on cross up through oversold (e.g. −100), short on cross down through overbought (e.g. +100).",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "cci_period": 20,
            "cci_oversold": -100.0,
            "cci_overbought": 100.0,
            "trade_size": "100000",
        },
    },
    "keltner_breakout": {
        "label": "Keltner channel breakout",
        "description": "EMA of typical price ± ATR bands: long when close breaks above the upper band, short below the lower band (volatility-scaled breakout).",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "ema_period": 20,
            "atr_period": 14,
            "channel_mult": 2.0,
            "trade_size": "100000",
        },
    },
    "dmi_ema_trend": {
        "label": "DMI + EMA trend",
        "description": "Directional Movement (+DI vs −DI) aligned with fast/slow EMA stack and price vs slow EMA — trend entries when both agree.",
        "default_config": {
            "instrument_id": "EUR/USD.SIM",
            "bar_type": "EUR/USD.SIM-1-MINUTE-BID-INTERNAL",
            "dm_period": 14,
            "fast_period": 8,
            "slow_period": 21,
            "min_di_sum": 0.0,
            "trade_size": "100000",
        },
    },
}


class StrategyCreateRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: Optional[str] = None
    name: str = Field(..., min_length=1, max_length=100)
    type: str = "sma_crossover"
    description: str = ""
    instrument_id: str = "EUR/USD.SIM"
    bar_type: str = "EUR/USD.SIM-1-MINUTE-BID-INTERNAL"
    # SMA params
    fast_period: int = Field(10, ge=1, le=500)
    slow_period: int = Field(20, ge=1, le=500)
    # RSI params
    rsi_period: int = Field(14, ge=2, le=200)
    oversold_level: float = Field(30.0, ge=1, le=49)
    overbought_level: float = Field(70.0, ge=51, le=99)
    trade_size: str = "100000"
    signal_period: int = Field(9, ge=1, le=100)


def _nautilus_create_payload_from_stored(s: Dict[str, Any]) -> Dict[str, Any]:
    """Merge persisted config with type defaults for engine registration."""
    stype = s.get("type", "sma_crossover")
    if stype not in _STRATEGY_TYPES:
        return {}
    cfg = s.get("config") or {}
    if not isinstance(cfg, dict):
        cfg = {}
    defaults = _STRATEGY_TYPES[stype]["default_config"].copy()
    merged = {**defaults, **{k: v for k, v in cfg.items() if v is not None}}
    return {"id": s["id"], "name": s["name"], "type": stype, **merged}


def _db_row_to_strategy(row: Dict[str, Any]) -> Dict[str, Any]:
    """Convert a DB row into the dict shape used by _nautilus().strategies."""
    cfg = {}
    try:
        cfg = json.loads(row.get("config", "{}"))
    except Exception:
        pass
    return {
        "id": row["id"],
        "name": row["name"],
        "type": row["type"],
        "status": row.get("status", "stopped"),
        "description": row.get("description", ""),
        "config": cfg,
    }


async def load_strategies_from_db() -> None:
    """Called at startup to restore persisted strategies into _nautilus()."""
    rows = await database.list_strategies()
    for row in rows:
        sid = row["id"]
        if sid not in _nautilus().strategies:
            s = _db_row_to_strategy(row)
            _nautilus().strategies[sid] = s
            if s["type"] in _STRATEGY_TYPES:
                payload = _nautilus_create_payload_from_stored(s)
                if payload:
                    _nautilus().create_strategy(payload)
                # Restore the persisted status after create (create sets to 'created')
                if sid in _nautilus().strategies:
                    _nautilus().strategies[sid]["status"] = s["status"]


# ── Strategy types metadata endpoint ─────────────────────────────────────────

@router.get("/strategy-types")
async def list_strategy_types():
    types_list = [{"id": k, **v} for k, v in _STRATEGY_TYPES.items()]
    return {"types": types_list, "strategy_types": types_list}


# ── Nautilus native endpoints ─────────────────────────────────────────────────

@router.get("/nautilus/strategies")
async def nautilus_list_strategies():
    strategies = _nautilus().get_all_strategies()
    return {"success": True, "strategies": strategies, "count": len(strategies)}


@router.get("/nautilus/strategies/{strategy_id}")
async def nautilus_get_strategy(strategy_id: str):
    strategy = _nautilus().get_strategy(strategy_id)
    if not strategy:
        raise HTTPException(status_code=404, detail=f"Strategy {strategy_id} not found")
    return {"success": True, "strategy": strategy}


@router.post("/nautilus/strategies")
async def nautilus_create_strategy(request: StrategyCreateRequest, _user: dict = Depends(get_current_user)):
    result = _nautilus().create_strategy(request.model_dump())
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result["message"])
    return result


# ── UI-facing endpoints ───────────────────────────────────────────────────────

@router.get("/strategies")
async def list_strategies():
    # Check daily loss limit and auto-stop running strategies if exceeded
    try:
        from risk_engine import risk_engine
        await risk_engine.check_daily_loss_auto_stop()
    except Exception:
        pass  # Never fail the list endpoint due to risk check errors
    strategies = _nautilus().get_all_strategies()
    result = []
    for strategy in strategies:
        br = _nautilus().get_backtest_results(strategy["id"])
        cfg = strategy.get("config") or {}
        if hasattr(cfg, "instrument_id"):
            instrument = str(cfg.instrument_id)
        elif isinstance(cfg, dict):
            instrument = cfg.get("instrument_id", "EUR/USD.SIM")
        else:
            instrument = "EUR/USD.SIM"
        # Merge backtest results with live DB orders for up-to-date performance
        db_orders = await database.list_orders()
        filled_orders = [o for o in db_orders if o.get("status") == "filled"]
        db_pnl = sum(float(o.get("pnl") or 0) for o in filled_orders)
        db_trades = len(filled_orders)
        total_pnl = br.get("total_pnl", 0.0) if br else 0.0
        total_trades = br.get("total_trades", 0) if br else 0
        # Use DB values if greater (live orders supplement backtest)
        if db_pnl != 0.0 or db_trades > 0:
            total_pnl = db_pnl
            total_trades = db_trades
        result.append(
            {
                "id": strategy["id"],
                "name": strategy["name"],
                "type": strategy["type"],
                "status": strategy["status"],
                "description": strategy.get("description", ""),
                "instrument": instrument,
                "performance": {
                    "total_pnl": total_pnl,
                    "total_trades": total_trades,
                    "win_rate": (br.get("win_rate", 0.0) / 100.0) if br else 0.0,
                },
            }
        )
    return {"strategies": result, "count": len(result)}


@router.post("/strategies")
async def create_strategy(body: Dict[str, Any] = Body(...), _user: dict = Depends(get_current_user)):
    strategy_type = body.get("type", "sma_crossover")
    if strategy_type not in _STRATEGY_TYPES:
        raise HTTPException(status_code=400, detail=f"Unknown strategy type: {strategy_type}")

    name = body.get("name", "")
    if not name or not str(name).strip():
        raise HTTPException(status_code=422, detail="'name' is required and must not be empty")

    # SMA period validation
    if strategy_type == "sma_crossover":
        fast = int(body.get("fast_period") or 10)
        slow = int(body.get("slow_period") or 20)
        if fast >= slow:
            raise HTTPException(
                status_code=422,
                detail=f"fast_period ({fast}) must be less than slow_period ({slow})",
            )

    # RSI validation
    if strategy_type == "rsi":
        rsi_period = int(body.get("rsi_period") or 14)
        oversold = float(body.get("oversold_level") or 30.0)
        overbought = float(body.get("overbought_level") or 70.0)
        if rsi_period < 2:
            raise HTTPException(status_code=422, detail="rsi_period must be >= 2")
        if oversold >= overbought:
            raise HTTPException(
                status_code=422,
                detail=f"oversold_level ({oversold}) must be less than overbought_level ({overbought})",
            )

    # MACD validation
    if strategy_type == "macd":
        fast = int(body.get("fast_period") or 12)
        slow = int(body.get("slow_period") or 26)
        if fast >= slow:
            raise HTTPException(
                status_code=422,
                detail=f"MACD fast_period ({fast}) must be less than slow_period ({slow})",
            )

    if strategy_type == "bollinger_spot":
        bb_period = int(body.get("bb_period") or 20)
        bb_k = float(body.get("bb_k") or 2.0)
        if bb_period < 2:
            raise HTTPException(status_code=422, detail="bb_period must be >= 2")
        if bb_k <= 0:
            raise HTTPException(status_code=422, detail="bb_k must be > 0")

    if strategy_type == "ema_atr_futures":
        fast = int(body.get("fast_period") or 8)
        slow = int(body.get("slow_period") or 21)
        atr_period = int(body.get("atr_period") or 14)
        min_atr = float(body.get("min_atr_ratio") or 0.00005)
        if fast >= slow:
            raise HTTPException(
                status_code=422,
                detail=f"fast_period ({fast}) must be less than slow_period ({slow})",
            )
        if atr_period < 2:
            raise HTTPException(status_code=422, detail="atr_period must be >= 2")
        if min_atr <= 0:
            raise HTTPException(status_code=422, detail="min_atr_ratio must be > 0")

    if strategy_type == "stoch_scalp":
        oversold = float(body.get("oversold") or 25.0)
        overbought = float(body.get("overbought") or 75.0)
        pk = int(body.get("period_k") or 9)
        pd = int(body.get("period_d") or 3)
        slowing = int(body.get("slowing") or 3)
        if oversold >= overbought:
            raise HTTPException(
                status_code=422,
                detail=f"oversold ({oversold}) must be less than overbought ({overbought})",
            )
        if pk < 2 or pd < 1 or slowing < 1:
            raise HTTPException(status_code=422, detail="Invalid stochastic periods")

    if strategy_type == "donchian_breakout":
        cp = int(body.get("channel_period") or 20)
        if cp < 2:
            raise HTTPException(status_code=422, detail="channel_period must be >= 2")

    if strategy_type == "cci_mr":
        cci_p = int(body.get("cci_period") or 20)
        os_lvl = float(body.get("cci_oversold") or -100.0)
        ob_lvl = float(body.get("cci_overbought") or 100.0)
        if cci_p < 5:
            raise HTTPException(status_code=422, detail="cci_period must be >= 5")
        if os_lvl >= ob_lvl:
            raise HTTPException(
                status_code=422,
                detail=f"cci_oversold ({os_lvl}) must be less than cci_overbought ({ob_lvl})",
            )

    if strategy_type == "keltner_breakout":
        ema_p = int(body.get("ema_period") or 20)
        atr_p = int(body.get("atr_period") or 14)
        mult = float(body.get("channel_mult") or 2.0)
        if ema_p < 2:
            raise HTTPException(status_code=422, detail="ema_period must be >= 2")
        if atr_p < 2:
            raise HTTPException(status_code=422, detail="atr_period must be >= 2")
        if mult <= 0:
            raise HTTPException(status_code=422, detail="channel_mult must be > 0")

    if strategy_type == "dmi_ema_trend":
        dm_p = int(body.get("dm_period") or 14)
        fast = int(body.get("fast_period") or 8)
        slow = int(body.get("slow_period") or 21)
        min_sum = float(body.get("min_di_sum") or 0.0)
        if dm_p < 2:
            raise HTTPException(status_code=422, detail="dm_period must be >= 2")
        if fast >= slow:
            raise HTTPException(
                status_code=422,
                detail=f"fast_period ({fast}) must be less than slow_period ({slow})",
            )
        if min_sum < 0:
            raise HTTPException(status_code=422, detail="min_di_sum must be >= 0")

    defaults = _STRATEGY_TYPES[strategy_type]["default_config"].copy()
    sid = body.get("id") or f"STR-{uuid.uuid4().hex[:8].upper()}"
    description = body.get("description", _STRATEGY_TYPES[strategy_type]["description"])

    # Build config from request body, falling back to defaults for missing/null values
    config = {k: (body.get(k) if body.get(k) is not None else defaults[k]) for k in defaults}

    now = datetime.now(timezone.utc).isoformat()
    strategy_row = {
        "id": sid,
        "name": name,
        "type": strategy_type,
        "status": "stopped",
        "description": description,
        "config": config,
        "created_at": now,
        "updated_at": now,
    }

    # Persist to DB
    await database.save_strategy(strategy_row)

    result = _nautilus().create_strategy({**config, "id": sid, "name": name, "type": strategy_type})
    # Validate result is a real dict with a string strategy_id (guards against MagicMock in tests)
    result_sid = result.get("strategy_id") if isinstance(result, dict) else None
    if result_sid and isinstance(result_sid, str) and result.get("success"):
        actual_sid = result_sid
        # If nautilus assigned a different ID, update DB
        if actual_sid != sid:
            strategy_row["id"] = actual_sid
            await database.delete_strategy(sid)
            await database.save_strategy(strategy_row)
        sys = _nautilus()
        if hasattr(sys, "strategies") and isinstance(sys.strategies, dict) and actual_sid in sys.strategies:
            sys.strategies[actual_sid]["description"] = description
            sys.strategies[actual_sid]["status"] = "stopped"
        return {"success": True, "strategy_id": actual_sid, "strategy": strategy_row}

    return {"success": True, "strategy_id": sid, "strategy": strategy_row}


@router.delete("/strategies/{strategy_id}")
async def delete_strategy(strategy_id: str, _user: dict = Depends(get_current_user)):
    if not await _strategy_exists(strategy_id):
        raise HTTPException(status_code=404, detail=f"Strategy {strategy_id} not found")
    sys = _nautilus()
    if hasattr(sys, "strategies") and isinstance(sys.strategies, dict) and strategy_id in sys.strategies:
        del sys.strategies[strategy_id]
    await database.delete_strategy(strategy_id)
    return {"success": True, "message": f"Strategy {strategy_id} deleted"}


async def _strategy_exists(strategy_id: str) -> bool:
    """Check if a strategy exists — in-memory first, DB as fallback."""
    sys = _nautilus()
    if hasattr(sys, "strategies") and isinstance(sys.strategies, dict):
        if strategy_id in sys.strategies:
            return True
    # Fallback: check DB (handles mocked nautilus_system in tests)
    rows = await database.list_strategies()
    return any(r["id"] == strategy_id for r in rows)


@router.post("/strategies/{strategy_id}/start")
async def start_strategy(strategy_id: str, _user: dict = Depends(get_current_user)):
    if not await _strategy_exists(strategy_id):
        raise HTTPException(status_code=404, detail=f"Strategy {strategy_id} not found")
    _nautilus().start_strategy(strategy_id)
    await database.update_strategy_status(strategy_id, "running")
    return {
        "success": True,
        "message": f"Strategy {strategy_id} started",
        "live_engine_registered": True,
    }


@router.post("/strategies/{strategy_id}/stop")
async def stop_strategy(strategy_id: str, _user: dict = Depends(get_current_user)):
    if not await _strategy_exists(strategy_id):
        raise HTTPException(status_code=404, detail=f"Strategy {strategy_id} not found")
    _nautilus().stop_strategy(strategy_id)
    await database.update_strategy_status(strategy_id, "stopped")
    return {
        "success": True,
        "message": f"Strategy {strategy_id} stopped",
        "live_engine_registered": False,
    }
