from statistics import median

METRICS = {
    "rtt_ms": (None, 20),
    "tcp_connect_ms": (None, 20),
    "app_http_ms": (None, 20),
    "app_up": (1, None),
    "cpu_pct": (100, 10),
    "memory_pct": (100, 10),
    "disk_pct": (100, 10),
    "bandwidth_bps": (None, 100_000),
    "packet_loss_pct": (100, 2),
    "service_up": (1, None),
    "docker_service_up": (1, None),
    "reachable": (1, None),
    "auth_failures_30s": (1_000_000, None),
}

ACTIONS = {
    "app_http_ms": "Open the monitored app from your network and compare response time.",
    "app_up": "Check that the app is running and the collector can reach it.",
    "tcp_connect_ms": "Check the connection path to the ingest proxy and compare with another probe.",
    "rtt_ms": "Compare gateway latency with a second probe and check interface errors.",
    "packet_loss_pct": "Check interface errors and compare loss from a second probe.",
    "cpu_pct": "Inspect the processes using the most CPU.",
    "memory_pct": "Check process memory growth and available capacity.",
    "disk_pct": "Inspect disk usage and recent growth.",
    "bandwidth_bps": "Check interface utilization and recent traffic changes.",
    "service_up": "Check the service locally and inspect its dependency health.",
    "docker_service_up": "Check why the monitored container stopped, then start it if it should be running.",
    "reachable": "Check the local probe path and gateway connectivity.",
    "auth_failures_30s": "Review the local sign-in audit records for the affected system.",
}


def classify(metric, value, history):
    if metric == "docker_service_up" and value == 0:
        return "Poor", None, "Docker reported that the container stopped"
    if metric in ("service_up", "reachable", "app_up") and value == 0:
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


NETWORK_SIGNALS = {"rtt_ms", "tcp_connect_ms", "packet_loss_pct", "reachable", "service_up"}
NETWORK_TRIGGERS = NETWORK_SIGNALS - {"service_up"}


def evaluate_signal(metric, observations):
    """Evaluate ordered (time, value, payload ID) readings for one signal."""
    history = []
    pending = []
    healthy = 0
    episode = None
    latest = None
    statistical = METRICS[metric][1] is not None
    for at, value, payload_id in observations:
        state, baseline, reason = classify(metric, value, history)
        latest = at, value, state, reason
        if state in ("Fair", "Poor"):
            healthy = 0
            if episode and episode["recovered_at"] is None:
                continue
            if pending and (at - pending[-1]).total_seconds() > 8:
                pending.clear()
            pending.append(at)
            if statistical and len(pending) < 3:
                latest = at, value, "Good", "Watching for a sustained change"
                continue
            expected = None
            if baseline is not None:
                spread = max(1, 1.4826 * median(abs(point - baseline) for point in history))
                margin = max(METRICS[metric][1], 3.5 * spread)
                maximum = METRICS[metric][0]
                expected = [max(0, baseline - margin),
                            min(maximum, baseline + margin) if maximum is not None else baseline + margin]
            episode = {
                "event_at": at, "started_at": pending[0], "metric": metric, "value": value,
                "payload_id": payload_id, "baseline": baseline, "expected_range": expected,
                "reason": reason, "action": ACTIONS[metric], "recovered_at": None,
            }
            pending.clear()
            continue
        pending.clear()
        if episode and episode["recovered_at"] is None:
            healthy += 1
            if statistical and healthy < 3:
                latest = at, value, "Fair", "Waiting for three normal readings"
                continue
            episode["recovered_at"] = at
        history.append(value)
        history = history[-30:]
    return latest, episode


def correlate(alerts, upstream=None):
    upstream = upstream or {}
    incidents = []
    network_groups = {}
    for alert in sorted(alerts, key=lambda item: item["event_at"]):
        source = alert["source_id"]
        metric = alert["metric"]
        if metric in NETWORK_SIGNALS or (source in upstream and metric in {"app_http_ms", "app_up"}):
            root = upstream.get(source, source)
            group = network_groups.get(root)
            if group and (alert["event_at"] - group[0]["event_at"]).total_seconds() <= 30:
                group.append(alert)
                continue
            group = [alert]
            network_groups[root] = group
            incidents.append(group)
        else:
            incidents.append([alert])

    results = []
    for evidence in incidents:
        lead = next((item for item in evidence if item["metric"] in NETWORK_TRIGGERS
                     and item["source_id"] not in upstream), evidence[0])
        related = len(evidence) > 1
        sources = {item["source_id"] for item in evidence}
        cross_source = len(sources) > 1
        recovered = [item.get("recovered_at") for item in evidence]
        results.append({
            "event_at": evidence[-1]["event_at"],
            "confirmed_at": evidence[0]["event_at"],
            "title": "Related network and availability signals" if related else lead["metric"],
            "reason": ("The affected systems share a configured network dependency and changed within 30 seconds."
                       if cross_source else
                       "These signals share a source and occurred within 30 seconds." if related else lead["reason"]),
            "hypothesis": "A shared network problem may explain the affected services." if cross_source else None,
            "started_at": min(item.get("started_at", item["event_at"]) for item in evidence),
            "recovered_at": max(recovered) if all(recovered) else None,
            "action": lead["action"],
            "lead_metric": lead["metric"],
            "evidence": evidence,
        })
    return sorted(results, key=lambda item: item["event_at"], reverse=True)
