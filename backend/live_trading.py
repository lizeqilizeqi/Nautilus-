"""
LiveTradingManager — Sprint 2 (S2-01 through S2-05).

Manages the lifecycle of live adapter connections and order routing.
Uses NautilusTrader's built-in adapter HTTP clients — NOT custom REST code.

Architecture:
- BinanceHttpClient + BinanceSpotAccountHttpAPI  → Nautilus Binance infrastructure
- BybitHttpClient   + BybitAccountHttpAPI        → Nautilus Bybit infrastructure
- LiveTradingManager wraps these for FastAPI to call

State:
- S2-01: LiveTradingManager class with full interface
- S2-02: connect_binance() / connect_bybit() using Nautilus adapter clients
- S2-03: submit_order() / cancel_order() via Nautilus adapter HTTP APIs
- S2-04: sync_positions() via Nautilus adapter account queries
- S2-05: subscribe_ticker() with exponential-backoff reconnect
"""

import asyncio
import json
import logging
import os
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional

logger = logging.getLogger(__name__)


def _resolve_binance_environment():
    """Return BinanceEnvironment from BINANCE_NAUTILUS_ENVIRONMENT (LIVE | DEMO | TESTNET)."""
    from nautilus_trader.adapters.binance.common.enums import BinanceEnvironment

    raw = (os.getenv("BINANCE_NAUTILUS_ENVIRONMENT") or "LIVE").strip().upper()
    env_map = {
        "LIVE": BinanceEnvironment.LIVE,
        "DEMO": BinanceEnvironment.DEMO,
        "TESTNET": BinanceEnvironment.TESTNET,
    }
    return env_map.get(raw, BinanceEnvironment.LIVE)


def _binance_spot_http_base_url() -> str:
    """
    Spot REST base URL for the configured environment.

    Set BINANCE_NAUTILUS_ENVIRONMENT to one of: LIVE (default), DEMO, TESTNET.
    """
    from nautilus_trader.adapters.binance.common.enums import BinanceAccountType
    from nautilus_trader.adapters.binance.common.urls import get_http_base_url

    return get_http_base_url(BinanceAccountType.SPOT, _resolve_binance_environment(), is_us=False)


def _binance_usdt_futures_http_base_url() -> str:
    """USDT-M futures REST base URL (Demo → https://demo-fapi.binance.com)."""
    from nautilus_trader.adapters.binance.common.enums import BinanceAccountType
    from nautilus_trader.adapters.binance.common.urls import get_http_base_url

    return get_http_base_url(
        BinanceAccountType.USDT_FUTURES,
        _resolve_binance_environment(),
        is_us=False,
    )


class BinanceAuthError(ConnectionError):
    """Raised when Binance explicitly rejects credentials (HTTP 401/403)."""


class BybitAuthError(ConnectionError):
    """Raised when Bybit explicitly rejects credentials (HTTP 401/403)."""


@dataclass
class AdapterConnection:
    adapter_id: str
    connection_id: str
    status: str = "connected"
    node: Any = None  # reserved for future TradingNode reference
    # NautilusTrader HTTP API objects (set after successful connect)
    binance_spot_api: Any = None   # BinanceSpotAccountHttpAPI
    binance_futures_api: Any = None  # BinanceFuturesAccountHttpAPI (USDT-M)
    bybit_account_api: Any = None  # BybitAccountHttpAPI


# ── Nautilus clock singleton (reused across connections) ──────────────────────

_nautilus_clock = None


def _get_clock():
    global _nautilus_clock
    if _nautilus_clock is None:
        from nautilus_trader.common.component import LiveClock
        _nautilus_clock = LiveClock()
    return _nautilus_clock


