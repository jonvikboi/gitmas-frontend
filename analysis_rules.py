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

REMEDIATION_PLANS = {
    "docker_service_up": (
        "Simulate safe container restart (policy-bounded)",
        "Policy passed: Reversible container lifecycle action in isolated environment.",
        "Stop restarted container and restore pre-action diagnostic state.",
    ),
    "rtt_ms": (
        "Simulate traffic reroute to secondary gateway path",
        "Policy passed: Reversible routing preference shift with health verification.",
        "Revert routing table to primary gateway interface.",
    ),
    "tcp_connect_ms": (
        "Simulate ingress connection pool reset",
        "Policy passed: Non-destructive client pool recycle; no data loss.",
        "Restore previous connection pool parameters.",
    ),
    "packet_loss_pct": (
        "Simulate interface failover to standby link",
        "Policy passed: Reversible link failover under bandwidth cap.",
        "Switch traffic back to primary network interface.",
    ),
    "cpu_pct": (
        "Simulate non-critical worker throttling",
        "Policy passed: Reversible CPU quota cap on background jobs only.",
        "Remove temporary CPU quota cap.",
    ),
    "memory_pct": (
        "Simulate safe cache flush and worker recycle",
        "Policy passed: Graceful rolling recycle without dropping active sessions.",
        "Restore prior cache retention settings.",
    ),
    "disk_pct": (
        "Simulate log rotation and temp cache cleanup",
        "Policy passed: Only expired temporary artifacts eligible; raw audit logs untouched.",
        "Restore archived log retention policy.",
    ),
    "bandwidth_bps": (
        "Simulate rate limit on bulk background transfers",
        "Policy passed: Protects interactive traffic; reversible QoS rule.",
        "Remove temporary transfer rate limit.",
    ),
    "service_up": (
        "Simulate graceful service health-check recovery",
        "Policy passed: Safe restart with pre-flight dependency check.",
        "Revert to prior service instance snapshot.",
    ),
    "app_up": (
        "Simulate monitored app health-check recycle",
        "Policy passed: Bounded app restart with probe verification.",
        "Revert to prior app process state.",
    ),
    "app_http_ms": (
        "Simulate app worker pool scale-out",
        "Policy passed: Bounded +1 worker replica within quota.",
        "Scale worker pool back to baseline replica count.",
    ),
    "reachable": (
        "Simulate local probe gateway reconnect",
        "Policy passed: Safe probe interface re-bind; no customer data exposed.",
        "Restore original probe interface binding.",
    ),
    "auth_failures_30s": (
        "Simulate temporary rate-limit on offending auth source",
        "Policy passed: 15-minute local rate-limit without exporting raw credentials.",
        "Lift temporary local authentication rate-limit rule.",
    ),
}

DEFAULT_THRESHOLDS = {
    "rtt_ms": 20.0,
    "cpu_pct": 10.0,
    "memory_pct": 10.0,
    "disk_pct": 10.0,
    "packet_loss_pct": 2.0,
    "auth_failures_30s": 5,
    "collector_fair_s": 25,
    "collector_poor_s": 50,
    "stale_metric_s": 15,
}


def metric_minimum(metric, thresholds=None):
    minimum = METRICS[metric][1]
    if minimum is None or not thresholds:
        return minimum
    if metric in ("rtt_ms", "tcp_connect_ms", "app_http_ms") and "rtt_ms" in thresholds:
        return float(thresholds["rtt_ms"])
    if metric in thresholds:
        return float(thresholds[metric])
    return minimum


def classify(metric, value, history, thresholds=None):
    if metric == "docker_service_up" and value == 0:
        return "Poor", None, "Docker reported that the container stopped"
    if metric in ("service_up", "reachable", "app_up") and value == 0:
        return "Poor", None, "Availability check failed"
    auth_limit = int(thresholds.get("auth_failures_30s", 5)) if thresholds else 5
    if metric == "auth_failures_30s" and value >= auth_limit:
        return "Fair", None, f"At least {auth_limit} failed sign-ins in 30 seconds"
    minimum = metric_minimum(metric, thresholds)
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


