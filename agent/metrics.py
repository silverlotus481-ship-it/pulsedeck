from __future__ import annotations

import os
import time
from collections import Counter
from typing import Any
from urllib.parse import urlparse

import psutil


def extract_port_from_health_check(hc: dict[str, Any] | None) -> int | None:
    if not hc:
        return None
    hc_type = str(hc.get("type") or "none")
    target = str(hc.get("target") or "").strip()
    if hc_type == "none" or not target:
        return None
    try:
        if hc_type == "tcp":
            if target.isdigit():
                return int(target)
            raw = target.split("://")[-1].split("/")[0]
            if ":" in raw:
                return int(raw.rsplit(":", 1)[1])
            return None
        if hc_type == "http":
            url = target if "://" in target else f"http://{target}"
            parsed = urlparse(url)
            if parsed.port:
                return int(parsed.port)
            return 443 if parsed.scheme == "https" else 80
    except Exception:
        return None
    return None


def _clean_ip(ip: str) -> str:
    if ip.startswith("::ffff:"):
        return ip[7:]
    return ip


class MetricsCollector:
    def __init__(self) -> None:
        # Warm up host CPU percentage counter
        psutil.cpu_percent(interval=None)
        self._proc_cache: dict[int, psutil.Process] = {}
        self._pid_listen_ports: dict[int, set[int]] = {}
        self._port_established_peers: dict[int, list[str]] = {}
        self._all_listen_ports: set[int] = set()
        self._conn_snapshot_ts: float = 0.0

    def refresh_connections(self) -> None:
        """Capture one OS-wide TCP socket snapshot per heartbeat cycle (negligible overhead)."""
        now = time.time()
        if now - self._conn_snapshot_ts < 1.5:
            return
        self._conn_snapshot_ts = now
        pid_listen: dict[int, set[int]] = {}
        port_peers: dict[int, list[str]] = {}
        all_listen: set[int] = set()
        try:
            for c in psutil.net_connections(kind="tcp"):
                if not c.laddr:
                    continue
                lport = int(c.laddr.port)
                if c.status == psutil.CONN_LISTEN:
                    all_listen.add(lport)
                    if c.pid:
                        pid_listen.setdefault(int(c.pid), set()).add(lport)
                elif c.status == psutil.CONN_ESTABLISHED and c.raddr:
                    port_peers.setdefault(lport, []).append(_clean_ip(str(c.raddr.ip)))
        except (psutil.Error, OSError):
            return
        self._pid_listen_ports = pid_listen
        self._port_established_peers = port_peers
        self._all_listen_ports = all_listen

    def collect_connections(
        self,
        *,
        root_pid: int | None = None,
        pids: list[int] | None = None,
        fallback_port: int | None = None,
    ) -> dict[str, Any]:
        """Return listening ports, active inbound ESTABLISHED count, and peer IP breakdown."""
        target_pids: set[int] = set()
        if pids:
            target_pids.update(int(p) for p in pids if p)
        if root_pid:
            target_pids.add(int(root_pid))
            root = self._get_proc(int(root_pid))
            if root:
                try:
                    for ch in root.children(recursive=True):
                        target_pids.add(int(ch.pid))
                except psutil.Error:
                    pass

        listen_ports: set[int] = set()
        for pid in target_pids:
            listen_ports.update(self._pid_listen_ports.get(pid, ()))

        # Fallback for non-root Linux system daemons (nginx/mariadb) or Windows Docker containers
        if not listen_ports and fallback_port and fallback_port in self._all_listen_ports:
            listen_ports.add(int(fallback_port))

        if not listen_ports:
            return {"listen_ports": [], "conn_count": 0, "conn_peers": []}

        peers: list[str] = []
        for port in listen_ports:
            peers.extend(self._port_established_peers.get(port, ()))

        counts = Counter(peers)
        peer_list = [{"ip": ip, "count": cnt} for ip, cnt in counts.most_common(20)]
        return {
            "listen_ports": sorted(listen_ports),
            "conn_count": len(peers),
            "conn_peers": peer_list,
        }

    def collect_host(self) -> dict[str, Any]:
        vm = psutil.virtual_memory()
        disk_root = os.path.abspath(os.sep)
        du = psutil.disk_usage(disk_root)
        uptime_sec = max(0.0, time.time() - psutil.boot_time())
        return {
            "cpu_percent": round(float(psutil.cpu_percent(interval=None)), 1),
            "mem_percent": round(float(vm.percent), 1),
            "mem_used_mb": round(vm.used / (1024 * 1024), 1),
            "mem_total_mb": round(vm.total / (1024 * 1024), 1),
            "disk_percent": round(float(du.percent), 1),
            "disk_used_gb": round(du.used / (1024 * 1024 * 1024), 1),
            "disk_total_gb": round(du.total / (1024 * 1024 * 1024), 1),
            "uptime_sec": round(uptime_sec, 0),
        }

    def _get_proc(self, pid: int) -> psutil.Process | None:
        proc = self._proc_cache.get(pid)
        if proc is not None:
            try:
                if proc.is_running():
                    return proc
            except psutil.Error:
                pass
            self._proc_cache.pop(pid, None)
        try:
            proc = psutil.Process(pid)
            proc.cpu_percent(interval=None)  # prime
            self._proc_cache[pid] = proc
            return proc
        except psutil.Error:
            return None

    def collect_process_tree(self, root_pid: int | None) -> tuple[float, float]:
        """Return (cpu_percent, memory_mb) aggregated over root_pid and all descendants."""
        if not root_pid:
            return 0.0, 0.0
        root = self._get_proc(root_pid)
        if not root:
            return 0.0, 0.0

        procs: list[psutil.Process] = [root]
        try:
            for child in root.children(recursive=True):
                cached = self._get_proc(child.pid)
                if cached:
                    procs.append(cached)
        except psutil.Error:
            pass

        total_cpu = 0.0
        total_mem = 0.0
        for p in procs:
            try:
                total_cpu += float(p.cpu_percent(interval=None))
                total_mem += float(p.memory_info().rss) / (1024 * 1024)
            except psutil.Error:
                self._proc_cache.pop(p.pid, None)

        # Clean dead cache entries occasionally
        if len(self._proc_cache) > 256:
            for pid in list(self._proc_cache.keys()):
                if not psutil.pid_exists(pid):
                    self._proc_cache.pop(pid, None)

        return round(total_cpu, 1), round(total_mem, 1)

    def collect_pids(self, pids: list[int]) -> tuple[float, float]:
        total_cpu = 0.0
        total_mem = 0.0
        for pid in pids:
            p = self._get_proc(pid)
            if not p:
                continue
            try:
                total_cpu += float(p.cpu_percent(interval=None))
                total_mem += float(p.memory_info().rss) / (1024 * 1024)
            except psutil.Error:
                self._proc_cache.pop(pid, None)
        return round(total_cpu, 1), round(total_mem, 1)