class LiveTradingManager:
    """
    Thread-safe manager for live adapter connections and order routing.

    Uses NautilusTrader's own HTTP client infrastructure for all exchange calls.
    All state-mutating methods are guarded by asyncio.Lock.
    """

    def __init__(self) -> None:
        self._connections: Dict[str, AdapterConnection] = {}
        self._is_active: bool = False
        self._lock: asyncio.Lock = asyncio.Lock()
        self._order_callbacks: List[Callable] = []

    # ── Connection state ──────────────────────────────────────────────────────

    def is_connected(self, adapter_id: Optional[str] = None) -> bool:
        if adapter_id:
            conn = self._connections.get(adapter_id)
            return conn is not None and conn.status in ("connected", "connected_offline")
        return any(
            c.status in ("connected", "connected_offline")
            for c in self._connections.values()
        )

    def get_status(self) -> Dict[str, Any]:
        return {
            "is_active": self._is_active,
            "connections": {
                k: {
                    "adapter_id": v.adapter_id,
                    "status": v.status,
                    "connection_id": v.connection_id,
                }
                for k, v in self._connections.items()
            },
        }

    # ── Adapter connections ───────────────────────────────────────────────────

    @staticmethod
    def _make_binance_spot_api(api_key: str, api_secret: str) -> Any:
        """
        Build a BinanceSpotAccountHttpAPI using NautilusTrader's own HTTP client.
        All request signing is handled by the Nautilus BinanceHttpClient.
        """
        from nautilus_trader.adapters.binance.http.client import BinanceHttpClient
        from nautilus_trader.adapters.binance.spot.execution import BinanceSpotAccountHttpAPI
        from nautilus_trader.adapters.binance.common.enums import BinanceAccountType

        clock = _get_clock()
        base_url = _binance_spot_http_base_url()
        client = BinanceHttpClient(
            clock=clock,
            api_key=api_key,
            api_secret=api_secret,
            base_url=base_url,
        )
        return BinanceSpotAccountHttpAPI(
            client=client,
            clock=clock,
            account_type=BinanceAccountType.SPOT,
        )

    @staticmethod
    def _make_binance_futures_usdt_api(api_key: str, api_secret: str) -> Any:
        """USDT-M futures account API (use with BINANCE_NAUTILUS_ENVIRONMENT=DEMO for Binance Demo Trading)."""
        from nautilus_trader.adapters.binance.common.enums import BinanceAccountType
        from nautilus_trader.adapters.binance.futures.http.account import BinanceFuturesAccountHttpAPI
        from nautilus_trader.adapters.binance.http.client import BinanceHttpClient

        clock = _get_clock()
        base_url = _binance_usdt_futures_http_base_url()
        client = BinanceHttpClient(
            clock=clock,
            api_key=api_key,
            api_secret=api_secret,
            base_url=base_url,
        )
        return BinanceFuturesAccountHttpAPI(
            client=client,
            clock=clock,
            account_type=BinanceAccountType.USDT_FUTURES,
        )

    @staticmethod
    def _make_bybit_account_api(api_key: str, api_secret: str) -> Any:
        """
        Build a BybitAccountHttpAPI using NautilusTrader's own HTTP client.
        """
        from nautilus_trader.adapters.bybit.http.client import BybitHttpClient
        from nautilus_trader.adapters.bybit.http.account import BybitAccountHttpAPI

        clock = _get_clock()
        client = BybitHttpClient(
            clock=clock,
            api_key=api_key,
            api_secret=api_secret,
            base_url="https://api.bybit.com",
        )
        return BybitAccountHttpAPI(client=client, clock=clock)

    async def connect_binance(self, api_key: str, api_secret: str) -> Dict[str, Any]:
        """
        Connect Binance Spot adapter using NautilusTrader's HTTP client.
        Verifies credentials via _verify_binance_credentials().
        """
        async with self._lock:
            if not api_key or not api_secret:
                raise ConnectionError("api_key and api_secret are required")

            spot_api = self._make_binance_spot_api(api_key, api_secret)
            verified = False
            account_info: Dict[str, Any] = {}

            try:
                account_info = await self._verify_binance_credentials(
                    api_key, api_secret, spot_api=spot_api
                )
                verified = True
            except BinanceAuthError:
                raise
            except Exception:
                # Network / timeout → connected_offline
                pass

            connection_id = f"CONN-BINANCE-{uuid.uuid4().hex[:8].upper()}"
            status = "connected" if verified else "connected_offline"
            self._connections["binance"] = AdapterConnection(
                adapter_id="binance",
                connection_id=connection_id,
                status=status,
                binance_spot_api=spot_api,
            )
            self._is_active = True
            return {
                "success": True,
                "connection_id": connection_id,
                "verified": verified,
                "account_info": account_info,
            }

    async def connect_binance_futures_usdt(self, api_key: str, api_secret: str) -> Dict[str, Any]:
        """
        Connect Binance USDT-M Futures (including Demo Trading on demo-fapi.binance.com).
        """
        async with self._lock:
            if not api_key or not api_secret:
                raise ConnectionError("api_key and api_secret are required")

            futures_api = self._make_binance_futures_usdt_api(api_key, api_secret)
            verified = False
            account_info: Dict[str, Any] = {}

            try:
                account_info = await self._verify_binance_futures_credentials(futures_api=futures_api)
                verified = True
            except BinanceAuthError:
                raise
            except Exception:
                pass

            connection_id = f"CONN-BINANCE-FUT-{uuid.uuid4().hex[:8].upper()}"
            status = "connected" if verified else "connected_offline"
            self._connections["binance_futures"] = AdapterConnection(
                adapter_id="binance_futures",
                connection_id=connection_id,
                status=status,
                binance_futures_api=futures_api,
            )
            self._is_active = True
            return {
                "success": True,
                "connection_id": connection_id,
                "verified": verified,
                "account_info": account_info,
            }

    async def _verify_binance_futures_credentials(self, futures_api: Any) -> Dict[str, Any]:
        """Verify Binance USDT-M futures keys via GET /fapi/v2/account."""
        try:
            info = await futures_api.query_futures_account_info()
            return {
                "valid": True,
                "can_trade": bool(getattr(info, "canTrade", False)),
                "can_deposit": bool(getattr(info, "canDeposit", False)),
                "account_type": "USDT_FUTURES",
            }
        except Exception as exc:
            err_msg = str(exc)
            if "HTTP 401" in err_msg or "HTTP 403" in err_msg:
                raise BinanceAuthError(
                    f"Binance Futures rejected credentials: {exc}. "
                    "Use Demo keys with backend .env BINANCE_NAUTILUS_ENVIRONMENT=DEMO; "
                    "use the 'Binance Futures' adapter (not Spot 'Binance').",
                ) from exc
            raise ConnectionError(f"Binance Futures API unreachable: {exc}") from exc

    async def _verify_binance_credentials(
        self,
        api_key: str,
        api_secret: str,
        spot_api: Any = None,
    ) -> Dict[str, Any]:
        """
        Verify Binance credentials using NautilusTrader's BinanceSpotAccountHttpAPI.

        Kept as a named method so tests can patch it independently.
        Returns {"valid": True, "can_trade": bool, ...} on success.
        Raises BinanceAuthError if Binance rejects the credentials.
        Raises ConnectionError on network/timeout issues.
        """
        if spot_api is None:
            spot_api = self._make_binance_spot_api(api_key, api_secret)

        try:
            info = await spot_api.query_spot_account_info()
            return {
                "valid": True,
                "can_trade": getattr(info, "canTrade", False),
                "can_withdraw": getattr(info, "canWithdraw", False),
                "account_type": getattr(info, "accountType", "SPOT"),
            }
        except Exception as exc:
            err_msg = str(exc)
            # Only treat as hard auth failure when Binance explicitly rejects
            # the credentials with HTTP 401 or 403. All other errors (network,
            # timeout, SSL, unknown) are treated as connectivity issues.
            if "HTTP 401" in err_msg or "HTTP 403" in err_msg:
                raise BinanceAuthError(
                    f"Binance Spot rejected credentials: {exc}. "
                    "If your keys are for Binance *Futures / Demo trading* (U本位模拟), "
                    "use the 'Binance Futures' adapter card instead of 'Binance' (Spot only).",
                ) from exc
            raise ConnectionError(f"Binance API unreachable: {exc}") from exc

    async def connect_bybit(self, api_key: str, api_secret: str) -> Dict[str, Any]:
        """
        Connect Bybit adapter using NautilusTrader's HTTP client.
        Verifies credentials via fetch_account_info().
        """
        async with self._lock:
            if not api_key or not api_secret:
                raise ConnectionError("api_key and api_secret are required")

            bybit_api = self._make_bybit_account_api(api_key, api_secret)
            verified = False
            account_info: Dict[str, Any] = {}

            try:
                info = await bybit_api.fetch_account_info()
                verified = True
                account_info = {
                    "unified_margin_status": getattr(info, "unifiedMarginStatus", None),
                    "account_type": "UNIFIED",
                }
            except BybitAuthError:
                raise
            except Exception as exc:
                err_msg = str(exc).lower()
                if any(k in err_msg for k in ("401", "403", "invalid", "10003", "10004")):
                    raise BybitAuthError(
                        f"Bybit rejected credentials: {exc}"
                    ) from exc
                # Network / timeout → connected_offline

            connection_id = f"CONN-BYBIT-{uuid.uuid4().hex[:8].upper()}"
            status = "connected" if verified else "connected_offline"
            self._connections["bybit"] = AdapterConnection(
                adapter_id="bybit",
                connection_id=connection_id,
                status=status,
                bybit_account_api=bybit_api,
            )
            self._is_active = True
            return {
                "success": True,
                "connection_id": connection_id,
                "verified": verified,
                "account_info": account_info,
            }

    async def disconnect(self, adapter_id: str) -> Dict[str, Any]:
        async with self._lock:
            conn = self._connections.get(adapter_id)
            if conn:
                conn.status = "disconnected"
            if not self.is_connected():
                self._is_active = False
            return {"success": True}

    # ── Order management (via Nautilus adapter HTTP APIs) ─────────────────────

    async def submit_order(self, order: Dict[str, Any]) -> Dict[str, Any]:
        """
        Submit an order via the connected exchange's Nautilus HTTP API.
        Routes to Binance or Bybit based on active connection.
        """
        if not self.is_connected():
            raise RuntimeError("No adapter connected. Connect an exchange adapter first.")

        for adapter_id, conn in self._connections.items():
            if conn.status not in ("connected", "connected_offline"):
                continue
            try:
                if adapter_id == "binance" and conn.binance_spot_api:
                    return await self._submit_binance_order(conn, order, futures=False)
                if adapter_id == "binance_futures" and conn.binance_futures_api:
                    return await self._submit_binance_order(conn, order, futures=True)
                elif adapter_id == "bybit" and conn.bybit_account_api:
                    return await self._submit_bybit_order(conn, order)
            except Exception as exc:
                logger.warning("Exchange order submission failed (%s): %s", adapter_id, exc)
                raise RuntimeError(str(exc)) from exc

        raise RuntimeError("No active exchange connection available.")

    async def _submit_binance_order(
        self,
        conn: AdapterConnection,
        order: Dict[str, Any],
        *,
        futures: bool = False,
    ) -> Dict[str, Any]:
        from nautilus_trader.adapters.binance.common.enums import (
            BinanceOrderSide,
            BinanceOrderType,
            BinanceTimeInForce,
        )

        api = conn.binance_futures_api if futures else conn.binance_spot_api
        if api is None:
            raise RuntimeError("Binance HTTP client is not initialized for this connection")

        symbol = order.get("instrument", "BTCUSDT").replace("/", "").split(".")[0]
        side = BinanceOrderSide(order.get("side", "BUY").upper())
        order_type_str = order.get("type", "MARKET").upper()
        order_type = BinanceOrderType(order_type_str)
        quantity = str(order.get("quantity", 0.001))
        price = str(order.get("price")) if order.get("price") else None
        tif = BinanceTimeInForce.GTC if order_type == BinanceOrderType.LIMIT else None

        result = await api.new_order(
            symbol=symbol,
            side=side,
            order_type=order_type,
            time_in_force=tif,
            quantity=quantity,
            price=price,
        )

        order_id = str(getattr(result, "orderId", "") or getattr(result, "order_id", ""))
        return {
            "success": True,
            "order_id": order_id,
            "exchange_order_id": order_id,
            "client_order_id": str(getattr(result, "clientOrderId", "")),
            "status": str(getattr(result, "status", "NEW")).lower(),
            "exchange": "BINANCE",
        }

    async def _submit_bybit_order(
        self, conn: AdapterConnection, order: Dict[str, Any]
    ) -> Dict[str, Any]:
        from nautilus_trader.adapters.bybit.common.enums import (
            BybitProductType,
            BybitOrderSide,
            BybitOrderType,
        )

        symbol = order.get("instrument", "BTCUSDT").replace("/", "").split(".")[0]
        side_str = order.get("side", "BUY").capitalize()
        side = BybitOrderSide(side_str if side_str in ("Buy", "Sell") else "Buy")
        order_type_str = order.get("type", "Market").capitalize()
        order_type = BybitOrderType(order_type_str if order_type_str in ("Market", "Limit") else "Market")
        quantity = str(order.get("quantity", 0.001))
        price = str(order.get("price")) if order.get("price") else None

        result = await conn.bybit_account_api.place_order(
            product_type=BybitProductType.SPOT,
            symbol=symbol,
            side=side,
            order_type=order_type,
            quantity=quantity,
            quote_quantity=False,
            price=price,
        )

        order_id = str(getattr(result, "orderId", "") or "")
        return {
            "success": True,
            "order_id": order_id,
            "exchange_order_id": order_id,
            "status": "pending",
            "exchange": "BYBIT",
        }

    async def cancel_order(self, order_id: str, symbol: str = "BTCUSDT") -> Dict[str, Any]:
        """Cancel an order on the connected exchange via Nautilus HTTP API."""
        if not self.is_connected():
            raise RuntimeError("No adapter connected.")

        for adapter_id, conn in self._connections.items():
            if conn.status not in ("connected", "connected_offline"):
                continue
            try:
                if adapter_id == "binance" and conn.binance_spot_api:
                    result = await conn.binance_spot_api.cancel_order(
                        symbol=symbol, order_id=int(order_id) if order_id.isdigit() else None,
                        orig_client_order_id=None if order_id.isdigit() else order_id,
                    )
                    return {
                        "success": True,
                        "order_id": order_id,
                        "status": str(getattr(result, "status", "CANCELED")).lower(),
                    }
                if adapter_id == "binance_futures" and conn.binance_futures_api:
                    result = await conn.binance_futures_api.cancel_order(
                        symbol=symbol, order_id=int(order_id) if order_id.isdigit() else None,
                        orig_client_order_id=None if order_id.isdigit() else order_id,
                    )
                    return {
                        "success": True,
                        "order_id": order_id,
                        "status": str(getattr(result, "status", "CANCELED")).lower(),
                    }
                elif adapter_id == "bybit" and conn.bybit_account_api:
                    from nautilus_trader.adapters.bybit.common.enums import BybitProductType
                    result = await conn.bybit_account_api.cancel_order(
                        product_type=BybitProductType.SPOT,
                        symbol=symbol,
                        venue_order_id=order_id,
                    )
                    return {"success": True, "order_id": order_id}
            except Exception as exc:
                logger.warning("Exchange cancel order failed (%s): %s", adapter_id, exc)
                return {"success": False, "order_id": order_id, "error": str(exc)}

        return {"success": True, "order_id": order_id}

    async def sync_positions(self) -> List[Dict[str, Any]]:
        """
        Fetch account balances/positions from the connected exchange
        via NautilusTrader's account HTTP APIs.
        """
        if not self.is_connected():
            return []

        all_positions: List[Dict[str, Any]] = []
        for adapter_id, conn in self._connections.items():
            if conn.status not in ("connected", "connected_offline"):
                continue
            try:
                if adapter_id == "binance" and conn.binance_spot_api:
                    positions = await self._fetch_binance_positions(conn)
                elif adapter_id == "binance_futures" and conn.binance_futures_api:
                    positions = await self._fetch_binance_futures_positions(conn)
                elif adapter_id == "bybit" and conn.bybit_account_api:
                    positions = await self._fetch_bybit_positions(conn)
                else:
                    positions = []
                all_positions.extend(positions)
            except Exception as exc:
                logger.warning("Position sync failed (%s): %s", adapter_id, exc)

        return all_positions

    async def _fetch_binance_positions(self, conn: AdapterConnection) -> List[Dict[str, Any]]:
        """Query Binance SPOT account and return non-zero balances as positions."""
        info = await conn.binance_spot_api.query_spot_account_info()
        positions = []
        for balance in getattr(info, "balances", []):
            free = float(getattr(balance, "free", 0))
            locked = float(getattr(balance, "locked", 0))
            total = free + locked
            if total > 0:
                asset = str(getattr(balance, "asset", ""))
                positions.append({
                    "instrument": f"{asset}USDT",
                    "side": "LONG",
                    "quantity": total,
                    "free": free,
                    "locked": locked,
                    "source": "live",
                    "exchange": "BINANCE",
                })
        return positions

    async def _fetch_binance_futures_positions(self, conn: AdapterConnection) -> List[Dict[str, Any]]:
        """Summarize USDT-M futures wallet from account info."""
        info = await conn.binance_futures_api.query_futures_account_info()
        positions: List[Dict[str, Any]] = []
        twb = getattr(info, "totalWalletBalance", None)
        if twb is not None and float(twb) > 0:
            upnl = float(getattr(info, "totalUnrealizedProfit", None) or 0)
            positions.append(
                {
                    "instrument": "USDT-MARGIN",
                    "side": "BALANCE",
                    "quantity": float(twb),
                    "unrealized_pnl": upnl,
                    "source": "live",
                    "exchange": "BINANCE",
                },
            )
        return positions

    async def _fetch_bybit_positions(self, conn: AdapterConnection) -> List[Dict[str, Any]]:
        """Query Bybit wallet balance and return non-zero coins as positions."""
        wallets, _ = await conn.bybit_account_api.query_wallet_balance()
        positions = []
        for wallet in wallets:
            for coin in getattr(wallet, "coin", []):
                total = float(getattr(coin, "walletBalance", 0) or 0)
                if total > 0:
                    asset = str(getattr(coin, "coin", ""))
                    positions.append({
                        "instrument": f"{asset}USDT",
                        "side": "LONG",
                        "quantity": total,
                        "equity": float(getattr(coin, "equity", total) or total),
                        "source": "live",
                        "exchange": "BYBIT",
                    })
        return positions

    # ── Market data WebSocket ─────────────────────────────────────────────────

    async def _connect_ws(
        self, symbol: str, on_message: Callable, backoff: float = 1.0
    ) -> None:
        """
        Open a single WebSocket session to the Binance ticker stream.
        Raises on disconnect (caller handles reconnect).
        """
        import websockets  # type: ignore

        url = f"wss://stream.binance.com:9443/ws/{symbol.lower()}@ticker"
        async with websockets.connect(url, ping_interval=20, ping_timeout=20) as ws:
            async for raw in ws:
                data = json.loads(raw)
                await on_message(data)

    async def subscribe_ticker(
        self, symbol: str, on_message: Callable, backoff: float = 1.0
    ) -> None:
        """
        Subscribe to Binance WebSocket ticker stream with exponential-backoff reconnect.
        Runs forever — cancel the task to stop.
        """
        max_backoff = 60.0
        current_backoff = backoff

        while True:
            try:
                await self._connect_ws(symbol, on_message, backoff=current_backoff)
                await asyncio.sleep(0)
            except asyncio.CancelledError:
                raise
            except Exception:
                await asyncio.sleep(current_backoff)
                current_backoff = min(current_backoff * 2, max_backoff)


async def process_order_update(update: Dict[str, Any]) -> None:
    """
    Process an order status update received from the exchange WebSocket.
    Updates the order status in the DB.
    """
    import database

    exchange_order_id = update.get("orderId", "")
    status = update.get("status", "").lower()
    executed_qty = float(update.get("executedQty", 0))

    if not exchange_order_id:
        return

    status_map = {
        "filled": "filled",
        "partially_filled": "partial",
        "canceled": "CANCELLED",
        "cancelled": "CANCELLED",
        "rejected": "rejected",
        "pending": "PENDING",
        "new": "PENDING",
    }
    db_status = status_map.get(status, status)

    async with database.aiosqlite.connect(database.DB_PATH) as db:
        await db.execute(
            "UPDATE orders SET status=?, filled_qty=? WHERE exchange_order_id=?",
            (db_status, executed_qty, str(exchange_order_id)),
        )
        await db.commit()
