from __future__ import annotations

import asyncio
import glob
import logging
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Awaitable, Callable

import psutil

from agent.log_buffer import ServiceLogBuffer, decode_console_bytes
from agent.metrics import MetricsCollector, extract_port_from_health_check

logger = logging.getLogger("pulsedeck.external")
IS_WINDOWS = sys.platform == "win32"


async def _run_shell(cmd: str, timeout: float = 20.0) -> tuple[int, str, str]:
    kwargs: dict[str, Any] = {
        "stdout": asyncio.subprocess.PIPE,
        "stderr": asyncio.subprocess.PIPE,
    }
    if IS_WINDOWS:
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = await asyncio.create_subprocess_shell(cmd, **kwargs)
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        return -1, "", "命令执行超时"
    return proc.returncode or 0, decode_console_bytes(out), decode_console_bytes(err)


async def _run_exec(args: list[str], timeout: float = 15.0) -> tuple[int, str, str]:
    kwargs: dict[str, Any] = {
        "stdout": asyncio.subprocess.PIPE,
        "stderr": asyncio.subprocess.PIPE,
    }
    if IS_WINDOWS:
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = await asyncio.create_subprocess_exec(*args, **kwargs)
    except FileNotFoundError as exc:
        return 127, "", str(exc)
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        return -1, "", "命令执行超时"
    return proc.returncode or 0, decode_console_bytes(out), decode_console_bytes(err)


def _parse_iso_timestamp(raw: str) -> float | None:
    s = (raw or "").strip()
    if not s or s.startswith("0001-01-01"):
        return None
    try:
        # Trim sub-microsecond nanoseconds (e.g. .123456789Z -> .123456+00:00)
        s = re.sub(r"(\.\d{6})\d+", r"\1", s)
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        return datetime.fromisoformat(s).timestamp()
    except Exception:
        return None


def _parse_docker_mem_mb(raw: str) -> float:
    """Parse docker stats memory token like '128.4MiB / 16GiB' -> 128.4."""
    first = (raw or "").split("/")[0].strip()
    m = re.match(r"([0-9.]+)\s*([KMGT]?i?B)", first, re.IGNORECASE)
    if not m:
        return 0.0
    val = float(m.group(1))
    unit = m.group(2).lower()
    if unit.startswith("k"):
        return round(val / 1024, 1)
    if unit.startswith("m"):
        return round(val, 1)
    if unit.startswith("g"):
        return round(val * 1024, 1)
    if unit.startswith("t"):
        return round(val * 1024 * 1024, 1)
    return round(val / (1024 * 1024), 1)


class DockerLogTailer:
    """Streams live stdout/stderr from `docker logs -f --tail 120 <container>`."""

    def __init__(self, container: str, log_buffer: ServiceLogBuffer) -> None:
        self.container = container.strip()
        self.log_buffer = log_buffer
        self._task: asyncio.Task[None] | None = None
        self._proc: asyncio.subprocess.Process | None = None
        self._stopped = False

    def start(self) -> None:
        if self.container and (not self._task or self._task.done()):
            self._stopped = False
            self._task = asyncio.create_task(self._loop())

    def stop(self) -> None:
        self._stopped = True
        if self._proc and self._proc.returncode is None:
            try:
                self._proc.terminate()
            except Exception:
                pass
        if self._task and not self._task.done():
            self._task.cancel()

    async def _pump(self, reader: asyncio.StreamReader | None, stream: str) -> None:
        if not reader:
            return
        while True:
            raw = await reader.readline()
            if not raw:
                break
            self.log_buffer.append(decode_console_bytes(raw), stream=stream)

    async def _loop(self) -> None:
        first_attach = True
        while not self._stopped:
            try:
                kwargs: dict[str, Any] = {
                    "stdout": asyncio.subprocess.PIPE,
                    "stderr": asyncio.subprocess.PIPE,
                }
                if IS_WINDOWS:
                    kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
                tail_n = "120" if first_attach else "10"
                first_attach = False
                self._proc = await asyncio.create_subprocess_exec(
                    "docker", "logs", "-f", "--tail", tail_n, self.container, **kwargs
                )
                await asyncio.gather(
                    self._pump(self._proc.stdout, "stdout"),
                    self._pump(self._proc.stderr, "stderr"),
                    return_exceptions=True,
                )
                await self._proc.wait()
            except asyncio.CancelledError:
                if self._proc and self._proc.returncode is None:
                    try:
                        self._proc.kill()
                    except Exception:
                        pass
                raise
            except Exception as exc:
                logger.debug("DockerLogTailer(%s) error: %s", self.container, exc)
            if not self._stopped:
                await asyncio.sleep(5.0)


