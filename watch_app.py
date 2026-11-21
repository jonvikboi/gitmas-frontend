"""Zero-dependency universal log-file tailer for Gitmas Tier 1 Collector.

Usage:
    python watch_app.py --log path/to/app.log --source my-payments-api
"""

import argparse
import os
import time
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def forward_line(collector_url: str, source: str, line: str) -> None:
    query = urlencode({"source": source})
    endpoint = f"{collector_url.rstrip('/')}/api/universal-ingest?{query}"
    req = Request(
        endpoint,
        data=line.encode("utf-8", errors="replace"),
        headers={"Content-Type": "text/plain; charset=utf-8"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=4) as resp:
            print(f"[sent {resp.status}] {source}: {line[:80]}", flush=True)
    except (URLError, OSError) as exc:
        print(f"[retry-later] collector unreachable: {exc}", flush=True)


def tail_file(path: Path, collector_url: str, source: str, from_start: bool) -> None:
    print(f"Gitmas universal tailer watching {path} -> {collector_url} (source={source})", flush=True)
    while not path.exists():
        time.sleep(0.5)
    with path.open("r", encoding="utf-8", errors="replace") as handle:
        if not from_start:
            handle.seek(0, os.SEEK_END)
        while True:
            line = handle.readline()
            if line:
                stripped = line.strip()
                if stripped:
                    forward_line(collector_url, source, stripped)
            else:
                try:
                    if path.stat().st_size < handle.tell():
                        handle.seek(0)
                except OSError:
                    pass
                time.sleep(0.4)


def main() -> None:
    parser = argparse.ArgumentParser(description="Tail any application log file into Gitmas Tier 1.")
    parser.add_argument("--log", required=True, help="Path to any application log file")
    parser.add_argument("--source", default="external:app", help="Logical app/service name (hashed locally)")
    parser.add_argument("--collector", default="http://127.0.0.1:8091", help="Local Tier 1 collector URL")
    parser.add_argument("--from-start", action="store_true", help="Read existing lines from start of file")
    args = parser.parse_args()
    tail_file(Path(args.log), args.collector, args.source, args.from_start)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
