from __future__ import annotations

import logging
import re
import time
from collections import deque
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Callable


def decode_console_bytes(data: bytes) -> str:
    """Decode console bytes cleanly across UTF-8 and Chinese Windows GBK/GB18030."""
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        try:
            return data.decode("gb18030")
        except UnicodeDecodeError:
            return data.decode("utf-8", errors="replace")


def _safe_filename(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9._-]+", "_", name).strip("_") or "service"


class ServiceLogBuffer:
    def __init__(
        self,
        service_id: str,
        log_dir: Path,
        max_lines: int = 2000,
        on_line: Callable[[str, dict[str, Any]], None] | None = None,
    ) -> None:
        self.service_id = service_id
        self.lines: deque[dict[str, Any]] = deque(maxlen=max_lines)
        self.on_line = on_line

        log_dir.mkdir(parents=True, exist_ok=True)
        self.log_path = log_dir / f"{_safe_filename(service_id)}.log"
        self._handler = RotatingFileHandler(
            str(self.log_path),
            maxBytes=5 * 1024 * 1024,
            backupCount=3,
            encoding="utf-8",
        )
        self._handler.setFormatter(logging.Formatter("%(message)s"))
        self._file_logger = logging.getLogger(f"pulsedeck.svc.{service_id}.{id(self)}")
        self._file_logger.setLevel(logging.INFO)
        self._file_logger.propagate = False
        self._file_logger.addHandler(self._handler)

    def append(self, text: str, stream: str = "stdout", ts: float | None = None) -> dict[str, Any]:
        cleaned = text.rstrip("\r\n")
        entry = {
            "ts": ts or time.time(),
            "stream": stream,
            "text": cleaned,
        }
        self.lines.append(entry)
        try:
            stamp = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(entry["ts"]))
            self._file_logger.info("[%s] [%s] %s", stamp, stream, cleaned)
        except Exception:
            pass
        if self.on_line:
            self.on_line(self.service_id, entry)
        return entry

    def tail(self, n: int = 300) -> list[dict[str, Any]]:
        if n <= 0:
            return []
        return list(self.lines)[-n:]

    def tail_text(self, n: int = 60) -> str:
        return "\n".join(line["text"] for line in self.tail(n))

    def close(self) -> None:
        try:
            self._file_logger.removeHandler(self._handler)
            self._handler.close()
        except Exception:
            pass
