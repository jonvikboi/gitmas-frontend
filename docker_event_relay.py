"""Forward lifecycle changes for one Gitmas demo container from the Docker host."""

import json
import subprocess
from pathlib import Path
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

TARGET = "gitmas-event-demo"
LABEL = "io.gitmas.demo=docker-events"
DESTINATION = "http://127.0.0.1:8091/api/docker-event"


def target():
    result = subprocess.run(
        ["docker", "container", "inspect", TARGET], capture_output=True, text=True,
    )
    if result.returncode != 0:
        subprocess.run([
            "docker", "create", "--name", TARGET, "--label", LABEL, "--network", "none",
            "node:24-alpine", "node", "-e",
            "require('node:http').createServer((req,res)=>res.end('OK')).listen(8080)",
        ], check=True, stdout=subprocess.DEVNULL)
        result = subprocess.run(
            ["docker", "container", "inspect", TARGET], capture_output=True, text=True, check=True,
        )
    detail = json.loads(result.stdout)[0]
    if detail["Config"]["Labels"].get("io.gitmas.demo") != "docker-events":
        raise SystemExit("The container name is already used by another workload.")
    return detail["Id"]


def send(body, token):
    request = Request(DESTINATION, data=json.dumps(body).encode(), headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json",
    })
    while True:
        try:
            with urlopen(request, timeout=3) as response:
                return json.load(response)["payload_id"]
        except HTTPError as error:
            if error.code < 500:
                raise SystemExit(f"Collector rejected a Docker event (HTTP {error.code}).") from None
        except (URLError, TimeoutError):
            pass
        sleep(1)


def main():
    values = dict(line.split("=", 1) for line in Path(__file__).with_name(".env").read_text(
        encoding="utf-8-sig"
    ).splitlines() if "=" in line and not line.startswith("#"))
    token = values["COLLECTOR_TOKEN"].strip().strip('"').strip("'")
    container_id = target()
    since = "10m"
    print(f"Watching {TARGET}. Start and stop it in a second terminal.", flush=True)
    while True:
        with subprocess.Popen([
            "docker", "events", "--since", since, "--filter", "type=container",
            "--filter", f"container={container_id}", "--filter", "event=start",
            "--filter", "event=die", "--format", "{{json .}}",
        ], stdout=subprocess.PIPE, text=True) as process:
            try:
                for line in process.stdout:
                    event = json.loads(line)
                    action = event["Action"]
                    if event["Actor"]["ID"] != container_id or action not in ("start", "die"):
                        continue
                    stamp = event["timeNano"]
                    seconds, nanos = divmod(stamp, 1_000_000_000)
                    checkpoint = f"{seconds}.{nanos:09d}"
                    if checkpoint == since:
                        continue
                    reference = send({"container_id": container_id, "action": action, "time_nano": stamp}, token)
                    since = checkpoint
                    print(f"{action} queued as {reference}", flush=True)
            finally:
                if process.poll() is None:
                    process.terminate()
        sleep(1)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
