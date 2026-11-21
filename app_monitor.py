import ipaddress
import os
from time import perf_counter
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, urlopen

BLOCKED_NETWORKS = (
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),  # Cloud metadata / link-local
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("224.0.0.0/4"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("fc00::/7"),
)


def target_address(url: str) -> str:
    cleaned = url.strip()
    if len(cleaned) > 256:
        raise ValueError("URL must be 256 characters or fewer")
    parsed = urlsplit(cleaned)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Use an http:// or https:// application URL")
    if not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise ValueError("Use a clean http:// or https:// URL without credentials")
    host = parsed.hostname.lower()
    if host in ("metadata.google.internal", "metadata"):
        raise ValueError("Cloud metadata hosts are not permitted")
    try:
        ip = ipaddress.ip_address(host)
        if any(ip in net for net in BLOCKED_NETWORKS):
            raise ValueError("That IP range is not permitted")
    except ValueError as exc:
        if "not permitted" in str(exc):
            raise
    if parsed.port is not None and not (1 <= parsed.port <= 65535):
        raise ValueError("Invalid port number")
    return cleaned


def is_lan_windows_probe(url: str) -> bool:
    parsed = urlsplit(url)
    if parsed.scheme != "http" or parsed.port != 8787 or parsed.path != "/health":
        return False
    cidr = os.environ.get("MONITOR_LAN_CIDR", "").strip()
    if not cidr:
        return False
    try:
        ip = ipaddress.IPv4Address(parsed.hostname or "")
        net = ipaddress.IPv4Network(cidr, strict=False)
        return ip in net
    except ValueError:
        return False


def probe(url: str) -> dict[str, float | int]:
    cleaned = target_address(url)
    parsed = urlsplit(cleaned)
    probe_url = cleaned
    headers = {"User-Agent": "Gitmas-Universal-Probe/1.0", "X-Gitmas-Health-Check": "1"}
    if parsed.hostname in ("localhost", "127.0.0.1") and os.path.exists("/.dockerenv"):
        netloc = f"host.docker.internal:{parsed.port}" if parsed.port else "host.docker.internal"
        probe_url = urlunsplit((parsed.scheme, netloc, parsed.path or "/", parsed.query, ""))
        headers["Host"] = parsed.netloc
    request = Request(probe_url, headers=headers, method="GET")
    start = perf_counter()
    try:
        with urlopen(request, timeout=3.0) as response:
            elapsed = (perf_counter() - start) * 1000
            return {
                "app_up": int(200 <= response.status < 400),
                "app_http_ms": round(elapsed, 2),
            }
    except HTTPError as error:
        elapsed = (perf_counter() - start) * 1000
        return {
            "app_up": int(200 <= error.code < 400),
            "app_http_ms": round(elapsed, 2),
        }
    except (URLError, OSError, TimeoutError):
        return {"app_up": 0}
