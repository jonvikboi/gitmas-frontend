import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  describeMetric,
  formatTime,
  HEALTH_LABELS,
  incidentAdvice,
  incidentCategory,
  incidentTitle,
  metricLabel,
  REASONS,
  type FleetResponse,
  type PageId,
  type ReadingPoint,
  type RemediationAuditItem,
  type SharedReportDetail,
  type SharedReportItem,
  type TeamMemberItem,
  type ThresholdConfig,
  type WorkspacePreferences,
} from '../types/workspace';
import { HealthDonutChart } from './HealthDonutChart';
import { LatencyChart } from './LatencyChart';
import { PillarSidebar } from './PillarSidebar';

const VALID_PAGES: PageId[] = ['overview', 'systems', 'incidents', 'sharing', 'settings'];

const PAGE_COPY: Record<PageId, [string, string]> = {
  overview: ['Operations Overview', 'Real-time infrastructure health, ingress latency, and active anomaly telemetry.'],
  systems: ['Monitored Systems', 'Verify collector liveness and inspect real-time host and network telemetry.'],
  incidents: ['Incident Triage', 'Correlated operational anomalies, baseline deviations, and recommended remediation steps.'],
  sharing: ['Data Governance', 'Audit approved telemetry batches ingested by the platform and verify SHA-256 receipts.'],
  settings: ['Workspace Configuration', 'Manage operational display preferences, time zone settings, and tenant access control.'],
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  operator: 'Operator',
  viewer: 'Viewer',
};

