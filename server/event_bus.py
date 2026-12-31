from __future__ import annotations

import asyncio
import logging
import time
from abc import ABC, abstractmethod
from typing import Any, Awaitable, Callable

import httpx

from server.database import Database

logger = logging.getLogger("pulsedeck.events")


class AlertChannel(ABC):
    """Reserved alert delivery interface.

    To add WeCom / DingTalk / Feishu / Email notifications later, subclass
    AlertChannel and register it on EventBus without changing core logic.
    """

    channel_type: str = "custom"

    @abstractmethod
    async def send(self, event: dict[str, Any], config: dict[str, Any]) -> None:
        raise NotImplementedError


class GenericWebhookAlertChannel(AlertChannel):
    channel_type = "webhook"

    async def send(self, event: dict[str, Any], config: dict[str, Any]) -> None:
        url = (config.get("url") or "").strip()
        if not url:
            return
        async with httpx.AsyncClient(timeout=5.0) as client:
            await client.post(url, json={"source": "pulsedeck", "event": event})


class EventBus:
    def __init__(
        self,
        db: Database,
        on_broadcast: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
    ) -> None:
        self.db = db
        self.on_broadcast = on_broadcast
        self._channels: dict[str, AlertChannel] = {
            "webhook": GenericWebhookAlertChannel(),
        }

    def register_channel(self, channel: AlertChannel) -> None:
        self._channels[channel.channel_type] = channel

    async def emit(
        self,
        *,
        node_id: str,
        node_name: str = "",
        service_id: str = "",
        service_name: str = "",
        event_type: str,
        level: str = "info",
        message: str,
        detail: dict[str, Any] | None = None,
        ts: float | None = None,
    ) -> dict[str, Any]:
        event = self.db.insert_event(
            ts=ts or time.time(),
            node_id=node_id,
            node_name=node_name or node_id,
            service_id=service_id,
            service_name=service_name,
            event_type=event_type,
            level=level,
            message=message,
            detail=detail or {},
        )
        if self.on_broadcast:
            await self.on_broadcast({"type": "event", "event": event})
        asyncio.create_task(self._dispatch_alerts(event))
        return event

    async def _dispatch_alerts(self, event: dict[str, Any]) -> None:
        try:
            configs = self.db.list_alert_channels()
            for cfg in configs:
                if not cfg.get("enabled"):
                    continue
                allowed = cfg.get("events") or []
                if allowed and event["event_type"] not in allowed and "*" not in allowed:
                    continue
                driver = self._channels.get(cfg.get("type", "webhook"))
                if not driver:
                    continue
                try:
                    await driver.send(event, cfg)
                except Exception as exc:
                    logger.warning("Alert channel %s delivery failed: %s", cfg.get("id"), exc)
        except Exception as exc:
            logger.debug("Alert dispatch skipped: %s", exc)
