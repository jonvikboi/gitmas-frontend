export type HealthState = 'Excellent' | 'Good' | 'Fair' | 'Poor';
export type PageId = 'overview' | 'systems' | 'incidents' | 'sharing' | 'settings';

export interface CollectorStatus {
  state: HealthState;
  last_seen: string | null;
  age_seconds: number | null;
  version?: string | null;
  cpu_pct?: number | null;
  memory_pct?: number | null;
  config_status?: 'ready' | 'degraded' | null;
  region?: string | null;
}

export interface StateTransition {
  id: number;
  entity: string;
  previous_state: HealthState | null;
  new_state: HealthState;
  reason: string;
  transitioned_at: string;
}

export interface ThresholdConfig {
  rtt_ms: number;
  cpu_pct: number;
  memory_pct: number;
  disk_pct: number;
  packet_loss_pct: number;
  auth_failures_30s: number;
  collector_fair_s: number;
  collector_poor_s: number;
  stale_metric_s: number;
}

export interface RemediationAuditItem {
  id: string;
  incident_key: string;
  metric: string;
  action_title: string;
  policy_check: string;
  rollback_plan: string;
  status: 'approved' | 'rolled_back';
  actor: string;
  created_at: string;
  updated_at: string;
}

export interface SignalAiopsStats {
  mode: 'statistical' | 'availability' | 'security_rate';
  samples: number;
  warmup_target: number;
  calibrated: boolean;
  baseline: number | null;
  mad_spread: number | null;
  z_score: number | null;
  z_threshold: number;
  expected_range: [number, number] | null;
}

export interface AiopsEngineSummary {
  engine: string;
  z_threshold: number;
  window_size: number;
  warmup_samples: number;
  confirmation_readings: number;
  correlation_window_s: number;
  total_signals: number;
  statistical_signals: number;
  calibrated_signals: number;
  active_anomalies: number;
  correlated_incidents: number;
  grouped_evidence: number;
}

export interface MetricSummary {
  source_id: string;
  source_name?: string | null;
  metric: string;
  event_at: string;
  value: number;
  state: HealthState;
  reason: string;
  aiops?: SignalAiopsStats;
}

export interface IncidentEvidence {
  source_id: string;
  source_name?: string | null;
  event_at: string;
  metric: string;
  value: number;
  baseline: number | null;
  expected_range?: [number, number] | null;
  z_score?: number | null;
  payload_id?: string;
  reason: string;
  action: string;
}

export interface IncidentItem {
  incident_key?: string;
  started_at?: string;
  confirmed_at?: string;
  recovered_at?: string | null;
  hypothesis?: string | null;
  lead_metric?: string;
  remediation_title?: string;
  policy_check?: string;
  rollback_plan?: string;
  event_at: string;
  title: string;
  reason: string;
  action: string;
  evidence: IncidentEvidence[];
}

export interface FleetResponse {
  collector: CollectorStatus;
  aiops?: AiopsEngineSummary;
  metrics: MetricSummary[];
  incidents: IncidentItem[];
  transitions?: StateTransition[];
}

export interface ReadingPoint {
  event_at: string;
  value: number;
  source_id: string;
  payload_id: string;
  sha256: string;
  metric: string;
}

export interface WorkspacePreferences {
  name: string;
  time_zone: 'local' | 'UTC' | 'Asia/Kolkata' | 'Europe/London' | 'America/New_York';
  account: string;
  role: 'admin' | 'operator' | 'viewer';
  manage_team: boolean;
  local_proof_available: boolean;
}

export interface SharedReportItem {
  payload_id: string;
  event_at: string;
  received_at: string;
}

export interface SharedReportDetail {
  payload_id: string;
  received_at: string;
  sha256: string;
  signals: Array<{
    metric: string;
    value: number;
    source_id: string;
    event_at: string;
  }>;
}

export interface TeamMemberItem {
  subject_id: string;
  display_name: string;
  role: 'admin' | 'operator' | 'viewer';
  self: boolean;
}

export const LABELS: Record<string, string> = {
  rtt_ms: 'Network response time',
  tcp_connect_ms: 'Connection time to Gitmas',
  cpu_pct: 'Processor usage',
  memory_pct: 'Memory usage',
  disk_pct: 'Storage usage',
  bandwidth_bps: 'Network traffic',
  packet_loss_pct: 'Data lost in transit',
  reachable: 'Network connection',
  service_up: 'Service availability',
  docker_service_up: 'Docker container',
  app_up: 'App availability',
  app_http_ms: 'App response time',
  auth_failures_30s: 'Failed sign-ins',
};