function trackGlow(event: ReactPointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${event.clientX - rect.left}px`);
  el.style.setProperty('--my', `${event.clientY - rect.top}px`);
}

function reveal(step: number): CSSProperties {
  return { '--stagger': step } as CSSProperties;
}

function parseHash(): PageId {
  const raw = window.location.hash.slice(1) as PageId;
  return VALID_PAGES.includes(raw) ? raw : 'overview';
}

async function apiRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...options });
  if (response.status === 401) {
    window.location.replace('/login');
    throw new Error('401');
  }
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<T>;
}

export function WorkspaceApp() {
  const [activePage, setActivePage] = useState<PageId>(parseHash);
  const [preferences, setPreferences] = useState<WorkspacePreferences | null>(null);
  const [fleet, setFleet] = useState<FleetResponse | null>(null);
  const [readings, setReadings] = useState<ReadingPoint[]>([]);
  const [workspaceError, setWorkspaceError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [chartWindow, setChartWindow] = useState<15 | 30 | 60>(60);

  // Incidents filter
  const [monitorUrl, setMonitorUrl] = useState('');
  const [monitorStatus, setMonitorStatus] = useState('');
  const [monitorReady, setMonitorReady] = useState(false);
  const [monitorBusy, setMonitorBusy] = useState(false);
  const [incidentFilter, setIncidentFilter] = useState<'all' | 'network' | 'system' | 'sign-in'>('all');

  // Data sharing state
  const [reports, setReports] = useState<SharedReportItem[]>([]);
  const [reportsState, setReportsState] = useState('');
  const [loadingReports, setLoadingReports] = useState(false);
  const [reportInput, setReportInput] = useState('');
  const [reportError, setReportError] = useState('');
  const [selectedReport, setSelectedReport] = useState<SharedReportDetail | null>(null);
  const reportReqCounter = useRef(0);

  // Settings form state
  const [wsNameInput, setWsNameInput] = useState('');
  const [wsTzInput, setWsTzInput] = useState<WorkspacePreferences['time_zone']>('local');
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');

  // Thresholds state
  const [thresholds, setThresholds] = useState<ThresholdConfig | null>(null);
  const [savingThresholds, setSavingThresholds] = useState(false);
  const [thresholdStatus, setThresholdStatus] = useState('');

  // Remediation simulation & audit trail state
  const [remediations, setRemediations] = useState<RemediationAuditItem[]>([]);
  const [remediationBusy, setRemediationBusy] = useState<string | null>(null);
  const [remediationStatus, setRemediationStatus] = useState('');

  // Team access state
  const [teamMembers, setTeamMembers] = useState<TeamMemberItem[]>([]);
  const [teamId, setTeamId] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamRole, setTeamRole] = useState<'viewer' | 'operator' | 'admin'>('viewer');
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamStatus, setTeamStatus] = useState('');
  const [focusTeam, setFocusTeam] = useState(false);
  useEffect(() => {
    if (focusTeam && activePage === 'settings') {
      document.getElementById('team-heading')?.focus();
      setFocusTeam(false);
    }
  }, [focusTeam, activePage]);

  const refreshLock = useRef(false);
  const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);

  const navigate = useCallback((page: PageId) => {
    setActivePage(page);
    if (window.location.hash !== `#${page}`) {
      window.location.hash = page;
    }
    setWorkspaceError('');
  }, []);

  useEffect(() => {
    const onHash = () => setActivePage(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.title = `${PAGE_COPY[activePage][0]} | Gitmas`;
  }, [activePage]);

  const refreshTelemetry = useCallback(async () => {
    if (refreshLock.current) return;
    refreshLock.current = true;
    try {
      const [newFleet, newReadings] = await Promise.all([
        apiRequest<FleetResponse>('/api/fleet'),
        apiRequest<ReadingPoint[]>('/api/readings'),
      ]);
      setFleet(newFleet);
      setReadings(newReadings);
      setWorkspaceError('');
    } catch (err) {
      if (err instanceof Error && err.message !== '401') {
        setWorkspaceError('Could not refresh monitoring data. Readings shown may be out of date.');
      }
    } finally {
      refreshLock.current = false;
    }
  }, []);

  const refreshReports = useCallback(async () => {
    setLoadingReports(true);
    setReportsState('Loading reports…');
    try {
      const list = await apiRequest<SharedReportItem[]>('/api/sharing');
      setReports(list);
      setReportsState(list.length ? '' : 'No reports have been received yet.');
    } catch {
      setReportsState('Could not load the report list. Try refreshing.');
    } finally {
      setLoadingReports(false);
    }
  }, []);

  const openReport = useCallback(async (reference: string) => {
    const reqId = ++reportReqCounter.current;
    setReportError('');
    setSelectedReport(null);
    const trimmed = reference.trim();
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(trimmed)) {
      setReportError('Enter a complete report reference UUID.');
      return;
    }
    try {
      const detail = await apiRequest<SharedReportDetail>(`/api/sharing/${trimmed}`);
      if (reqId !== reportReqCounter.current) return;
      setSelectedReport(detail);
    } catch (err) {
      if (reqId !== reportReqCounter.current) return;
      const code = err instanceof Error ? err.message : '';
      setReportError(
        code === '404'
          ? 'No report with that reference was found in this workspace.'
          : 'Could not open the report. Try again.',
      );
    }
  }, []);

  const refreshTeam = useCallback(async () => {
    try {
      const members = await apiRequest<TeamMemberItem[]>('/api/team');
      setTeamMembers(members);
    } catch {
      setTeamStatus('Could not load team access.');
    }
  }, []);

  const loadPreferences = useCallback(async () => {
    try {
      const settings = await apiRequest<WorkspacePreferences>('/api/workspace');
      setPreferences(settings);
      setWsNameInput(settings.name);
      setWsTzInput(settings.time_zone);
    } catch {
      setSaveStatus('Could not load workspace settings. Reload to try again.');
    }
  }, []);

  useEffect(() => {
    loadPreferences();
    refreshTelemetry();
    const timer = window.setInterval(() => {
      if (['overview', 'systems', 'incidents'].includes(activePage)) {
        refreshTelemetry();
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [activePage, loadPreferences, refreshTelemetry]);

  const refreshRemediations = useCallback(async () => {
    try {
      const items = await apiRequest<RemediationAuditItem[]>('/api/remediations');
      setRemediations(items);
    } catch {
      // Keep previous audit list on transient failure
    }
  }, []);

  const loadThresholds = useCallback(async () => {
    try {
      const data = await apiRequest<ThresholdConfig>('/api/thresholds');
      setThresholds(data);
    } catch {
      setThresholdStatus('Could not load health thresholds.');
    }
  }, []);

  useEffect(() => {
    if (activePage === 'sharing') refreshReports();
    if (activePage === 'incidents') refreshRemediations();
    if (activePage === 'settings') {
      loadThresholds();
      if (preferences?.manage_team) refreshTeam();
    }
  }, [activePage, preferences?.manage_team, refreshReports, refreshTeam, refreshRemediations, loadThresholds]);

  const handleSaveThresholds = async (e: FormEvent) => {
    e.preventDefault();
    if (!thresholds || savingThresholds) return;
    setSavingThresholds(true);
    setThresholdStatus('Saving thresholds…');
    try {
      const saved = await apiRequest<ThresholdConfig>('/api/thresholds', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(thresholds),
      });
      setThresholds(saved);
      setThresholdStatus('Thresholds saved and applied to live evaluation.');
      void refreshTelemetry();
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      setThresholdStatus(
        code === '422'
          ? 'Check values: Collector Poor timeout must exceed Fair timeout.'
          : 'Could not save thresholds.',
      );
    } finally {
      setSavingThresholds(false);
    }
  };

  const handleApproveRemediation = async (inc: FleetResponse['incidents'][number]) => {
    const key = inc.incident_key ?? `${inc.lead_metric ?? inc.evidence[0]?.metric ?? 'rtt_ms'}:${inc.event_at}`;
    const metric = inc.lead_metric ?? inc.evidence[0]?.metric ?? 'rtt_ms';
    setRemediationBusy(key);
    setRemediationStatus('');
    try {
      await apiRequest<RemediationAuditItem>('/api/remediations/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_key: key,
          metric,
          action_title: inc.remediation_title ?? null,
        }),
      });
      setRemediationStatus('Simulated remediation approved and logged to audit trail.');
      await refreshRemediations();
    } catch {
      setRemediationStatus('Could not approve remediation simulation.');
    } finally {
      setRemediationBusy(null);
    }
  };

  const handleRollbackRemediation = async (auditId: string) => {
    setRemediationBusy(auditId);
    setRemediationStatus('');
    try {
      await apiRequest<RemediationAuditItem>(`/api/remediations/${auditId}/rollback`, {
        method: 'POST',
      });
      setRemediationStatus('Simulated remediation rolled back and recorded in audit trail.');
      await refreshRemediations();
    } catch {
      setRemediationStatus('Could not roll back remediation.');
    } finally {
      setRemediationBusy(null);
    }
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(q)) {
      setReportInput(q);
      navigate('sharing');
      openReport(q);
      return;
    }
    if (activePage !== 'systems' && activePage !== 'incidents') {
      navigate('systems');
    }
  };

  const handleSavePreferences = async (e: FormEvent) => {
    e.preventDefault();
    if (savingPrefs) return;
    setSavingPrefs(true);
    setSaveStatus('Saving…');
    try {
      const saved = await apiRequest<{ name: string; time_zone: WorkspacePreferences['time_zone'] }>(
        '/api/workspace',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: wsNameInput.trim(), time_zone: wsTzInput }),
        },
      );
      setPreferences((prev) => (prev ? { ...prev, ...saved } : prev));
      setSaveStatus('Settings saved.');
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      setSaveStatus(
        code === '422'
          ? 'Enter a workspace name and choose a time display.'
          : 'Could not save settings. Try again.',
      );
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleAddTeamMember = async (e: FormEvent) => {
    e.preventDefault();
    if (teamBusy) return;
    setTeamBusy(true);
    try {
      await apiRequest('/api/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject_id: teamId.trim(),
          display_name: teamName.trim(),
          role: teamRole,
        }),
      });
      setTeamId('');
      setTeamName('');
      setTeamRole('viewer');
      setTeamStatus('Workspace access granted.');
      await refreshTeam();
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      setTeamStatus(
        code === '409'
          ? 'This account already has a workspace. Contact your sign-in administrator.'
          : code === '422'
            ? 'Check the account ID and name.'
            : 'Could not grant access. Try again.',
      );
    } finally {
      setTeamBusy(false);
    }
  };

  const handleRemoveMember = async (member: TeamMemberItem) => {
    if (!window.confirm(`Remove workspace access for ${member.display_name}?`)) return;
    try {
      await apiRequest(`/api/team/${member.subject_id}`, { method: 'DELETE' });
      setTeamStatus('Workspace access removed.');
      await refreshTeam();
    } catch {
      setTeamStatus('Could not remove access. Try again.');
    }
  };

  const collector = fleet?.collector ?? null;
  useEffect(() => {
    if (activePage !== 'systems') return;
    let cancelled = false;
    apiRequest<{url: string | null}>('/api/monitor').then(({ url }) => {
      if (!cancelled) {
        setMonitorUrl(url ?? '');
        setMonitorReady(true);
      }
    }).catch(() => { if (!cancelled) setMonitorStatus('Could not load app monitoring.'); });
    return () => { cancelled = true; };
  }, [activePage]);

  async function saveMonitor(event: FormEvent) {
    event.preventDefault();
    setMonitorBusy(true);
    try {
      const {url} = await apiRequest<{url: string | null}>('/api/monitor', {
        method: 'PUT', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url: monitorUrl.trim() || null}),
      });
      setMonitorUrl(url ?? '');
      setMonitorStatus(url ? `Saved. Gitmas is now probing ${url} every 2 seconds.` : 'App monitoring turned off.');
    } catch (error) {
      setMonitorStatus(error instanceof Error && error.message === '422'
        ? 'Enter a valid http:// or https:// application URL (for example https://api.github.com or http://localhost:3000/health).'
        : 'Could not save app monitoring.');
    } finally {
      setMonitorBusy(false);
    }
  }

  const metrics = fleet?.metrics ?? [];
  const incidents = fleet?.incidents ?? [];
  const timeZone = preferences?.time_zone;
  const mayEdit = preferences?.role === 'admin';
  const showProofLink = Boolean(preferences?.local_proof_available && isLocalHost);

  const healthyCount = useMemo(
    () => metrics.filter((m) => m.state === 'Excellent').length,
    [metrics],
  );

  const learningCount = useMemo(
    () => metrics.filter((m) => m.state === 'Good').length,
    [metrics],
  );

  const attentionCount = useMemo(
    () => metrics.filter((m) => m.state === 'Fair' || m.state === 'Poor').length,
    [metrics],
  );

  const visibleReadings = useMemo(
    () => readings.slice(-chartWindow),
    [readings, chartWindow],
  );

  const latestReading = readings.at(-1) ?? null;

  const resourceGauges = useMemo(() => {
    const keys = ['cpu_pct', 'memory_pct', 'disk_pct'] as const;
    return keys
      .map((key) => metrics.find((m) => m.metric === key))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [metrics]);

  const filteredMetrics = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return metrics;
    return metrics.filter(
      (m) =>
        metricLabel(m.metric).toLowerCase().includes(q) ||
        m.metric.toLowerCase().includes(q) ||
        (REASONS[m.reason] ?? m.reason).toLowerCase().includes(q),
    );
  }, [metrics, searchQuery]);

  const filteredIncidents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return incidents.filter((inc) => {
      if (incidentFilter !== 'all' && incidentCategory(inc) !== incidentFilter) return false;
      if (!q) return true;
      return (
        incidentTitle(inc).toLowerCase().includes(q) ||
        incidentAdvice(inc).toLowerCase().includes(q) ||
        inc.evidence.some((e) => metricLabel(e.metric).toLowerCase().includes(q))
      );
    });
  }, [incidents, incidentFilter, searchQuery]);

  const nextActionSummary = useMemo(() => {
    if (!collector) {
      return {
        text: 'Checking collector status and live telemetry…',
        cta: 'Open systems',
        target: 'systems' as PageId,
      };
    }
    if (collector.state !== 'Excellent') {
      return {
        text: 'Check the monitoring connection. Recent readings may be delayed.',
        cta: 'Open systems',
        target: 'systems' as PageId,
      };
    }
    if (incidents.length > 0) {
      return {
        text: attentionCount
          ? `${incidentTitle(incidents[0])}. ${incidentAdvice(incidents[0])}`
          : `All current readings look steady. Most recent incident: ${incidentTitle(incidents[0])}.`,
        cta: 'Inspect incidents',
        target: 'incidents' as PageId,
      };
    }
    if (attentionCount > 0) {
      return {
        text: 'One or more live readings are outside their expected range.',
        cta: 'Review signals',
        target: 'systems' as PageId,
      };
    }
    return {
      text: metrics.length
        ? 'All monitored signals are within their recent baseline.'
        : 'Monitoring is connected. Waiting for the first readings.',
      cta: 'Review data sharing',
      target: 'sharing' as PageId,
    };
  }, [collector, incidents, attentionCount, metrics.length]);

  const connectionLabel = !collector
    ? 'Checking…'
    : !collector.last_seen
      ? 'Awaiting first check-in'
    : collector.state === 'Excellent'
      ? 'Connected'
      : collector.state === 'Poor' ? 'Stopped checking in' : 'Check-in delayed';

  const accountInitials = (preferences?.account || 'OP')
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="gd-app">
      <PillarSidebar
        activePage={activePage}
        workspaceName={preferences?.name ?? 'Workspace'}
        role={ROLE_LABELS[preferences?.role ?? 'operator'] ?? 'Operator'}
        incidentCount={incidents.length}
        attentionCount={attentionCount}
        onNavigate={navigate}
        onTeamAccess={preferences?.manage_team ? () => { setFocusTeam(true); navigate('settings'); } : undefined}
        onTrackGlow={trackGlow}
      />

      <div className="gd-main-column">
        {/* Top Utility Header matching Reference Layout */}
        <header className="gd-topbar gd-reveal" style={reveal(0)}>
          <form className="gd-search-form" onSubmit={handleSearchSubmit} role="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search signals, incidents, or paste a report UUID…"
              aria-label="Search workspace"
            />
            {searchQuery && (
              <button
                type="button"
                className="gd-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </form>

          <div className="gd-topbar-actions">
            {showProofLink ? (
              <a
                className="gd-cta-pill gd-glow-btn"
                href="http://127.0.0.1:8091/"
                target="_blank"
                rel="noopener noreferrer"
                onPointerMove={trackGlow}
              >
                <span className="gd-btn-inner">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                  <span>Egress Verification</span>
                </span>
              </a>
            ) : (
              <button
                type="button"
                className="gd-cta-pill gd-glow-btn"
                onPointerMove={trackGlow}
                onClick={() => navigate('sharing')}
              >
                <span className="gd-btn-inner">
                  <span>Verify Receipts</span>
                </span>
              </button>
            )}

            <button
              type="button"
              className="gd-icon-circle gd-glow-btn"
              onPointerMove={trackGlow}
              onClick={() => navigate('incidents')}
              aria-label={`View incidents (${incidents.length})`}
              title="Recent incidents"
            >
              <span className="gd-btn-inner">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
              </span>
              {incidents.length > 0 && <span className="gd-bell-badge">{incidents.length}</span>}
            </button>

            <button
              type="button"
              className="gd-avatar-pill"
              onClick={() => navigate('settings')}
              title={`Signed in as ${preferences?.account ?? 'operator'}`}
            >
              <span className="gd-avatar-circle">{accountInitials}</span>
            </button>
          </div>
        </header>

        <main className="gd-content" id="main">
          {/* Hero Greeting Header */}
          <div className="gd-hero-row gd-reveal" style={reveal(1)}>
            <div>
              <h1 className="gd-hero-title">
                {activePage === 'overview'
                  ? `${preferences?.name ?? 'Operations'} · Overview`
                  : PAGE_COPY[activePage][0]}
              </h1>
              <p className="gd-hero-sub">{PAGE_COPY[activePage][1]}</p>
            </div>

            <div className="gd-hero-controls">
              <span className="gd-live-chip">
                <span className="gd-live-dot" aria-hidden="true" />
                Live 2s polling
              </span>
              <button
                type="button"
                className="gd-ghost-pill gd-glow-btn"
                onPointerMove={trackGlow}
                onClick={() => (activePage === 'sharing' ? refreshReports() : refreshTelemetry())}
              >
                <span className="gd-btn-inner">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <polyline points="21 3 21 9 15 9" />
                  </svg>
                  <span>Refresh</span>
                </span>
              </button>
            </div>
          </div>

          {workspaceError && (
            <div className="gd-alert-banner" role="alert">
              {workspaceError}
            </div>
          )}

          <div key={activePage} className="gd-view-stage">
            {/* ── OVERVIEW VIEW ─────────────────────────────────────────── */}
            {activePage === 'overview' && (
              <>
                <section className="gd-kpi-grid" aria-label="Key telemetry metrics">
                  <button
                    type="button"
                    className="gd-card gd-kpi-card gd-reveal"
                    style={reveal(2)}
                    onClick={() => navigate('systems')}
                  >
                    <div className="gd-kpi-head">
                      <span className="gd-kpi-icon">
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 12.55a11 11 0 0 1 14.08 0" />
                          <path d="M1.42 9a16 16 0 0 1 21.16 0" />
                          <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                          <line x1="12" y1="20" x2="12.01" y2="20" />
                        </svg>
                      </span>
                      <span className="gd-badge" data-state={collector?.state ?? 'Good'}>
                        {collector ? HEALTH_LABELS[collector.state] : 'Checking'}
                      </span>
                    </div>
                    <span className="gd-kpi-label">Collector Connection</span>
                    <strong className="gd-kpi-value">{connectionLabel}</strong>
                    <span className="gd-kpi-foot">
                      {collector?.last_seen
                        ? `Last check-in ${formatTime(collector.last_seen, timeZone, { timeStyle: 'short' })}`
                        : 'Waiting for first heartbeat'}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gd-card gd-kpi-card gd-reveal"
                    style={reveal(3)}
                    onClick={() => navigate('systems')}
                  >
                    <div className="gd-kpi-head">
                      <span className="gd-kpi-icon">
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                        </svg>
                      </span>
                      <span className="gd-badge" data-state="Excellent">
                        {latestReading?.metric === 'tcp_connect_ms' ? 'Live TCP' : 'Gateway RTT'}
                      </span>
                    </div>
                    <span className="gd-kpi-label">Latest Connection Time</span>
                    <strong className="gd-kpi-value">
                      {latestReading ? describeMetric(latestReading.metric, latestReading.value) : '—'}
                    </strong>
                    <span className="gd-kpi-foot">
                      {latestReading
                        ? `Sampled ${formatTime(latestReading.event_at, timeZone, { timeStyle: 'medium' })}`
                        : 'Waiting for readings'}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gd-card gd-kpi-card gd-reveal"
                    style={reveal(4)}
                    onClick={() => navigate('systems')}
                  >
                    <div className="gd-kpi-head">
                      <span className="gd-kpi-icon">
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="2" y="3" width="20" height="14" rx="2" />
                          <line x1="8" y1="21" x2="16" y2="21" />
                          <line x1="12" y1="17" x2="12" y2="21" />
                        </svg>
                      </span>
                      <span
                        className="gd-badge"
                        data-state={attentionCount > 0 ? 'Fair' : learningCount > 0 ? 'Good' : 'Excellent'}
                      >
                        {attentionCount > 0
                          ? `${attentionCount} to check`
                          : learningCount > 0
                            ? `${learningCount} learning`
                            : 'All nominal'}
                      </span>
                    </div>
                    <span className="gd-kpi-label">Monitored Signals</span>
                    <strong className="gd-kpi-value">{metrics.length || '—'}</strong>
                    <span className="gd-kpi-foot">
                      {!metrics.length
                        ? 'Awaiting telemetry'
                        : learningCount > 0 && healthyCount === 0 && attentionCount === 0
                          ? `${learningCount} warming up baseline`
                          : learningCount > 0
                            ? `${healthyCount} healthy · ${learningCount} learning`
                            : `${healthyCount} healthy of ${metrics.length} active`}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gd-card gd-kpi-card gd-reveal"
                    style={reveal(5)}
                    onClick={() => navigate('incidents')}
                  >
                    <div className="gd-kpi-head">
                      <span className="gd-kpi-icon">
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                          <line x1="12" y1="9" x2="12" y2="13" />
                          <line x1="12" y1="17" x2="12.01" y2="17" />
                        </svg>
                      </span>
                      <span className="gd-badge" data-state={incidents.length > 0 ? 'Fair' : 'Excellent'}>
                        {incidents.length > 0 ? 'Correlated' : 'Clear'}
                      </span>
                    </div>
                    <span className="gd-kpi-label">Recent Incidents</span>
                    <strong className="gd-kpi-value">{incidents.length}</strong>
                    <span className="gd-kpi-foot">
                      {incidents.length > 0 ? 'Click to inspect evidence' : 'No anomalies detected'}
                    </span>
                  </button>
                </section>

                <section className="gd-analytics-grid">
                  <div className="gd-card gd-chart-card gd-reveal" style={reveal(6)}>
                    <div className="gd-card-head">
                      <div>
                        <h2>Connection Time Trends</h2>
                        <p className="gd-card-sub">
                          {latestReading?.metric === 'tcp_connect_ms'
                            ? 'Live TCP connection time from collector to Gitmas ingress.'
                            : 'Gateway latency readings from the active source.'}
                        </p>
                      </div>
                      <div className="gd-window-pills" role="group" aria-label="Chart sample window">
                        {([15, 30, 60] as const).map((size) => (
                          <button
                            key={size}
                            type="button"
                            className={`gd-window-btn${chartWindow === size ? ' is-active' : ''}`}
                            onClick={() => setChartWindow(size)}
                          >
                            {size === 60 ? 'All' : `${size} pts`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <LatencyChart readings={visibleReadings} timeZone={timeZone} />

                    <div className="gd-chart-legend">
                      <span>
                        <i className="gd-dot-emerald" /> Connection time (ms)
                      </span>
                      <span>
                        <i className="gd-dot-muted" /> Window average
                      </span>
                    </div>
                  </div>

                  <div className="gd-right-stack">
                    <div className="gd-card gd-reveal" style={reveal(7)}>
                      <div className="gd-card-head">
                        <h2>Signal Health</h2>
                        <span className="gd-mini-tag">Real-time</span>
                      </div>
                      <HealthDonutChart metrics={metrics} />
                    </div>

                    <div className="gd-card gd-attention-card gd-reveal" style={reveal(8)}>
                      <div className="gd-card-head">
                        <h2>System Load &amp; Next Step</h2>
                      </div>
                      <p className="gd-attention-text">{nextActionSummary.text}</p>

                      {resourceGauges.length > 0 && (
                        <div className="gd-gauges">
                          {resourceGauges.map((g) => {
                            const pct = Math.max(0, Math.min(100, g.value));
                            return (
                              <div key={g.metric} className="gd-gauge-row">
                                <div className="gd-gauge-top">
                                  <span>{metricLabel(g.metric)}</span>
                                  <strong>{describeMetric(g.metric, g.value)}</strong>
                                </div>
                                <div className="gd-gauge-track">
                                  <div
                                    className="gd-gauge-fill"
                                    data-state={g.state}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <button
                        type="button"
                        className="gd-inline-cta gd-glow-btn"
                        onPointerMove={trackGlow}
                        onClick={() => navigate(nextActionSummary.target)}
                      >
                        <span className="gd-btn-inner">{nextActionSummary.cta} →</span>
                      </button>
                    </div>
                  </div>
                </section>
              </>
            )}

            {/* ── SYSTEMS VIEW ──────────────────────────────────────────── */}
            {activePage === 'systems' && (
              <div className="gd-stack">
                <section className="gd-card gd-connection-banner">
                  <div>
                    <h2>Monitoring Connection</h2>
                    <p className="gd-card-sub">
                      {collector?.last_seen
                        ? `Last collector heartbeat received ${formatTime(collector.last_seen, timeZone)}`
                        : 'No collector heartbeat has been received yet.'}
                    </p>
                    <p className="gd-card-sub" style={{ marginTop: '0.35rem' }}>
                      Agent v{collector?.version ?? '1.0.0'}
                      {' · '}Config: <strong>{collector?.config_status ?? 'ready'}</strong>
                      {collector?.cpu_pct != null && ` · Collector CPU: ${collector.cpu_pct.toFixed(1)}%`}
                      {collector?.memory_pct != null && ` · Memory: ${collector.memory_pct.toFixed(1)}%`}
                      {collector?.region && ` · Region: ${collector.region}`}
                    </p>
                  </div>
                  <span className="gd-badge gd-badge-lg" data-state={collector?.state ?? 'Good'}>
                    {connectionLabel}
                  </span>
                </section>

                <section className="gd-card">
                  <div className="gd-card-head">
                    <div>
                      <h2>Latest System Readings</h2>
                      <p className="gd-card-sub">
                        {filteredMetrics.length
                          ? `Showing ${filteredMetrics.length} active signal${filteredMetrics.length === 1 ? '' : 's'} from the newest source.`
                          : 'No matching readings to display.'}
                      </p>
                    </div>
                  </div>

                  <div className="gd-signal-grid">
                    {filteredMetrics.map((row) => (
                      <article key={`${row.source_id}-${row.metric}`} className="gd-signal-tile">
                        <div className="gd-signal-top">
                          <strong>{row.source_name ? row.source_name + ' · ' : ''}{metricLabel(row.metric)}</strong>
                          <span className="gd-badge" data-state={row.state}>
                            {row.metric === 'docker_service_up' ? describeMetric(row.metric, row.value) : HEALTH_LABELS[row.state]}
                          </span>
                        </div>
                        <div className="gd-signal-val">{describeMetric(row.metric, row.value)}</div>
                        <p className="gd-signal-note">{REASONS[row.reason] ?? row.reason}</p>
                        {row.aiops && (
                          <p className="gd-signal-note" style={{ opacity: 0.9, fontSize: '0.78rem' }}>
                            {row.aiops.mode === 'statistical'
                              ? row.aiops.calibrated && row.aiops.baseline !== null && row.aiops.expected_range
                                ? `AIOps · Baseline ${describeMetric(row.metric, row.aiops.baseline)} · Range ${describeMetric(row.metric, row.aiops.expected_range[0])}–${describeMetric(row.metric, row.aiops.expected_range[1])} · Score ${row.aiops.z_score ?? 0}σ / ${row.aiops.z_threshold}σ`
                                : `AIOps · Learning baseline (${row.aiops.samples}/${row.aiops.warmup_target} windows)`
                              : row.aiops.mode === 'security_rate'
                                ? 'AIOps · Rolling 30s local security counter'
                                : 'AIOps · Immediate deterministic availability rule'}
                          </p>
                        )}
                        <span className="gd-signal-time">
                          {row.metric === 'docker_service_up' ? 'Docker event · ' : ''}{formatTime(row.event_at, timeZone)}
                        </span>
                      </article>
                    ))}
                  </div>
                </section>
                <section className="gd-card">
                  <h2>Connect Any Application (Universal Real-Time Monitoring)</h2>
                  <p className="gd-card-sub">
                    Monitor any live web app, REST API, or local microservice by URL (zero code changes), or push logs &amp; metrics from any language into your Tier 1 Collector.
                  </p>
                  {preferences?.role === 'admin' ? (
                    <form className="gd-field-stack" onSubmit={saveMonitor}>
                      <label htmlFor="app-monitor-url">Any live HTTP or HTTPS application URL</label>
                      <input
                        id="app-monitor-url"
                        type="url"
                        value={monitorUrl}
                        placeholder="https://api.github.com  or  http://localhost:3000/health"
                        onChange={event => setMonitorUrl(event.target.value)}
                        disabled={!monitorReady}
                      />
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        <button className="gd-cta-pill" type="submit" disabled={!monitorReady || monitorBusy}>Save &amp; Monitor Live</button>
                        <button type="button" className="gd-ghost-pill" onClick={() => setMonitorUrl('https://api.github.com')}>Preset: GitHub API</button>
                        <button type="button" className="gd-ghost-pill" onClick={() => setMonitorUrl('https://example.com')}>Preset: Example.com</button>
                        <button type="button" className="gd-ghost-pill" onClick={() => setMonitorUrl('')}>Clear</button>
                      </div>
                    </form>
                  ) : <p className="gd-card-sub">{monitorUrl || 'No external app URL configured.'}</p>}
                  {monitorStatus && <p className="gd-status-note" role="status">{monitorStatus}</p>}
                  <details className="gd-details" style={{ marginTop: '0.9rem' }}>
                    <summary>Push Real-Time Metrics or Logs from Any App (cURL / Python / Node.js / Log File)</summary>
                    <p className="gd-card-sub" style={{ margin: '0.45rem 0' }}>
                      Any application can POST arbitrary JSON metrics or plain-text logs to <code>http://127.0.0.1:8091/api/universal-ingest</code>. Tier 1 auto-extracts metrics, scrubs all secrets locally, and streams only approved metadata to SaaS.
                    </p>
                    <pre style={{ background: 'rgba(15,23,42,0.06)', padding: '0.75rem', borderRadius: '8px', overflowX: 'auto', fontSize: '0.8rem' }}>{`# 1. Push JSON metrics from ANY app (cURL / Python / Node.js / Java / Go):
curl -X POST http://127.0.0.1:8091/api/universal-ingest \\
  -H "Content-Type: application/json" \\
  -d '{"app":"checkout-api","cpu":42.5,"memory":68,"latency_ms":145,"status_code":200,"api_key":"sk-live-secret"}'

# 2. Tail ANY existing app's .log file without changing its code:
python watch_app.py --log path/to/your-app.log --source checkout-api`}</pre>
                  </details>
                </section>

                <section className="gd-card">
                  <div className="gd-card-head">
                    <div>
                      <h2>Health State Transition History (UTC)</h2>
                      <p className="gd-card-sub">
                        Every collector and signal health state change recorded with UTC timestamp and reason.
                      </p>
                    </div>
                  </div>
                  {!(fleet?.transitions && fleet.transitions.length > 0) ? (
                    <p className="gd-card-sub">No state transitions recorded yet.</p>
                  ) : (
                    <ul className="gd-row-list">
                      {fleet.transitions.map((tr) => (
                        <li key={tr.id}>
                          <div>
                            <strong>{tr.entity}</strong>
                            <span className="gd-row-note">
                              {tr.previous_state ? `${tr.previous_state} → ${tr.new_state}` : `Initialized as ${tr.new_state}`}
                              {' · '}{tr.reason}
                            </span>
                          </div>
                          <span className="gd-badge" data-state={tr.new_state}>
                            {tr.new_state}
                          </span>
                          <span className="gd-signal-time">
                            {new Date(tr.transitioned_at).toISOString().replace('.000Z', 'Z')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}

            {/* ── INCIDENTS VIEW ────────────────────────────────────────── */}
            {activePage === 'incidents' && (
              <div className="gd-stack">
                {fleet?.aiops && (
                  <section className="gd-card">
                    <div className="gd-card-head">
                      <div>
                        <h2>AIOps Intelligence Engine</h2>
                        <p className="gd-card-sub">
                          {fleet.aiops.engine} · No black-box hallucinations — every anomaly is mathematically traceable to live metadata.
                        </p>
                      </div>
                      <span
                        className="gd-badge"
                        data-state={fleet.aiops.active_anomalies > 0 ? 'Fair' : 'Excellent'}
                      >
                        {fleet.aiops.active_anomalies > 0
                          ? `${fleet.aiops.active_anomalies} Active Anomaly`
                          : 'Active · All Nominal'}
                      </span>
                    </div>
                    <div className="gd-signal-grid" style={{ marginTop: '0.75rem' }}>
                      <article className="gd-signal-tile">
                        <div className="gd-signal-top"><strong>Learned Baselines</strong></div>
                        <div className="gd-signal-val">
                          {fleet.aiops.calibrated_signals} / {fleet.aiops.statistical_signals}
                        </div>
                        <p className="gd-signal-note">
                          Rolling {fleet.aiops.window_size}-window Median/MAD ({fleet.aiops.warmup_samples} warmup)
                        </p>
                      </article>
                      <article className="gd-signal-tile">
                        <div className="gd-signal-top"><strong>Anomaly Sensitivity</strong></div>
                        <div className="gd-signal-val">&gt; {fleet.aiops.z_threshold}σ</div>
                        <p className="gd-signal-note">
                          Noise filter: {fleet.aiops.confirmation_readings} sustained readings required
                        </p>
                      </article>
                      <article className="gd-signal-tile">
                        <div className="gd-signal-top"><strong>Event Correlation</strong></div>
                        <div className="gd-signal-val">{fleet.aiops.correlation_window_s}s Window</div>
                        <p className="gd-signal-note">
                          Groups related &amp; dependent signals into one root-cause incident
                        </p>
                      </article>
                      <article className="gd-signal-tile">
                        <div className="gd-signal-top"><strong>Correlated Incidents</strong></div>
                        <div className="gd-signal-val">{fleet.aiops.correlated_incidents}</div>
                        <p className="gd-signal-note">
                          {fleet.aiops.grouped_evidence > 0
                            ? `${fleet.aiops.grouped_evidence} alerts merged via correlation`
                            : 'Watching live signals in real time'}
                        </p>
                      </article>
                    </div>
                    {metrics.some((m) => m.aiops?.mode === 'statistical') && (
                      <details className="gd-details" open style={{ marginTop: '0.75rem' }}>
                        <summary>Live Signal Baseline &amp; Deviation Scores (Real-Time AIOps Math)</summary>
                        <ul className="gd-row-list">
                          {metrics
                            .filter((m) => m.aiops?.mode === 'statistical')
                            .map((m) => (
                              <li key={`aiops-${m.source_id}-${m.metric}`}>
                                <div>
                                  <strong>{m.source_name ? m.source_name + ' · ' : ''}{metricLabel(m.metric)}</strong>
                                  <span className="gd-row-note">
                                    {m.aiops?.calibrated && m.aiops.baseline !== null && m.aiops.expected_range
                                      ? `Median baseline ${describeMetric(m.metric, m.aiops.baseline)} · Expected ${describeMetric(m.metric, m.aiops.expected_range[0])} to ${describeMetric(m.metric, m.aiops.expected_range[1])}`
                                      : `Warming up baseline (${m.aiops?.samples ?? 0}/${m.aiops?.warmup_target ?? 15} samples)`}
                                  </span>
                                </div>
                                <span className="gd-measurement">
                                  {describeMetric(m.metric, m.value)}
                                </span>
                                <span className="gd-badge" data-state={m.state}>
                                  {m.aiops?.calibrated && m.aiops.z_score !== null
                                    ? `${m.aiops.z_score}σ / ${m.aiops.z_threshold}σ`
                                    : 'Learning'}
                                </span>
                              </li>
                            ))}
                        </ul>
                      </details>
                    )}
                  </section>
                )}

                <div className="gd-filter-pills" role="group" aria-label="Filter incidents">
                  {(
                    [
                      ['all', 'All incidents'],
                      ['network', 'Network & availability'],
                      ['system', 'System usage'],
                      ['sign-in', 'Sign-ins'],
                    ] as const
                  ).map(([val, text]) => (
                    <button
                      key={val}
                      type="button"
                      className={`gd-filter-btn${incidentFilter === val ? ' is-active' : ''}`}
                      onClick={() => setIncidentFilter(val)}
                    >
                      {text}
                    </button>
                  ))}
                </div>

                {filteredIncidents.length === 0 ? (
                  <div className="gd-card gd-empty-card">
                    <p>
                      {incidentFilter === 'all'
                        ? 'No recent incidents to review. Gitmas will surface correlated anomalies here.'
                        : 'No recent incidents in this category.'}
                    </p>
                  </div>
                ) : (
                  <div className="gd-stack">
                    {filteredIncidents.map((inc, idx) => (
                      <article key={`${inc.event_at}-${idx}`} className="gd-card gd-incident-card">
                        <div className="gd-incident-head">
                          <div>
                            <h2>{incidentTitle(inc)}</h2>
                            <p className="gd-card-sub">
                              First observed {formatTime(inc.started_at ?? inc.event_at, timeZone)} · Confirmed {formatTime(inc.confirmed_at ?? inc.event_at, timeZone)}
                            </p>
                          </div>
                          <span className="gd-badge" data-state="Fair">
                            {inc.recovered_at ? 'Recovered ' + formatTime(inc.recovered_at, timeZone) : 'Open'}
                          </span>
                        </div>

                        <div className="gd-advice-box">
                          <strong>Recommended Action</strong>
                          {inc.hypothesis && <p>{inc.hypothesis}</p>}
                          <p>{incidentAdvice(inc)}</p>
                        </div>

                        {(() => {
                          const incKey = inc.incident_key ?? `${inc.lead_metric ?? inc.evidence[0]?.metric ?? 'rtt_ms'}:${inc.event_at}`;
                          const latestAudit = remediations.find((r) => r.incident_key === incKey);
                          const canRemediate = preferences?.role === 'admin' || preferences?.role === 'operator';
                          return (
                            <div className="gd-advice-box" style={{ marginTop: '0.75rem' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <strong>Safe Remediation Simulation (Autonomous Ops Preview)</strong>
                                <span className="gd-badge" data-state={latestAudit?.status === 'approved' ? 'Excellent' : 'Good'}>
                                  {latestAudit?.status === 'approved'
                                    ? 'Approved & Simulated'
                                    : latestAudit?.status === 'rolled_back'
                                      ? 'Rolled Back'
                                      : 'Policy Checked · Human Approval Required'}
                                </span>
                              </div>
                              <p style={{ margin: '0.35rem 0 0.2rem' }}>
                                <strong>Proposed Action:</strong> {inc.remediation_title ?? 'Simulate safe policy-bounded remediation'}
                              </p>
                              <p className="gd-card-sub" style={{ margin: '0.15rem 0' }}>
                                <strong>Policy Check:</strong> {inc.policy_check ?? 'Policy passed: Reversible simulation only.'}
                              </p>
                              <p className="gd-card-sub" style={{ margin: '0.15rem 0 0.6rem' }}>
                                <strong>Rollback Plan:</strong> {inc.rollback_plan ?? 'Revert simulated configuration state.'}
                              </p>
                              {canRemediate && (
                                <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                                  {latestAudit?.status !== 'approved' ? (
                                    <button
                                      type="button"
                                      className="gd-cta-pill gd-glow-btn"
                                      onPointerMove={trackGlow}
                                      disabled={remediationBusy === incKey}
                                      onClick={() => handleApproveRemediation(inc)}
                                    >
                                      <span className="gd-btn-inner">
                                        {remediationBusy === incKey ? 'Approving…' : 'Approve & Simulate Action'}
                                      </span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="gd-ghost-pill gd-glow-btn"
                                      onPointerMove={trackGlow}
                                      disabled={remediationBusy === latestAudit.id}
                                      onClick={() => handleRollbackRemediation(latestAudit.id)}
                                    >
                                      <span className="gd-btn-inner">
                                        {remediationBusy === latestAudit.id ? 'Rolling back…' : 'Rollback Simulation'}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        <details className="gd-details">
                          <summary>
                            {inc.evidence.length > 1
                              ? 'Why these readings are grouped'
                              : 'See underlying evidence'}
                          </summary>
                          {inc.evidence.length > 1 && (
                            <p className="gd-card-sub">
                              {inc.reason}
                            </p>
                          )}
                          <ul className="gd-row-list">
                            {inc.evidence.map((ev) => (
                              <li key={`${ev.source_id}-${ev.metric}-${ev.event_at}`}>
                                <div>
                                  <strong>{ev.source_name ? ev.source_name + ' · ' : ''}{metricLabel(ev.metric)}</strong>
                                  <span className="gd-row-note">
                                    {ev.expected_range
                                      ? 'Expected range ' + ev.expected_range.map(value => describeMetric(ev.metric, value)).join(' to ')
                                      : (REASONS[ev.reason] ?? ev.reason)}
                                    {ev.z_score != null ? ` · Deviation ${ev.z_score}σ (limit 3.5σ)` : ''}
                                    {' · ' + formatTime(ev.event_at, timeZone)}
                                  </span>
                                </div>
                                <span className="gd-measurement">{describeMetric(ev.metric, ev.value)}</span>
                                {ev.payload_id && <button className="gd-ghost-pill" onClick={() => {
                                  navigate('sharing');
                                  setReportInput(ev.payload_id!);
                                  void openReport(ev.payload_id!);
                                }}>View source report</button>}
                              </li>
                            ))}
                          </ul>
                        </details>
                      </article>
                    ))}
                  </div>
                )}

                {remediationStatus && (
                  <p className="gd-status-note" role="status">{remediationStatus}</p>
                )}

                <section className="gd-card">
                  <div className="gd-card-head">
                    <div>
                      <h2>Remediation Audit Trail</h2>
                      <p className="gd-card-sub">
                        Immutable record of policy checks, human approvals, simulated actions, and rollbacks.
                      </p>
                    </div>
                  </div>
                  {remediations.length === 0 ? (
                    <p className="gd-card-sub">No remediation actions approved yet. Approve a proposed action above to test policy safeguards and rollback.</p>
                  ) : (
                    <ul className="gd-row-list">
                      {remediations.map((rem) => (
                        <li key={rem.id}>
                          <div>
                            <strong>{rem.action_title}</strong>
                            <span className="gd-row-note">
                              By {rem.actor} · {formatTime(rem.created_at, timeZone)} · {rem.policy_check}
                            </span>
                            <span className="gd-row-note">
                              Rollback plan: {rem.rollback_plan}
                            </span>
                          </div>
                          <span className="gd-badge" data-state={rem.status === 'approved' ? 'Excellent' : 'Fair'}>
                            {rem.status === 'approved' ? 'Approved' : 'Rolled back'}
                          </span>
                          {rem.status === 'approved' && (preferences?.role === 'admin' || preferences?.role === 'operator') && (
                            <button
                              type="button"
                              className="gd-ghost-pill"
                              disabled={remediationBusy === rem.id}
                              onClick={() => handleRollbackRemediation(rem.id)}
                            >
                              Rollback
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}

            {/* ── DATA SHARING VIEW ─────────────────────────────────────── */}
            {activePage === 'sharing' && (
              <div className="gd-stack">
                <section className="gd-card gd-privacy-banner">
                  <div>
                    <h2>Internal Data Residency &amp; Egress Policy</h2>
                    <p className="gd-card-sub">
                      Raw logs, hostnames, and authentication records remain confined to internal infrastructure.
                      Only approved numeric summaries and HMAC-pseudonymized identifiers are transmitted to this console.
                    </p>
                  </div>
                  {showProofLink && (
                    <a
                      className="gd-cta-pill gd-glow-btn"
                      href="http://127.0.0.1:8091/"
                      target="_blank"
                      rel="noopener noreferrer"
                      onPointerMove={trackGlow}
                    >
                      <span className="gd-btn-inner">Egress Verification Panel</span>
                    </a>
                  )}
                </section>

                <div className="gd-sharing-grid">
                  <section className="gd-card">
                    <div className="gd-card-head">
                      <h2>Recently Received Reports</h2>
                      <button
                        type="button"
                        className="gd-ghost-pill gd-glow-btn"
                        onPointerMove={trackGlow}
                        disabled={loadingReports}
                        onClick={refreshReports}
                      >
                        <span className="gd-btn-inner">
                          {loadingReports ? 'Loading…' : 'Refresh'}
                        </span>
                      </button>
                    </div>
                    {reportsState && <p className="gd-card-sub">{reportsState}</p>}
                    <ul className="gd-row-list">
                      {reports.map((rep) => (
                        <li key={rep.payload_id}>
                          <div>
                            <strong>{formatTime(rep.received_at, timeZone)}</strong>
                            <span className="gd-row-note gd-mono">{rep.payload_id}</span>
                          </div>
                          <button
                            type="button"
                            className="gd-ghost-pill gd-glow-btn"
                            onPointerMove={trackGlow}
                            onClick={() => {
                              setReportInput(rep.payload_id);
                              openReport(rep.payload_id);
                            }}
                          >
                            <span className="gd-btn-inner">Inspect</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>

                  <section className="gd-card">
                    <h2>Find &amp; Verify a Report</h2>
                    <form
                      className="gd-field-stack"
                      onSubmit={(e) => {
                        e.preventDefault();
                        openReport(reportInput);
                      }}
                    >
                      <label htmlFor="report-id">Report reference (UUID)</label>
                      <div className="gd-inline-input">
                        <input
                          id="report-id"
                          value={reportInput}
                          onChange={(e) => setReportInput(e.target.value)}
                          maxLength={36}
                          required
                          placeholder="Paste a payload UUID"
                        />
                        <button
                          type="submit"
                          className="gd-cta-pill gd-glow-btn"
                          onPointerMove={trackGlow}
                        >
                          <span className="gd-btn-inner">Verify</span>
                        </button>
                      </div>
                    </form>

                    {reportError && (
                      <div className="gd-alert-banner" role="alert">
                        {reportError}
                      </div>
                    )}

                    {selectedReport && (
                      <div className="gd-report-detail">
                        <h3>Report details</h3>
                        <p className="gd-card-sub">
                          Received {formatTime(selectedReport.received_at, timeZone)}
                        </p>
                        <ul className="gd-row-list">
                          {selectedReport.signals.map((sig, i) => (
                            <li key={`${sig.metric}-${i}`}>
                              <strong>{metricLabel(sig.metric)}</strong>
                              <span className="gd-measurement">
                                {describeMetric(sig.metric, sig.value)}
                              </span>
                            </li>
                          ))}
                        </ul>
                        <details className="gd-details" open>
                          <summary>SHA-256 Verification Details</summary>
                          <dl className="gd-kv">
                            <dt>Report reference</dt>
                            <dd className="gd-mono">{selectedReport.payload_id}</dd>
                            <dt>Verification code (SHA-256)</dt>
                            <dd className="gd-mono">{selectedReport.sha256}</dd>
                          </dl>
                        </details>
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {/* ── SETTINGS VIEW ─────────────────────────────────────────── */}
            {activePage === 'settings' && (
              <div className="gd-settings-grid">
                <section className="gd-card">
                  <h2>Workspace Preferences</h2>
                  <p className="gd-card-sub">
                    Configuration changes apply across all authorized operators in this tenant workspace.
                  </p>
                  <form className="gd-field-stack" onSubmit={handleSavePreferences}>
                    <label htmlFor="workspace-input">Workspace name</label>
                    <input
                      id="workspace-input"
                      value={wsNameInput}
                      onChange={(e) => setWsNameInput(e.target.value)}
                      maxLength={60}
                      required
                      disabled={!mayEdit}
                    />

                    <label htmlFor="time-zone">Display time zone</label>
                    <select
                      id="time-zone"
                      value={wsTzInput}
                      onChange={(e) =>
                        setWsTzInput(e.target.value as WorkspacePreferences['time_zone'])
                      }
                      disabled={!mayEdit}
                    >
                      <option value="local">Local workstation time</option>
                      <option value="UTC">Coordinated Universal Time (UTC)</option>
                      <option value="Asia/Kolkata">India (Asia/Kolkata)</option>
                      <option value="Europe/London">London (Europe/London)</option>
                      <option value="America/New_York">New York (America/New_York)</option>
                    </select>

                    {mayEdit && (
                      <button
                        type="submit"
                        className="gd-cta-pill gd-glow-btn"
                        onPointerMove={trackGlow}
                        disabled={savingPrefs}
                      >
                        <span className="gd-btn-inner">
                          {savingPrefs ? 'Saving…' : 'Save settings'}
                        </span>
                      </button>
                    )}
                    {saveStatus && (
                      <p className="gd-status-note" role="status">
                        {saveStatus}
                      </p>
                    )}
                  </form>
                </section>

                <div className="gd-right-stack">
                  <section className="gd-card">
                    <h2>Operator Access Profile</h2>
                    <dl className="gd-kv">
                      <dt>Signed in as</dt>
                      <dd>{preferences?.account ?? '—'}</dd>
                      <dt>Assigned role</dt>
                      <dd>{ROLE_LABELS[preferences?.role ?? ''] ?? '—'}</dd>
                      <dt>Assigned data region</dt>
                      <dd>{collector?.region ?? 'ap-south-1'} (Residency locked)</dd>
                    </dl>
                    <p className="gd-card-sub">
                      {mayEdit
                        ? 'Authorized to audit telemetry reports and modify workspace configuration.'
                        : 'Authorized for read-only telemetry inspection and incident review.'}
                    </p>
                  </section>

                  <section className="gd-card">
                    <h2>Health &amp; Anomaly Thresholds</h2>
                    <p className="gd-card-sub">
                      Configure deviation sensitivity, failed sign-in limits, and collector offline timers per tenant.
                    </p>
                    {thresholds ? (
                      <form className="gd-field-stack" onSubmit={handleSaveThresholds}>
                        <label htmlFor="th-rtt">Latency deviation minimum (ms)</label>
                        <input
                          id="th-rtt"
                          type="number"
                          min={1}
                          max={5000}
                          step={1}
                          value={thresholds.rtt_ms}
                          onChange={(e) => setThresholds({ ...thresholds, rtt_ms: Number(e.target.value) })}
                          disabled={!mayEdit}
                        />
                        <label htmlFor="th-cpu">CPU / Memory / Disk deviation minimum (%)</label>
                        <input
                          id="th-cpu"
                          type="number"
                          min={1}
                          max={90}
                          step={1}
                          value={thresholds.cpu_pct}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setThresholds({ ...thresholds, cpu_pct: v, memory_pct: v, disk_pct: v });
                          }}
                          disabled={!mayEdit}
                        />
                        <label htmlFor="th-auth">Failed sign-ins alert threshold (per 30s)</label>
                        <input
                          id="th-auth"
                          type="number"
                          min={1}
                          max={1000}
                          step={1}
                          value={thresholds.auth_failures_30s}
                          onChange={(e) => setThresholds({ ...thresholds, auth_failures_30s: Number(e.target.value) })}
                          disabled={!mayEdit}
                        />
                        <label htmlFor="th-fair">Collector Fair timeout (seconds)</label>
                        <input
                          id="th-fair"
                          type="number"
                          min={10}
                          max={300}
                          step={1}
                          value={thresholds.collector_fair_s}
                          onChange={(e) => setThresholds({ ...thresholds, collector_fair_s: Number(e.target.value) })}
                          disabled={!mayEdit}
                        />
                        <label htmlFor="th-poor">Collector Poor timeout (seconds)</label>
                        <input
                          id="th-poor"
                          type="number"
                          min={15}
                          max={600}
                          step={1}
                          value={thresholds.collector_poor_s}
                          onChange={(e) => setThresholds({ ...thresholds, collector_poor_s: Number(e.target.value) })}
                          disabled={!mayEdit}
                        />
                        {mayEdit && (
                          <button
                            type="submit"
                            className="gd-cta-pill gd-glow-btn"
                            onPointerMove={trackGlow}
                            disabled={savingThresholds}
                          >
                            <span className="gd-btn-inner">
                              {savingThresholds ? 'Saving…' : 'Save thresholds'}
                            </span>
                          </button>
                        )}
                        {thresholdStatus && <p className="gd-status-note" role="status">{thresholdStatus}</p>}
                      </form>
                    ) : (
                      <p className="gd-card-sub">Loading thresholds…</p>
                    )}
                  </section>

                  {preferences?.manage_team && (
                    <section className="gd-card">
                      <h2 id="team-heading" tabIndex={-1}>Team access</h2>
                      <p className="gd-card-sub">
                        Provision tenant access using the directory subject UUID issued by the identity provider.
                      </p>
                      <form className="gd-field-stack" onSubmit={handleAddTeamMember}>
                        <label htmlFor="team-id">Account ID (UUID)</label>
                        <input
                          id="team-id"
                          value={teamId}
                          onChange={(e) => setTeamId(e.target.value)}
                          maxLength={36}
                          required
                          placeholder="Paste the account ID"
                        />
                        <label htmlFor="team-name">Display name</label>
                        <input
                          id="team-name"
                          value={teamName}
                          onChange={(e) => setTeamName(e.target.value)}
                          maxLength={120}
                          required
                        />
                        <label htmlFor="team-role">Access level</label>
                        <select
                          id="team-role"
                          value={teamRole}
                          onChange={(e) =>
                            setTeamRole(e.target.value as 'viewer' | 'operator' | 'admin')
                          }
                        >
                          <option value="viewer">Viewer</option>
                          <option value="operator">Operator</option>
                          <option value="admin">Admin</option>
                        </select>
                        <button
                          type="submit"
                          className="gd-cta-pill gd-glow-btn"
                          onPointerMove={trackGlow}
                          disabled={teamBusy}
                        >
                          <span className="gd-btn-inner">Add to workspace</span>
                        </button>
                      </form>
                      {teamStatus && (
                        <p className="gd-status-note" role="status">
                          {teamStatus}
                        </p>
                      )}
                      <ul className="gd-row-list">
                        {teamMembers.map((m) => (
                          <li key={m.subject_id}>
                            <div>
                              <strong>{m.display_name}</strong>
                              <span className="gd-row-note">
                                {ROLE_LABELS[m.role]}
                                {m.self ? ' · Your account' : ''}
                              </span>
                            </div>
                            {!m.self && (
                              <button
                                type="button"
                                className="gd-ghost-pill gd-glow-btn"
                                onPointerMove={trackGlow}
                                onClick={() => handleRemoveMember(m)}
                              >
                                <span className="gd-btn-inner">Remove</span>
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
