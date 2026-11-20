from statistics import median

METRICS = {
    "rtt_ms": (None, 20),
    "tcp_connect_ms": (None, 20),
    "cpu_pct": (100, 10),
    "memory_pct": (100, 10),
    "disk_pct": (100, 10),
    "bandwidth_bps": (None, 100_000),
    "packet_loss_pct": (100, 2),
    "service_up": (1, None),
    "reachable": (1, None),
    "auth_failures_30s": (1_000_000, None),
}

ACTIONS = {
    "tcp_connect_ms": "Check the connection path to the ingest proxy and compare with another probe.",
    "rtt_ms": "Compare gateway latency with a second probe and check interface errors.",
    "packet_loss_pct": "Check interface errors and compare loss from a second probe.",
    "cpu_pct": "Inspect the processes using the most CPU.",
    "memory_pct": "Check process memory growth and available capacity.",
    "disk_pct": "Inspect disk usage and recent growth.",
    "bandwidth_bps": "Check interface utilization and recent traffic changes.",
    "service_up": "Check the service locally and inspect its dependency health.",
    "reachable": "Check the local probe path and gateway connectivity.",
    "auth_failures_30s": "Review the local sign-in audit records for the affected system.",
}


def classify(metric, value, history):
    if metric in ("service_up", "reachable") and value == 0:
        return "Poor", None, "Availability check failed"
    if metric == "auth_failures_30s" and value >= 5:
        return "Fair", None, "At least five failed sign-ins in 30 seconds"
    minimum = METRICS[metric][1]
    if minimum is None:
        return "Excellent", None, "Within operating limits"
    if len(history) < 15:
        return "Good", None, "Baseline warming up"
    baseline = median(history)
    spread = max(1, 1.4826 * median(abs(point - baseline) for point in history))
    change = abs(value - baseline)
    unusual = change > minimum and change / spread > 3.5
    if unusual:
        return "Fair", baseline, "Outside the recent median and expected variation"
    return "Excellent", baseline, "Within the recent baseline"
