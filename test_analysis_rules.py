import unittest
from datetime import datetime, timedelta, timezone

from analysis_rules import classify, correlate, evaluate_signal


def readings(values, step=2):
    origin = datetime(2026, 1, 1, tzinfo=timezone.utc)
    return [(origin + timedelta(seconds=index * step), value, str(index))
            for index, value in enumerate(values)]


class DetectionTests(unittest.TestCase):
    def test_normal_and_short_spike(self):
        baseline = [23, 24, 25] * 6
        self.assertEqual(classify("rtt_ms", 150, baseline)[0], "Fair")
        for tail in ([26, 24, 23], [150, 26, 24], [150, 145, 23]):
            with self.subTest(tail=tail):
                current, incident = evaluate_signal("rtt_ms", readings(baseline + tail))
                self.assertEqual(current[2], "Excellent")
                self.assertIsNone(incident)

    def test_sustained_change_requires_three_normal_readings_to_recover(self):
        baseline = [31, 29, 30] * 6
        values = baseline + [98, 95, 105, 32, 30]
        current, incident = evaluate_signal("rtt_ms", readings(values))
        self.assertEqual(current[2], "Fair")
        self.assertIsNone(incident["recovered_at"])
        self.assertEqual((incident["event_at"] - incident["started_at"]).total_seconds(), 4)
        self.assertEqual(incident["expected_range"], [10, 50])
        current, incident = evaluate_signal("rtt_ms", readings(values + [31]))
        self.assertEqual(current[2], "Excellent")
        self.assertEqual(incident["recovered_at"], readings(values + [31])[-1][0])

    def test_spaced_out_spikes_do_not_combine(self):
        _, incident = evaluate_signal("rtt_ms", readings([23, 24, 25] * 6 + [130, 150, 145], step=10))
        self.assertIsNone(incident)

    def test_docker_stop_is_immediate_and_restart_recovers(self):
        series = readings([1, 0, 1])
        _, incident = evaluate_signal("docker_service_up", series)
        self.assertEqual(incident["event_at"], series[1][0])
        self.assertEqual(incident["recovered_at"], series[2][0])

    def test_dependency_group_keeps_security_and_unrelated_network_separate(self):
        _, network = evaluate_signal("rtt_ms", readings([23, 24, 25] * 6 + [100, 102, 110]))
        _, sign_in = evaluate_signal("auth_failures_30s", readings([0] * 20 + [7]))
        alerts = [dict(network, source_id=source) for source in ("gateway", "orders", "inventory", "other")]
        alerts.append(dict(sign_in, source_id="orders"))
        groups = correlate(alerts, {"orders": "gateway", "inventory": "gateway"})
        self.assertEqual(sorted(len(group["evidence"]) for group in groups), [1, 1, 3])
        grouped = next(group for group in groups if len(group["evidence"]) == 3)
        self.assertTrue(grouped["hypothesis"])
        self.assertTrue(grouped["policy_check"])
        self.assertTrue(grouped["rollback_plan"])
        self.assertTrue(grouped["incident_key"])

    def test_configurable_thresholds_override_defaults(self):
        baseline = [23, 24, 25] * 6
        self.assertEqual(classify("rtt_ms", 50, baseline, {"rtt_ms": 100})[0], "Excellent")
        self.assertEqual(classify("rtt_ms", 50, baseline, {"rtt_ms": 10})[0], "Fair")
        self.assertEqual(classify("auth_failures_30s", 3, [], {"auth_failures_30s": 3})[0], "Fair")
        self.assertEqual(classify("auth_failures_30s", 3, [], {"auth_failures_30s": 10})[0], "Excellent")


if __name__ == "__main__":
    unittest.main()
