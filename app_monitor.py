import ipaddress
import os
from http.client import HTTPConnection, HTTPException
from time import perf_counter
from urllib.parse import urlsplit

PRIVATE_NETWORKS = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def target_address(url):
    parsed = urlsplit(url)
    if (parsed.scheme != "http" or parsed.username or parsed.password or parsed.query
            or parsed.fragment or parsed.port != 8787 or parsed.path != "/health"):
        raise ValueError("Use http://<Windows IPv4 address>:8787/health")
    address = ipaddress.IPv4Address(parsed.hostname or "")
    if url != f"http://{address}:8787/health":
        raise ValueError("Use a plain IPv4 health URL")
    network = ipaddress.IPv4Network(os.environ.get("MONITOR_LAN_CIDR", ""))
    if (not any(network.subnet_of(private) for private in PRIVATE_NETWORKS)
            or address not in network or address in (network.network_address, network.broadcast_address)):
        raise ValueError("Use a Windows laptop address on the configured private network")
    return str(address)


def probe(url):
    address = target_address(url)
    connection = HTTPConnection(address, 8787, timeout=0.8)
    start = perf_counter()
    try:
        connection.request("GET", "/health", headers={"X-Gitmas-Health-Check": "1"})
        with connection.getresponse() as response:
            elapsed = (perf_counter() - start) * 1000
            return {"app_up": int(200 <= response.status < 300), "app_http_ms": elapsed}
    except (OSError, HTTPException):
        return {"app_up": 0}
    finally:
        connection.close()