def evaluate_signal(metric, observations, thresholds=None):
    """Evaluate ordered (time, value, payload ID) readings for one signal."""
    history = []
    pending = []
    healthy = 0
    episode = None
    latest = None
    minimum = metric_minimum(metric, thresholds)
    statistical = minimum is not None
    for at, value, payload_id in observations:
        state, baseline, reason = classify(metric, value, history, thresholds)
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
            z_score = None
            if baseline is not None:
                spread = max(1, 1.4826 * median(abs(point - baseline) for point in history))
                margin = max(minimum, 3.5 * spread)
                z_score = round(abs(value - baseline) / (margin / 3.5), 2)
                maximum = METRICS[metric][0]
                expected = [max(0, baseline - margin),
                            min(maximum, baseline + margin) if maximum is not None else baseline + margin]
            episode = {
                "event_at": at, "started_at": pending[0], "metric": metric, "value": value,
                "payload_id": payload_id, "baseline": baseline, "expected_range": expected,
                "z_score": z_score,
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


def signal_aiops_stats(metric, observations, thresholds=None):
    """Return live explainable AIOps statistics for the latest reading of a signal."""
    minimum = metric_minimum(metric, thresholds)
    if minimum is None:
        mode = "security_rate" if metric == "auth_failures_30s" else "availability"
        return {
            "mode": mode,
            "samples": len(observations),
            "warmup_target": 1,
            "calibrated": True,
            "baseline": None,
            "mad_spread": None,
            "z_score": None,
            "z_threshold": 3.5,
            "expected_range": None,
        }
    history = []
    last_value = None
    for _, value, _ in observations:
        state, _, _ = classify(metric, value, history, thresholds)
        last_value = value
        if state not in ("Fair", "Poor"):
            history.append(value)
            history = history[-30:]
    if len(history) < 15 or last_value is None:
        return {
            "mode": "statistical",
            "samples": len(history),
            "warmup_target": 15,
            "calibrated": False,
            "baseline": None,
            "mad_spread": None,
            "z_score": None,
            "z_threshold": 3.5,
            "expected_range": None,
        }
    baseline = median(history)
    spread = max(1, 1.4826 * median(abs(point - baseline) for point in history))
    margin = max(minimum, 3.5 * spread)
    maximum = METRICS[metric][0]
    expected = [
        round(max(0, baseline - margin), 2),
        round(min(maximum, baseline + margin) if maximum is not None else baseline + margin, 2),
    ]
    z_score = round(abs(last_value - baseline) / (margin / 3.5), 2)
    return {
        "mode": "statistical",
        "samples": len(history),
        "warmup_target": 15,
        "calibrated": True,
        "baseline": round(baseline, 2),
        "mad_spread": round(spread, 2),
        "z_score": z_score,
        "z_threshold": 3.5,
        "expected_range": expected,
    }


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
        plan_title, policy_check, rollback_plan = REMEDIATION_PLANS.get(
            lead["metric"],
            (
                "Simulate safe operator remediation",
                "Policy passed: Reversible simulation under workspace policy.",
                "Revert simulated configuration change.",
            ),
        )
        started = min(item.get("started_at", item["event_at"]) for item in evidence)
        incident_key = f"{lead['source_id']}:{lead['metric']}:{started.isoformat()}"
        results.append({
            "incident_key": incident_key,
            "event_at": evidence[-1]["event_at"],
            "confirmed_at": evidence[0]["event_at"],
            "title": "Related network and availability signals" if related else lead["metric"],
            "reason": ("The affected systems share a configured network dependency and changed within 30 seconds."
                       if cross_source else
                       "These signals share a source and occurred within 30 seconds." if related else lead["reason"]),
            "hypothesis": "A shared network problem may explain the affected services." if cross_source else None,
            "started_at": started,
            "recovered_at": max(recovered) if all(recovered) else None,
            "action": lead["action"],
            "lead_metric": lead["metric"],
            "remediation_title": plan_title,
            "policy_check": policy_check,
            "rollback_plan": rollback_plan,
            "evidence": evidence,
        })
    return sorted(results, key=lambda item: item["event_at"], reverse=True)