class LogFileTailer:
    """Tails one or more local log files (supports glob patterns and rotation)."""

    def __init__(self, patterns: list[str], log_buffer: ServiceLogBuffer) -> None:
        self.patterns = patterns
        self.log_buffer = log_buffer
        self._offsets: dict[str, int] = {}
        self._task: asyncio.Task[None] | None = None

    def start(self) -> None:
        if self.patterns and (not self._task or self._task.done()):
            self._task = asyncio.create_task(self._loop())

    def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()

    def _resolve_files(self) -> list[Path]:
        found: list[Path] = []
        seen: set[str] = set()
        for pattern in self.patterns:
            expanded = os.path.expandvars(os.path.expanduser(pattern))
            matches = glob.glob(expanded)
            if not matches and os.path.isfile(expanded):
                matches = [expanded]
            # If glob matches multiple rolling files, take newest 3
            matches.sort(key=lambda p: os.path.getmtime(p) if os.path.exists(p) else 0, reverse=True)
            for m in matches[:3]:
                if m not in seen and os.path.isfile(m):
                    seen.add(m)
                    found.append(Path(m))
        return found

    async def _loop(self) -> None:
        while True:
            try:
                await asyncio.to_thread(self._poll_once)
            except Exception as exc:
                logger.debug("LogFileTailer error: %s", exc)
            await asyncio.sleep(1.0)

    def _poll_once(self) -> None:
        files = self._resolve_files()
        multi = len(files) > 1
        for path in files:
            key = str(path)
            try:
                size = path.stat().st_size
            except OSError:
                continue

            if key not in self._offsets:
                # Initial read: read tail up to 8KB for immediate context
                start_pos = max(0, size - 8192)
                self._offsets[key] = start_pos
            elif size < self._offsets[key]:
                # File rotated / truncated
                self._offsets[key] = 0

            if size == self._offsets[key]:
                continue

            try:
                with path.open("rb") as f:
                    f.seek(self._offsets[key])
                    chunk = f.read(65536)
                    self._offsets[key] = f.tell()
            except OSError:
                continue

            if not chunk:
                continue
            text = decode_console_bytes(chunk)
            prefix = f"[{path.name}] " if multi else ""
            for line in text.splitlines():
                if line.strip():
                    self.log_buffer.append(f"{prefix}{line}", stream="stdout")


