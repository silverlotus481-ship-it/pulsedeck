from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any


class Database:
    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL;")
            cur.execute("PRAGMA synchronous=NORMAL;")
            cur.execute("PRAGMA busy_timeout=10000;")
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS nodes (
                    node_id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    os TEXT NOT NULL DEFAULT '',
                    arch TEXT NOT NULL DEFAULT '',
                    hostname TEXT NOT NULL DEFAULT '',
                    ip TEXT NOT NULL DEFAULT '',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    agent_version TEXT NOT NULL DEFAULT '',
                    services_config_json TEXT NOT NULL DEFAULT '[]',
                    last_services_state_json TEXT NOT NULL DEFAULT '[]',
                    last_host_metrics_json TEXT NOT NULL DEFAULT '{}',
                    last_seen REAL NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL DEFAULT 0
                );
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts REAL NOT NULL,
                    node_id TEXT NOT NULL,
                    node_name TEXT NOT NULL DEFAULT '',
                    service_id TEXT NOT NULL DEFAULT '',
                    service_name TEXT NOT NULL DEFAULT '',
                    event_type TEXT NOT NULL,
                    level TEXT NOT NULL DEFAULT 'info',
                    message TEXT NOT NULL,
                    detail_json TEXT NOT NULL DEFAULT '{}'
                );
                """
            )
            cur.execute("CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts DESC);")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_events_node ON events(node_id, ts DESC);")

            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS job_runs (
                    run_id TEXT PRIMARY KEY,
                    node_id TEXT NOT NULL,
                    node_name TEXT NOT NULL DEFAULT '',
                    service_id TEXT NOT NULL DEFAULT '',
                    app_name TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'job_script',
                    trigger TEXT NOT NULL DEFAULT 'manual',
                    status TEXT NOT NULL DEFAULT 'running',
                    started_at REAL NOT NULL,
                    finished_at REAL,
                    duration_ms INTEGER,
                    exit_code INTEGER,
                    summary TEXT NOT NULL DEFAULT '',
                    log_tail TEXT NOT NULL DEFAULT '',
                    detail_json TEXT NOT NULL DEFAULT '{}'
                );
                """
            )
            cur.execute("CREATE INDEX IF NOT EXISTS idx_runs_started ON job_runs(started_at DESC);")

            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS alert_channels (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    type TEXT NOT NULL DEFAULT 'webhook',
                    enabled INTEGER NOT NULL DEFAULT 0,
                    url TEXT NOT NULL DEFAULT '',
                    events_json TEXT NOT NULL DEFAULT '[]',
                    extra_json TEXT NOT NULL DEFAULT '{}',
                    updated_at REAL NOT NULL DEFAULT 0
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # ---------- Nodes ----------

    def upsert_node_meta(
        self,
        *,
        node_id: str,
        name: str,
        os_name: str,
        arch: str,
        hostname: str,
        ip: str,
        tags: list[str],
        agent_version: str,
        services_config: list[dict[str, Any]],
        last_seen: float,
    ) -> None:
        now = time.time()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO nodes (
                    node_id, name, os, arch, hostname, ip, tags_json, agent_version,
                    services_config_json, last_seen, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(node_id) DO UPDATE SET
                    name = excluded.name,
                    os = excluded.os,
                    arch = excluded.arch,
                    hostname = excluded.hostname,
                    ip = excluded.ip,
                    tags_json = excluded.tags_json,
                    agent_version = excluded.agent_version,
                    services_config_json = excluded.services_config_json,
                    last_seen = excluded.last_seen
                """,
                (
                    node_id,
                    name,
                    os_name,
                    arch,
                    hostname,
                    ip,
                    json.dumps(tags, ensure_ascii=False),
                    agent_version,
                    json.dumps(services_config, ensure_ascii=False),
                    last_seen,
                    now,
                ),
            )
            self._conn.commit()

    def update_node_snapshot(
        self,
        *,
        node_id: str,
        host_metrics: dict[str, Any],
        services_state: list[dict[str, Any]],
        services_config: list[dict[str, Any]] | None,
        last_seen: float,
    ) -> None:
        with self._lock:
            if services_config is not None:
                self._conn.execute(
                    """
                    UPDATE nodes
                    SET last_host_metrics_json = ?,
                        last_services_state_json = ?,
                        services_config_json = ?,
                        last_seen = ?
                    WHERE node_id = ?
                    """,
                    (
                        json.dumps(host_metrics, ensure_ascii=False),
                        json.dumps(services_state, ensure_ascii=False),
                        json.dumps(services_config, ensure_ascii=False),
                        last_seen,
                        node_id,
                    ),
                )
            else:
                self._conn.execute(
                    """
                    UPDATE nodes
                    SET last_host_metrics_json = ?,
                        last_services_state_json = ?,
                        last_seen = ?
                    WHERE node_id = ?
                    """,
                    (
                        json.dumps(host_metrics, ensure_ascii=False),
                        json.dumps(services_state, ensure_ascii=False),
                        last_seen,
                        node_id,
                    ),
                )
            self._conn.commit()

    def list_nodes(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM nodes ORDER BY created_at ASC, node_id ASC").fetchall()
        result: list[dict[str, Any]] = []
        for r in rows:
            result.append(
                {
                    "node_id": r["node_id"],
                    "name": r["name"],
                    "os": r["os"],
                    "arch": r["arch"],
                    "hostname": r["hostname"],
                    "ip": r["ip"],
                    "tags": json.loads(r["tags_json"] or "[]"),
                    "agent_version": r["agent_version"],
                    "services_config": json.loads(r["services_config_json"] or "[]"),
                    "last_services_state": json.loads(r["last_services_state_json"] or "[]"),
                    "last_host_metrics": json.loads(r["last_host_metrics_json"] or "{}"),
                    "last_seen": r["last_seen"],
                    "created_at": r["created_at"],
                }
            )
        return result

    def delete_node(self, node_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM nodes WHERE node_id = ?", (node_id,))
            self._conn.commit()
            return cur.rowcount > 0

    # ---------- Events ----------

    def insert_event(
        self,
        *,
        ts: float,
        node_id: str,
        node_name: str,
        service_id: str,
        service_name: str,
        event_type: str,
        level: str,
        message: str,
        detail: dict[str, Any],
    ) -> dict[str, Any]:
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO events (ts, node_id, node_name, service_id, service_name, event_type, level, message, detail_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ts,
                    node_id,
                    node_name,
                    service_id,
                    service_name,
                    event_type,
                    level,
                    message,
                    json.dumps(detail, ensure_ascii=False),
                ),
            )
            self._conn.commit()
            row_id = cur.lastrowid
        return {
            "id": row_id,
            "ts": ts,
            "node_id": node_id,
            "node_name": node_name,
            "service_id": service_id,
            "service_name": service_name,
            "event_type": event_type,
            "level": level,
            "message": message,
            "detail": detail,
        }

    def list_events(
        self,
        *,
        node_id: str | None = None,
        service_id: str | None = None,
        level: str | None = None,
        limit: int = 120,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if node_id:
            clauses.append("node_id = ?")
            params.append(node_id)
        if service_id:
            clauses.append("service_id = ?")
            params.append(service_id)
        if level:
            clauses.append("level = ?")
            params.append(level)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(limit, 500)))
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM events {where} ORDER BY ts DESC, id DESC LIMIT ?",
                params,
            ).fetchall()
        return [
            {
                "id": r["id"],
                "ts": r["ts"],
                "node_id": r["node_id"],
                "node_name": r["node_name"],
                "service_id": r["service_id"],
                "service_name": r["service_name"],
                "event_type": r["event_type"],
                "level": r["level"],
                "message": r["message"],
                "detail": json.loads(r["detail_json"] or "{}"),
            }
            for r in rows
        ]

    def prune_old_events(self, retention_days: int) -> None:
        cutoff = time.time() - retention_days * 86400
        with self._lock:
            self._conn.execute("DELETE FROM events WHERE ts < ?", (cutoff,))
            self._conn.commit()

    # ---------- Job & RPA Runs ----------

    def upsert_job_run(self, run: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            existing = self._conn.execute("SELECT * FROM job_runs WHERE run_id = ?", (run["run_id"],)).fetchone()
            started_at = run.get("started_at")
            if existing and not started_at:
                started_at = existing["started_at"]
            started_at = started_at or time.time()

            finished_at = run.get("finished_at")
            duration_ms = run.get("duration_ms")
            if finished_at and duration_ms is None:
                duration_ms = int(max(0.0, (finished_at - started_at) * 1000))

            record = {
                "run_id": run["run_id"],
                "node_id": run.get("node_id") or (existing["node_id"] if existing else ""),
                "node_name": run.get("node_name") or (existing["node_name"] if existing else ""),
                "service_id": run.get("service_id") or (existing["service_id"] if existing else ""),
                "app_name": run.get("app_name") or (existing["app_name"] if existing else ""),
                "kind": run.get("kind") or (existing["kind"] if existing else "job_script"),
                "trigger": run.get("trigger") or (existing["trigger"] if existing else "manual"),
                "status": run.get("status") or (existing["status"] if existing else "running"),
                "started_at": started_at,
                "finished_at": finished_at,
                "duration_ms": duration_ms,
                "exit_code": run.get("exit_code") if "exit_code" in run else (existing["exit_code"] if existing else None),
                "summary": run.get("summary", existing["summary"] if existing else ""),
                "log_tail": run.get("log_tail", existing["log_tail"] if existing else ""),
                "detail": run.get("detail") if run.get("detail") is not None else (json.loads(existing["detail_json"]) if existing else {}),
            }
            self._conn.execute(
                """
                INSERT INTO job_runs (
                    run_id, node_id, node_name, service_id, app_name, kind, trigger,
                    status, started_at, finished_at, duration_ms, exit_code, summary, log_tail, detail_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(run_id) DO UPDATE SET
                    node_name = excluded.node_name,
                    status = excluded.status,
                    finished_at = excluded.finished_at,
                    duration_ms = excluded.duration_ms,
                    exit_code = excluded.exit_code,
                    summary = excluded.summary,
                    log_tail = CASE WHEN excluded.log_tail != '' THEN excluded.log_tail ELSE job_runs.log_tail END,
                    detail_json = excluded.detail_json
                """,
                (
                    record["run_id"],
                    record["node_id"],
                    record["node_name"],
                    record["service_id"],
                    record["app_name"],
                    record["kind"],
                    record["trigger"],
                    record["status"],
                    record["started_at"],
                    record["finished_at"],
                    record["duration_ms"],
                    record["exit_code"],
                    record["summary"],
                    record["log_tail"],
                    json.dumps(record["detail"], ensure_ascii=False),
                ),
            )
            self._conn.commit()
        return record

    def list_job_runs(
        self,
        *,
        node_id: str | None = None,
        service_id: str | None = None,
        kind: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if node_id:
            clauses.append("node_id = ?")
            params.append(node_id)
        if service_id:
            clauses.append("service_id = ?")
            params.append(service_id)
        if kind:
            clauses.append("kind = ?")
            params.append(kind)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(limit, 300)))
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM job_runs {where} ORDER BY started_at DESC LIMIT ?",
                params,
            ).fetchall()
        return [
            {
                "run_id": r["run_id"],
                "node_id": r["node_id"],
                "node_name": r["node_name"],
                "service_id": r["service_id"],
                "app_name": r["app_name"],
                "kind": r["kind"],
                "trigger": r["trigger"],
                "status": r["status"],
                "started_at": r["started_at"],
                "finished_at": r["finished_at"],
                "duration_ms": r["duration_ms"],
                "exit_code": r["exit_code"],
                "summary": r["summary"],
                "log_tail": r["log_tail"],
                "detail": json.loads(r["detail_json"] or "{}"),
            }
            for r in rows
        ]

    # ---------- Alert Channels (Reserved Interface) ----------

    def list_alert_channels(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM alert_channels ORDER BY id ASC").fetchall()
        return [
            {
                "id": r["id"],
                "name": r["name"],
                "type": r["type"],
                "enabled": bool(r["enabled"]),
                "url": r["url"],
                "events": json.loads(r["events_json"] or "[]"),
                "extra": json.loads(r["extra_json"] or "{}"),
                "updated_at": r["updated_at"],
            }
            for r in rows
        ]

    def upsert_alert_channel(self, channel: dict[str, Any]) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO alert_channels (id, name, type, enabled, url, events_json, extra_json, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    type = excluded.type,
                    enabled = excluded.enabled,
                    url = excluded.url,
                    events_json = excluded.events_json,
                    extra_json = excluded.extra_json,
                    updated_at = excluded.updated_at
                """,
                (
                    channel["id"],
                    channel["name"],
                    channel.get("type", "webhook"),
                    1 if channel.get("enabled") else 0,
                    channel.get("url", ""),
                    json.dumps(channel.get("events", []), ensure_ascii=False),
                    json.dumps(channel.get("extra", {}), ensure_ascii=False),
                    now,
                ),
            )
            self._conn.commit()
        return {**channel, "updated_at": now}
