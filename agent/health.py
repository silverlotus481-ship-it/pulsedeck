from __future__ import annotations

import asyncio
import time
import urllib.error
import urllib.request
from typing import Any


def _parse_host_port(target: str) -> tuple[str, int]:
    raw = target.strip()
    if raw.isdigit():
        return "127.0.0.1", int(raw)
    if "://" in raw:
        raw = raw.split("://", 1)[1]
    raw = raw.split("/", 1)[0]
    if ":" in raw:
        host, port_s = raw.rsplit(":", 1)
        return host or "127.0.0.1", int(port_s)
    return "127.0.0.1", int(raw)


_DIRECT_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _sync_http_check(url: str, timeout_sec: float, expected_status: int) -> tuple[bool, int | None, str]:
    req = urllib.request.Request(url, headers={"User-Agent": "PulseDeck-Probe/0.1"})
    try:
        # Bypass OS/env HTTP proxy (e.g. Clash/v2rayN) for direct local & LAN health probes
        with _DIRECT_OPENER.open(req, timeout=timeout_sec) as resp:
            code = int(resp.getcode() or 200)
            ok = (code == expected_status) if expected_status > 0 else (200 <= code < 400)
            return ok, code, f"HTTP {code}"
    except urllib.error.HTTPError as exc:
        code = int(exc.code)
        ok = (code == expected_status) if expected_status > 0 else (200 <= code < 400)
        return ok, code, f"HTTP {code}"
    except Exception as exc:
        return False, None, str(exc)


async def run_health_check(hc: dict[str, Any]) -> dict[str, Any]:
    hc_type = str(hc.get("type") or "none")
    target = str(hc.get("target") or "").strip()
    timeout_sec = float(hc.get("timeout_sec") or 3.0)
    expected_status = int(hc.get("expected_status") or 200)

    if hc_type == "none" or not target:
        return {"state": "none", "latency_ms": None, "message": "", "checked_at": time.time()}

    started = time.perf_counter()
    try:
        if hc_type == "tcp":
            host, port = _parse_host_port(target)
            reader, writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout=timeout_sec)
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass
            latency = round((time.perf_counter() - started) * 1000, 1)
            return {
                "state": "healthy",
                "latency_ms": latency,
                "message": f"TCP {host}:{port} 可达",
                "checked_at": time.time(),
            }

        if hc_type == "http":
            url = target if "://" in target else f"http://{target}"
            ok, _code, msg = await asyncio.to_thread(_sync_http_check, url, timeout_sec, expected_status)
            latency = round((time.perf_counter() - started) * 1000, 1)
            return {
                "state": "healthy" if ok else "unhealthy",
                "latency_ms": latency,
                "message": msg,
                "checked_at": time.time(),
            }
    except Exception as exc:
        latency = round((time.perf_counter() - started) * 1000, 1)
        return {
            "state": "unhealthy",
            "latency_ms": latency,
            "message": str(exc) or "探测失败",
            "checked_at": time.time(),
        }

    return {"state": "unknown", "latency_ms": None, "message": f"未知检查类型: {hc_type}", "checked_at": time.time()}