class ExternalServiceMonitor:
    """Monitors & controls external workloads: Ubuntu Frappe (supervisor/systemd/docker) and Yingdao RPA."""

    def __init__(
        self,
        config: dict[str, Any],
        log_buffer: ServiceLogBuffer,
        metrics: MetricsCollector,
        emit_event: Callable[..., Awaitable[None]],
    ) -> None:
        self.config = config
        self.log_buffer = log_buffer
        self.metrics = metrics
        self.emit_event = emit_event

        self.status: str = "unknown"
        self.pid: int | None = None
        self.pids: list[int] = []
        self.started_at: float | None = None
        self.cpu_percent: float = 0.0
        self.memory_mb: float = 0.0
        self.last_error: str = ""
        self.health: dict[str, Any] = {"state": "none", "latency_ms": None, "message": "", "checked_at": None}

        self._tailer = LogFileTailer(self._ext.get("log_files") or [], log_buffer)
        self._docker_tailer: DockerLogTailer | None = None
        self._docker_stats_last: float = 0.0
        if self._ext.get("driver") == "docker" and self._ext.get("target"):
            self._docker_tailer = DockerLogTailer(str(self._ext.get("target")), log_buffer)

    def start(self) -> None:
        self._tailer.start()
        if self._docker_tailer:
            self._docker_tailer.start()

    @property
    def service_id(self) -> str:
        return self.config["id"]

    @property
    def service_name(self) -> str:
        return self.config["name"]

    @property
    def _ext(self) -> dict[str, Any]:
        return self.config.get("external") or {}

    def update_config(self, new_config: dict[str, Any]) -> None:
        self.config = new_config
        self._tailer.stop()
        self._tailer = LogFileTailer(self._ext.get("log_files") or [], self.log_buffer)
        self._tailer.start()
        if self._docker_tailer:
            self._docker_tailer.stop()
            self._docker_tailer = None
        if self._ext.get("driver") == "docker" and self._ext.get("target"):
            self._docker_tailer = DockerLogTailer(str(self._ext.get("target")), self.log_buffer)
            self._docker_tailer.start()

    async def shutdown(self) -> None:
        self._tailer.stop()
        if self._docker_tailer:
            self._docker_tailer.stop()

    async def poll(self) -> None:
        prev_status = self.status
        driver = self._ext.get("driver", "process_match")
        target = (self._ext.get("target") or "").strip()

        try:
            if driver == "process_match":
                await asyncio.to_thread(self._poll_process_match, target)
            elif driver == "supervisor":
                await self._poll_supervisor(target)
            elif driver == "systemd":
                await self._poll_systemd(target)
            elif driver == "docker":
                await self._poll_docker(target)
            elif driver == "command":
                # Status derived from health check or process_match if target provided
                if target:
                    await asyncio.to_thread(self._poll_process_match, target)
                elif self.health.get("state") == "healthy":
                    self.status = "running"
                elif self.health.get("state") == "unhealthy":
                    self.status = "unhealthy"
                else:
                    self.status = "unknown"
        except Exception as exc:
            self.last_error = str(exc)

        if prev_status not in ("unknown", self.status):
            lvl = "success" if self.status == "running" else ("warning" if self.status == "stopped" else "error")
            await self.emit_event(
                service_id=self.service_id,
                service_name=self.service_name,
                event_type=f"external.{self.status}",
                level=lvl,
                message=f"外部服务 {self.service_name} 状态变更为 {self.status}",
                detail={"driver": driver, "target": target, "prev": prev_status},
            )

    def _poll_process_match(self, target: str) -> None:
        if not target:
            self.status = "unknown"
            return
        needle = target.lower()
        matched_pids: list[int] = []
        earliest: float | None = None
        for p in psutil.process_iter(["pid", "name", "cmdline", "create_time"]):
            try:
                name = (p.info.get("name") or "").lower()
                cmdline = " ".join(p.info.get("cmdline") or []).lower()
                if needle in name or needle in cmdline:
                    matched_pids.append(int(p.info["pid"]))
                    ct = p.info.get("create_time")
                    if ct and (earliest is None or ct < earliest):
                        earliest = float(ct)
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue

        self.pids = matched_pids
        if matched_pids:
            self.status = "running"
            self.pid = matched_pids[0]
            self.started_at = earliest
            self.cpu_percent, self.memory_mb = self.metrics.collect_pids(matched_pids)
            self.last_error = ""
        else:
            self.status = "stopped"
            self.pid = None
            self.started_at = None
            self.cpu_percent = 0.0
            self.memory_mb = 0.0

    async def _poll_supervisor(self, target: str) -> None:
        prog = target or "all"
        rc, out, err = await _run_shell(f"supervisorctl status {prog}", timeout=10.0)
        lines = [ln.strip() for ln in out.splitlines() if ln.strip()]
        if not lines:
            self.status = "unknown"
            self.last_error = err.strip() or f"supervisorctl 返回空 (rc={rc})"
            return

        running = 0
        failed = 0
        pids: list[int] = []
        for ln in lines:
            parts = ln.split()
            if len(parts) < 2:
                continue
            st = parts[1].upper()
            if st == "RUNNING":
                running += 1
                m = re.search(r"pid\s+(\d+)", ln)
                if m:
                    pids.append(int(m.group(1)))
            elif st in ("FATAL", "BACKOFF", "EXITED"):
                failed += 1

        self.pids = pids
        self.pid = pids[0] if pids else None
        if pids:
            self.cpu_percent, self.memory_mb = self.metrics.collect_pids(pids)
        else:
            self.cpu_percent, self.memory_mb = 0.0, 0.0

        if failed > 0:
            self.status = "crashed"
            self.last_error = "; ".join(lines[:3])
        elif running > 0 and running == len(lines):
            self.status = "running"
            self.last_error = ""
        elif running > 0:
            self.status = "unhealthy"
            self.last_error = f"{running}/{len(lines)} 子进程运行中"
        else:
            self.status = "stopped"
            self.last_error = ""

    async def _poll_systemd(self, target: str) -> None:
        if not target:
            self.status = "unknown"
            return
        _rc, out, err = await _run_shell(f"systemctl show {target} --property=ActiveState,SubState,MainPID", timeout=8.0)
        kv: dict[str, str] = {}
        for ln in out.splitlines():
            if "=" in ln:
                k, v = ln.split("=", 1)
                kv[k.strip()] = v.strip()
        active = kv.get("ActiveState", "")
        pid = int(kv.get("MainPID", "0") or 0)
        if active == "active":
            self.status = "running"
            self.pid = pid or None
            if self.pid:
                self.cpu_percent, self.memory_mb = self.metrics.collect_process_tree(self.pid)
                try:
                    self.started_at = float(psutil.Process(self.pid).create_time())
                except psutil.Error:
                    pass
            else:
                self.cpu_percent, self.memory_mb = (0.0, 0.0)
            self.last_error = ""
        elif active == "failed":
            self.status = "crashed"
            self.pid = None
            self.last_error = f"systemd state={active}/{kv.get('SubState', '')}"
        elif active in ("inactive", "deactivating"):
            self.status = "stopped"
            self.pid = None
            self.cpu_percent, self.memory_mb = 0.0, 0.0
        else:
            self.status = "unknown"
            self.last_error = err.strip()

    async def _poll_docker(self, target: str) -> None:
        if not target:
            self.status = "unknown"
            return
        rc, out, err = await _run_exec(
            ["docker", "inspect", "--format", "{{.State.Status}} {{.State.Pid}} {{.State.StartedAt}}", target],
            timeout=8.0,
        )
        if rc != 0:
            self.status = "unknown"
            self.last_error = err.strip() or f"docker inspect 失败 (rc={rc})"
            return
        parts = out.strip().split()
        st = parts[0] if parts else ""
        pid = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0
        started_ts = _parse_iso_timestamp(parts[2]) if len(parts) > 2 else None

        if st == "running":
            self.status = "running"
            self.pid = pid or None
            self.started_at = started_ts
            self.last_error = ""
            if not IS_WINDOWS and self.pid:
                self.cpu_percent, self.memory_mb = self.metrics.collect_process_tree(self.pid)
            else:
                # On Windows Docker Desktop (WSL2), fetch real container CPU/RAM via docker stats every 15s
                now = time.time()
                if now - self._docker_stats_last >= 15.0:
                    self._docker_stats_last = now
                    s_rc, s_out, _ = await _run_exec(
                        ["docker", "stats", "--no-stream", "--format", "{{.CPUPerc}}|{{.MemUsage}}", target],
                        timeout=6.0,
                    )
                    if s_rc == 0 and "|" in s_out:
                        c_raw, m_raw = s_out.strip().split("|", 1)
                        try:
                            self.cpu_percent = round(float(c_raw.strip().rstrip("%")), 1)
                        except ValueError:
                            pass
                        self.memory_mb = _parse_docker_mem_mb(m_raw)
        elif st in ("exited", "dead", "created"):
            self.status = "stopped"
            self.pid = None
            self.started_at = None
            self.cpu_percent, self.memory_mb = 0.0, 0.0
            self.last_error = ""
        else:
            self.status = "unhealthy"
            self.last_error = f"docker state={st}"

    async def execute_action(self, action: str) -> tuple[bool, str]:
        driver = self._ext.get("driver", "process_match")
        target = (self._ext.get("target") or "").strip()

        # Custom command overrides take top priority
        custom_map = {
            "start": (self._ext.get("start_cmd") or "").strip(),
            "run_once": (self._ext.get("start_cmd") or "").strip(),
            "stop": (self._ext.get("stop_cmd") or "").strip(),
            "restart": (self._ext.get("restart_cmd") or "").strip(),
        }
        cmd = custom_map.get(action, "")

        if not cmd:
            if driver == "supervisor" and target:
                op = "start" if action == "run_once" else action
                cmd = f"supervisorctl {op} {target}"
            elif driver == "systemd" and target:
                op = "start" if action == "run_once" else action
                cmd = f"systemctl {op} {target}"
            elif driver == "docker" and target:
                op = "start" if action == "run_once" else action
                cmd = f"docker {op} {target}"
            else:
                return False, f"外部服务 ({driver}) 未配置 {action} 命令"

        self.log_buffer.append(f"[PulseDeck] 执行外部操作 ({action}): {cmd}", stream="system")
        rc, out, err = await _run_shell(cmd, timeout=30.0)
        if out.strip():
            for ln in out.strip().splitlines()[:20]:
                self.log_buffer.append(ln, stream="stdout")
        if err.strip():
            for ln in err.strip().splitlines()[:20]:
                self.log_buffer.append(ln, stream="stderr")

        await self.poll()
        ok = rc == 0
        await self.emit_event(
            service_id=self.service_id,
            service_name=self.service_name,
            event_type=f"external.action_{action}",
            level="info" if ok else "error",
            message=f"外部服务 {self.service_name} 执行 {action} {'成功' if ok else '失败'}",
            detail={"cmd": cmd, "rc": rc},
        )
        return ok, ("操作成功" if ok else (err.strip() or out.strip() or f"退出码 {rc}"))

    def snapshot(self) -> dict[str, Any]:
        uptime = max(0.0, time.time() - self.started_at) if (self.status == "running" and self.started_at) else 0.0
        effective_status = self.status
        if self.status == "running" and self.health.get("state") == "unhealthy":
            effective_status = "unhealthy"
        elif self.status == "unknown" and self.health.get("state") == "healthy":
            effective_status = "running"

        conn_info = (
            self.metrics.collect_connections(
                root_pid=self.pid,
                pids=self.pids,
                fallback_port=extract_port_from_health_check(self.config.get("health_check")),
            )
            if effective_status in ("running", "unhealthy")
            else {"listen_ports": [], "conn_count": 0, "conn_peers": []}
        )

        return {
            "id": self.service_id,
            "name": self.service_name,
            "kind": "external",
            "group": self.config.get("group", "默认分组"),
            "description": self.config.get("description", ""),
            "status": effective_status,
            "pid": self.pid,
            "uptime_sec": round(uptime, 0),
            "cpu_percent": self.cpu_percent,
            "memory_mb": self.memory_mb,
            "restart_count": 0,
            "last_exit_code": None,
            "started_at": self.started_at,
            "last_error": self.last_error,
            "listen_ports": conn_info["listen_ports"],
            "conn_count": conn_info["conn_count"],
            "conn_peers": conn_info["conn_peers"],
            "health": self.health,
            "config": self.config,
        }