export const ACTIONS: Record<string, string> = {
  rtt_ms: 'Compare gateway latency against a secondary probe and inspect interface error counters.',
  tcp_connect_ms: 'Verify the network path to telemetry ingress and compare against an adjacent node.',
  packet_loss_pct: 'Escalate to Network Operations to inspect interface drops and link errors.',
  cpu_pct: 'Inspect top CPU-consuming processes on the affected host.',
  memory_pct: 'Review process memory allocation trends and available host capacity.',
  disk_pct: 'Audit storage utilization and identify recent volume growth.',
  bandwidth_bps: 'Review interface throughput for scheduled backups or bulk transfers.',
  reachable: 'Verify host power state, local collector connectivity, and gateway routing.',
  service_up: 'Inspect local service availability and upstream dependency health.',
  auth_failures_30s: 'Escalate to Security Operations to audit local authentication records for the affected source.',
};

export const REASONS: Record<string, string> = {
  'Availability check failed': 'Target failed its most recent availability probe.',
  'At least five failed sign-ins in 30 seconds': 'Authentication failure threshold exceeded (≥ 5 in 30s).',
  'Outside the recent median and expected variation': 'Deviates significantly from the rolling statistical baseline.',
  'Within the recent baseline': 'Operating within expected baseline variation.',
  'Within operating limits': 'Operating within nominal thresholds.',
  'Baseline warming up': 'Establishing rolling statistical baseline.',
  'Metric data is stale': 'Telemetry feed has exceeded the freshness window.',
};

export const HEALTH_LABELS: Record<HealthState, string> = {
  Excellent: 'Healthy',
  Good: 'Learning',
  Fair: 'Needs attention',
  Poor: 'Unavailable',
};

export const NETWORK_METRICS = new Set([
  'rtt_ms',
  'tcp_connect_ms',
  'packet_loss_pct',
  'reachable',
  'service_up',
  'docker_service_up',
  'app_up',
  'app_http_ms',
]);

const numFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function metricLabel(metric: string): string {
  return LABELS[metric] ?? 'System reading';
}

export function describeMetric(metric: string, value: number): string {
  if (metric === 'reachable') return value ? 'Connected' : 'Unreachable';
  if (metric === 'docker_service_up') return value ? 'Running' : 'Stopped';
  if (metric === 'service_up' || metric === 'app_up') return value ? 'Responding' : 'No response';
  if (metric === 'bandwidth_bps') {
    return value >= 1e6 ? `${numFmt.format(value / 1e6)} Mb/s` : `${numFmt.format(value / 1e3)} kb/s`;
  }
  if (metric === 'auth_failures_30s') return `${numFmt.format(value)} in 30s`;
  const unit = metric.endsWith('_pct') ? '%' : metric.endsWith('_ms') ? ' ms' : '';
  return `${numFmt.format(value)}${unit}`;
}

export function formatTime(
  value: string | number | null | undefined,
  timeZone?: string,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'medium' },
): string {
  if (!value) return '—';
  const format = timeZone && timeZone !== 'local' ? { ...options, timeZone } : options;
  return new Intl.DateTimeFormat(undefined, format).format(new Date(value));
}

export function incidentCategory(incident: IncidentItem): 'sign-in' | 'network' | 'system' {
  if (incident.evidence.some((item) => item.metric === 'auth_failures_30s')) return 'sign-in';
  if (incident.evidence.some((item) => NETWORK_METRICS.has(item.metric))) return 'network';
  return 'system';
}

export function incidentTitle(incident: IncidentItem): string {
  const firstMetric = incident.evidence[0]?.metric ?? '';
  if (incidentCategory(incident) === 'sign-in') return 'Several sign-ins failed';
  if (incident.evidence.length > 1) return 'Related network and service issues';
  if (firstMetric === 'docker_service_up') return 'A Docker container stopped';
  if (firstMetric === 'app_up') return 'The monitored app stopped responding';
  if (firstMetric === 'service_up') return 'A service stopped responding';
  if (firstMetric === 'reachable') return 'A system could not be reached';
  return `${metricLabel(firstMetric)} changed unexpectedly`;
}

export function incidentAdvice(incident: IncidentItem): string {
  if (incident.lead_metric) return ACTIONS[incident.lead_metric] ?? incident.action;
  const lead =
    incident.evidence.find(
      (item) => NETWORK_METRICS.has(item.metric) && item.metric !== 'service_up',
    ) ?? incident.evidence[0];
  return (lead && ACTIONS[lead.metric]) ?? 'Review the affected system’s latest readings.';
}
