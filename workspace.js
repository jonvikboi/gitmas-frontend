const element = id => document.getElementById(id);
const views = {
  overview: ['Overview', 'See how your systems are doing and what needs attention.'],
  systems: ['Systems', 'Check whether monitoring is connected and review the latest readings.'],
  incidents: ['Incidents', 'See what changed, why it matters, and what to check first.'],
  sharing: ['Data sharing', 'Review the summaries Gitmas received from your environment.'],
  settings: ['Settings', 'Manage how your workspace is named and how times are shown.'],
};
const labels = {
  rtt_ms: 'Network response time',
  tcp_connect_ms: 'Connection time to Gitmas',
  app_http_ms: 'App response time',
  app_up: 'App availability',
  cpu_pct: 'Processor usage',
  memory_pct: 'Memory usage',
  disk_pct: 'Storage usage',
  bandwidth_bps: 'Network traffic',
  packet_loss_pct: 'Data lost in transit',
  reachable: 'Network connection',
  service_up: 'Service availability',
  docker_service_up: 'Docker container',
  auth_failures_30s: 'Failed sign-ins',
};
const actions = {
  rtt_ms: 'Check whether other devices on the same network are also slow.',
  tcp_connect_ms: 'Check the connection to Gitmas from another device on the same network.',
  app_http_ms: 'Try opening the app from a computer on the same Wi-Fi.',
  app_up: 'Check that the app is running on the Windows laptop and the laptop is on Wi-Fi.',
  packet_loss_pct: 'Ask your network team to check the connection for errors.',
  cpu_pct: 'Check which apps are using the most processing power.',
  memory_pct: 'Check which apps are using the most memory and whether usage keeps rising.',
  disk_pct: 'Check which files are taking up the most space.',
  bandwidth_bps: 'Check whether backups, downloads, or other large transfers are running.',
  reachable: 'Check whether the monitored device is on and connected.',
  service_up: 'Try opening the service from inside your organization.',
  docker_service_up: 'Check whether the container was stopped intentionally. Restart it if it should be running.',
  auth_failures_30s: 'Ask your security team to review recent failed sign-ins in your local records.',
};
const reasons = {
  'Availability check failed': 'The system did not respond to its latest check.',
  'Docker reported that the container stopped': 'Docker reported a stop event for the monitored container.',
  'At least five failed sign-ins in 30 seconds': 'Five or more sign-ins failed in 30 seconds.',
  'Outside the recent median and expected variation': 'The reading changed more than it usually does.',
  'Within the recent baseline': 'The reading is within its usual range.',
  'Within operating limits': 'The reading is within its expected limits.',
  'Baseline warming up': 'Gitmas is still learning what is normal here.',
  'Watching for a sustained change': 'One or two unusual readings. Gitmas is watching for a lasting change.',
  'Waiting for three normal readings': 'Readings are improving. Gitmas is checking that they stay normal.',
  'Metric data is stale': 'Gitmas has not received a recent reading.',
};
const healthLabels = {Excellent: 'Healthy', Good: 'Learning', Fair: 'Needs attention', Poor: 'Unavailable'};
const network = new Set(['rtt_ms', 'tcp_connect_ms', 'packet_loss_pct', 'reachable', 'service_up', 'app_up', 'app_http_ms', 'docker_service_up']);
const label = metric => labels[metric] ?? 'System reading';
const number = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2});
let preferences;
let fleet;
let readings = [];
let activePage;
let currentReportRequest = 0;
let refreshInProgress = false;
let incidentSnapshot = '';
let monitoredUrl;

function amLocal() {
  return ['localhost', '127.0.0.1'].includes(location.hostname);
}

function time(value, options = {dateStyle: 'medium', timeStyle: 'medium'}) {
  if (!value) return '—';
  const timeZone = preferences?.time_zone;
  const format = timeZone && timeZone !== 'local' ? {...options, timeZone} : options;
  return new Intl.DateTimeFormat(undefined, format).format(new Date(value));
}

function describe(metric, value) {
  if (metric === 'docker_service_up') return value ? 'Last reported running' : 'Last reported stopped';
  if (metric === 'reachable') return value ? 'Connected' : 'Unreachable';
  if (metric === 'service_up' || metric === 'app_up') return value ? 'Responding' : 'No response';
  if (metric === 'bandwidth_bps') {
    return value >= 1e6 ? number.format(value / 1e6) + ' Mb/s' : number.format(value / 1e3) + ' kb/s';
  }
  if (metric === 'auth_failures_30s') return number.format(value) + ' in 30 seconds';
  const unit = metric.endsWith('_pct') ? '%' : metric.endsWith('_ms') ? ' ms' : '';
  return number.format(value) + unit;
}

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function setText(id, text) {
  element(id).textContent = text;
}

async function request(path, options) {
  const response = await fetch(path, {cache: 'no-store', ...options});
  if (response.status === 401) location.replace('/login');
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

function typeOf(incident) {
  if (incident.evidence.some(item => item.metric === 'auth_failures_30s')) return 'sign-in';
  if (incident.evidence.some(item => network.has(item.metric))) return 'network';
  return 'system';
}

function titleOf(incident) {
  const metric = incident.evidence[0]?.metric;
  if (typeOf(incident) === 'sign-in') return 'Several sign-ins failed';
  if (incident.evidence.length > 1) return 'Related network and service issues';
  if (metric === 'service_up') return 'A service stopped responding';
  if (metric === 'docker_service_up') return 'A Docker container stopped';
  if (metric === 'app_up') return 'The monitored app stopped responding';
  if (metric === 'reachable') return 'A system could not be reached';
  return label(metric) + ' changed unexpectedly';
}

function incidentAdvice(incident) {
  return actions[incident.lead_metric] ?? 'Review the affected system’s latest readings.';
}

function makeRow(name, value, note) {
  const row = node('li');
  const left = node('div');
  left.append(node('strong', name));
  if (note) left.append(node('span', note, 'row-note'));
  row.append(left, node('span', value, 'measurement'));
  return row;
}

function renderSystems(collector, metrics) {
  const connection = element('system-health');
  connection.textContent = connectionLabel(collector);
  connection.dataset.state = collector.state;
  setText('system-check-in', collector.last_seen ? 'Last check-in ' + time(collector.last_seen) : 'No check-in has been received.');
  setText('systems-note', metrics.some(row => row.reason === 'Metric data is stale')
    ? 'Some readings are out of date. Check whether the monitored source is still sending data.'
    : metrics.length ? 'Shows the latest source in this workspace.' : 'No recent readings to show.');
  renderMonitoredApp(metrics);
  const list = element('signals');
  list.replaceChildren(...metrics.map(row => {
    if (row.metric === 'docker_service_up') {
      const item = makeRow(label(row.metric), '', 'Docker event: ' + time(row.event_at));
      const badge = node('span', row.value ? 'Running' : 'Stopped', 'health');
      badge.dataset.state = row.state;
      item.lastChild.replaceWith(badge);
      return item;
    }
    const name = row.source_name ? row.source_name + ' · ' + label(row.metric) : label(row.metric);
    const item = makeRow(name, describe(row.metric, row.value), reasons[row.reason] ?? row.reason);
    const badge = node('span', healthLabels[row.state], 'health');
    badge.dataset.state = row.state;
    item.lastChild.append(document.createElement('br'), badge);
    return item;
  }));
}

function renderMonitoredApp(metrics) {
  const status = metrics.find(row => row.metric === 'app_up');
  const latency = metrics.find(row => row.metric === 'app_http_ms' && row.event_at === status?.event_at);
  let message = 'Waiting for monitoring settings.';
  if (monitoredUrl === null) message = 'No app is selected.';
  else if (monitoredUrl && !status) message = 'Waiting for the first live check.';
  else if (status?.reason === 'Metric data is stale') message = 'The last app check is out of date.';
  else if (status) message = status.value
    ? 'App responding' + (latency ? ' in ' + describe(latency.metric, latency.value) : '') + '.'
    : 'App unreachable or returning an error.';
  setText('app-status', message);
}

async function loadMonitoredApp() {
  try {
    const {url} = await request('/api/monitor');
    monitoredUrl = url;
    element('app-monitor-url').value = url ?? '';
    element('app-monitor-form').hidden = preferences?.role !== 'admin';
    renderMonitoredApp(fleet?.metrics ?? []);
  } catch {
    setText('app-status', 'Could not load the monitored app settings.');
  }
}

element('app-monitor-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const {url} = await request('/api/monitor', {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({url: element('app-monitor-url').value.trim() || null}),
    });
    monitoredUrl = url;
    setText('app-monitor-result', url ? 'Saved. Gitmas will check this app in live mode.' : 'App monitoring turned off.');
    renderMonitoredApp([]);
    refresh();
  } catch (error) {
    setText('app-monitor-result', error.message === '422'
      ? 'Use the laptop’s address on the configured Wi-Fi network, with :8787/health.'
      : 'Could not save the app address. Try again.');
  } finally {
    button.disabled = false;
  }
});

function renderIncidents(filterChanged = false) {
  if (!fleet) return;
  const filter = element('incident-filter').value;
  const incidents = fleet.incidents.filter(item => filter === 'all' || typeOf(item) === filter);
  const host = element('incident-list');
  const snapshot = JSON.stringify([filter, preferences?.time_zone, incidents]);
  if (incidentSnapshot === snapshot || (!filterChanged && host.contains(document.activeElement))) return;
  incidentSnapshot = snapshot;
  const expanded = new Set([...host.querySelectorAll('details[open]')].map(item => item.dataset.key));
  if (!incidents.length) {
    host.replaceChildren(node('p', filter === 'all' ? 'No recent incidents to review.' : 'No recent incidents in this category.', 'card muted'));
    return;
  }
  host.replaceChildren(...incidents.map(incident => {
    const card = node('article', undefined, 'card');
    const evidence = incident.evidence;
    const detail = node('details');
    detail.dataset.key = JSON.stringify(evidence.map(item => [item.source_id, item.metric]));
    detail.open = expanded.has(detail.dataset.key);
    const readingsList = node('ul', undefined, 'row-list');
    readingsList.append(...evidence.map(item => {
      const name = item.source_name ? item.source_name + ' · ' + label(item.metric) : label(item.metric);
      const range = item.expected_range?.map(value => describe(item.metric, value)).join(' to ');
      const explanation = range ? 'Expected range ' + range : (reasons[item.reason] ?? item.reason);
      const row = makeRow(name, describe(item.metric, item.value), explanation + ' · ' + time(item.event_at));
      const link = node('a', 'View source report', 'row-note');
      link.href = '#sharing?report=' + encodeURIComponent(item.payload_id);
      row.firstChild.append(link);
      return row;
    }));
    if (evidence.length > 1) {
      detail.append(node('summary', 'Why these readings are grouped'),
        node('p', incident.reason), readingsList);
    } else {
      detail.append(node('summary', 'See the readings'), readingsList);
    }
    const next = node('p');
    next.append(node('strong', 'What to check first'), node('br'), document.createTextNode(incidentAdvice(incident)));
    const status = incident.recovered_at ? 'Recovered ' + time(incident.recovered_at) : 'Open';
    const timing = 'First observed ' + time(incident.started_at) + ' · Confirmed ' + time(incident.confirmed_at);
    card.append(node('h2', titleOf(incident)), node('p', status, 'incident-meta'), node('p', timing, 'incident-meta'));
    if (incident.hypothesis) card.append(node('p', incident.hypothesis));
    card.append(next, detail);
    return card;
  }));
}

function connectionLabel(collector) {
  if (!collector.last_seen) return 'Awaiting first check-in';
  if (collector.state === 'Poor') return 'Stopped checking in';
  if (collector.state === 'Fair') return 'Check-in delayed';
  return 'Connected';
}

function renderOverview(collector, metrics, incidents) {
  setText('summary-connection', connectionLabel(collector));
  setText('summary-check-in', collector.last_seen ? 'Last check-in ' + time(collector.last_seen, {timeStyle: 'short'}) : 'No check-in yet');
  const readingsToCheck = metrics.filter(row => ['Fair', 'Poor'].includes(row.state)).length;
  setText('summary-signals', metrics.length ? String(readingsToCheck) : '—');
  setText('summary-incidents', String(incidents.length));
  const next = element('next-action');
  let text = 'No recent incidents. Gitmas will show unusual changes here.';
  let href = '#incidents';
  let linkText = 'View incidents';
  if (collector.state !== 'Excellent') {
    text = 'Check the monitoring connection. Recent readings may be delayed.';
    href = '#systems';
    linkText = 'Open systems';
  } else if (incidents.length) {
    text = readingsToCheck
      ? titleOf(incidents[0]) + '. ' + incidentAdvice(incidents[0])
      : 'No current readings need attention. Most recent incident: ' + titleOf(incidents[0]) + '.';
  } else if (readingsToCheck) {
    text = 'One or more readings need a closer look.';
    href = '#systems';
    linkText = 'Review system readings';
  } else if (!metrics.length) {
    text = 'Monitoring is connected. Waiting for the first readings.';
  }
  const link = node('a', linkText);
  link.href = href;
  if (next.contains(document.activeElement)) return;
  next.replaceChildren(node('p', text), link);
}

function renderChart() {
  const canvas = element('chart');
  canvas.hidden = !readings.length;
  if (!readings.length) {
    setText('latest', '—');
    setText('chart-caption', 'Waiting for connection readings.');
    setText('chart-range', '');
    return;
  }
  const latest = readings.at(-1);
  setText('chart-caption', latest.metric === 'tcp_connect_ms'
    ? 'How long it takes the monitoring service to connect to Gitmas.'
    : 'Connection times from the demo replay.');
  setText('latest', describe(latest.metric, latest.value));
  const times = readings.map(row => Date.parse(row.event_at));
  setText('chart-range', time(times[0], {timeStyle: 'medium'}) + ' – ' + time(times.at(-1), {timeStyle: 'medium'}));
  const ctx = canvas.getContext('2d');
  const max = Math.max(5, ...readings.map(row => row.value)) * 1.15;
  const span = Math.max(1, times.at(-1) - times[0]);
  const plot = readings.map((row, index) => ({
    x: 72 + 705 * (times[index] - times[0]) / span,
    y: 247 - 214 * row.value / max,
  }));
  ctx.clearRect(0, 0, 800, 280);
  ctx.font = '15px system-ui';
  for (let index = 0; index <= 4; index++) {
    const y = 247 - 214 * index / 4;
    ctx.beginPath();
    ctx.strokeStyle = '#dce6e0';
    ctx.moveTo(72, y);
    ctx.lineTo(777, y);
    ctx.stroke();
    ctx.fillStyle = '#52655f';
    ctx.fillText(number.format(max * index / 4) + ' ms', 2, y + 5);
  }
  const gradient = ctx.createLinearGradient(0, 33, 0, 247);
  gradient.addColorStop(0, '#c4ead5');
  gradient.addColorStop(1, '#f0f8f3');
  ctx.beginPath();
  ctx.moveTo(plot[0].x, 247);
  plot.forEach(point => ctx.lineTo(point.x, point.y));
  ctx.lineTo(plot.at(-1).x, 247);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(plot[0].x, plot[0].y);
  plot.slice(1).forEach(point => ctx.lineTo(point.x, point.y));
  ctx.strokeStyle = '#246f57';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(plot.at(-1).x, plot.at(-1).y, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#145f49';
  ctx.fill();
}

function renderFleet() {
  if (!fleet) return;
  const {collector, metrics, incidents} = fleet;
  if (activePage === 'overview') renderOverview(collector, metrics, incidents);
  if (activePage === 'systems') renderSystems(collector, metrics);
  if (activePage === 'incidents') renderIncidents();
}

async function refresh() {
  if (refreshInProgress || !['overview', 'systems', 'incidents'].includes(activePage)) return;
  refreshInProgress = true;
  try {
    const paths = activePage === 'overview' ? ['/api/fleet', '/api/readings'] : ['/api/fleet'];
    const [newFleet, newReadings] = await Promise.all(paths.map(path => request(path)));
    fleet = newFleet;
    if (newReadings) readings = newReadings;
    element('workspace-error').hidden = true;
    renderFleet();
    if (activePage === 'overview') renderChart();
  } catch {
    setText('workspace-error', 'Could not refresh monitoring data. Any readings shown may be out of date.');
    element('workspace-error').hidden = false;
  } finally {
    refreshInProgress = false;
  }
}

async function refreshReports() {
  const refreshButton = element('refresh-reports');
  refreshButton.disabled = true;
  setText('reports-state', 'Loading reports…');
  try {
    const reports = await request('/api/sharing');
    element('report-list').replaceChildren(...reports.map(report => {
      const row = makeRow(time(report.received_at), '', 'Report ' + report.payload_id.slice(0, 8));
      const button = node('button', 'View report', 'button');
      button.type = 'button';
      button.addEventListener('click', () => openReport(report.payload_id));
      row.lastChild.replaceWith(button);
      return row;
    }));
    setText('reports-state', reports.length ? '' : 'No reports have been received.');
  } catch {
    setText('reports-state', 'Could not load the report list. Try refreshing.');
  } finally {
    refreshButton.disabled = false;
  }
}

async function openReport(reference) {
  const requestNumber = ++currentReportRequest;
  element('report-error').hidden = true;
  element('report-content').hidden = true;
  try {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reference)) throw new Error('invalid');
    const report = await request('/api/sharing/' + reference);
    if (requestNumber !== currentReportRequest) return;
    setText('report-reference', report.payload_id);
    setText('report-code', report.sha256);
    setText('report-received', 'Received ' + time(report.received_at));
    element('report-signals').replaceChildren(...report.signals.map(row => makeRow(label(row.metric), describe(row.metric, row.value))));
    element('report-content').hidden = false;
    if (activePage === 'sharing') element('report-title').focus();
  } catch (error) {
    if (requestNumber !== currentReportRequest) return;
    const message = error.message === 'invalid' ? 'Enter a complete report reference.' :
      error.message === '404' ? 'No report with that reference was found in this workspace.' :
      'Could not open the report. Try again.';
    setText('report-error', message);
    element('report-error').hidden = false;
  }
}

function setPreferences(settings) {
  preferences = settings;
  setText('workspace-name', settings.name);
  setText('account-name', settings.account);
  const mayEdit = settings.role === 'admin';
  setText('account-role', {admin: 'Admin', operator: 'Operator', viewer: 'Viewer'}[settings.role]);
  setText('account-access', mayEdit ? 'You can view reports and update workspace preferences.' : 'You can view reports and workspace preferences.');
  element('workspace-input').value = settings.name;
  element('time-zone').value = settings.time_zone;
  element('workspace-input').disabled = !mayEdit;
  element('time-zone').disabled = !mayEdit;
  element('workspace-form').querySelector('button').hidden = !mayEdit;
  element('workspace-form').querySelector('button').disabled = !mayEdit;
  element('team-access').hidden = !settings.manage_team;
  element('team-shortcut').hidden = !settings.manage_team;
  element('local-proof').hidden = !(settings.local_proof_available && amLocal());
}

async function loadPreferences() {
  try {
    setPreferences(await request('/api/workspace'));
    if (activePage === 'systems') loadMonitoredApp();
    renderFleet();
    if (activePage === 'overview') renderChart();
    if (activePage === 'sharing') refreshReports();
    if (activePage === 'settings' && preferences.manage_team) refreshTeam();
    if (location.hash === '#team-access' && preferences.manage_team) element('team-heading').focus();
  } catch {
    setText('save-status', 'Could not load workspace settings. Reload to try again.');
  }
}

element('workspace-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  setText('save-status', 'Saving…');
  try {
    const saved = await request('/api/workspace', {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: element('workspace-input').value.trim(),
        time_zone: element('time-zone').value,
      }),
    });
    setPreferences({...preferences, ...saved});
    setText('save-status', 'Settings saved.');
  } catch (error) {
    setText('save-status', error.message === '422' ? 'Enter a workspace name and choose a time display.' : 'Could not save settings. Try again.');
  } finally {
    button.disabled = false;
  }
});

async function refreshTeam() {
  try {
    const members = await request('/api/team');
    element('team-list').replaceChildren(...members.map(member => {
      const role = {admin: 'Admin', operator: 'Operator', viewer: 'Viewer'}[member.role];
      const row = makeRow(member.display_name, role, member.self ? 'Your account' : '');
      if (!member.self) {
        const remove = node('button', 'Remove access', 'button');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Remove access for ' + member.display_name);
        remove.addEventListener('click', async () => {
          if (!confirm('Remove workspace access for ' + member.display_name + '?')) return;
          remove.disabled = true;
          try {
            await request('/api/team/' + member.subject_id, {method: 'DELETE'});
            setText('team-status', 'Workspace access removed.');
            await refreshTeam();
          } catch {
            setText('team-status', 'Could not remove access. Try again.');
            remove.disabled = false;
          }
        });
        row.append(remove);
      }
      return row;
    }));
  } catch {
    setText('team-status', 'Could not load team access.');
  }
}

element('team-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    await request('/api/team', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        subject_id: element('team-id').value.trim(),
        display_name: element('team-name').value.trim(),
        role: element('team-role').value,
      }),
    });
    element('team-form').reset();
    setText('team-status', 'Workspace access granted.');
    await refreshTeam();
  } catch (error) {
    setText('team-status', error.message === '409' ? 'This account already has a workspace. Contact your sign-in administrator.' :
      error.message === '422' ? 'Check the account ID and name.' : 'Could not grant access. Try again.');
  } finally {
    button.disabled = false;
  }
});

element('report-search').addEventListener('submit', event => {
  event.preventDefault();
  openReport(element('report-id').value.trim());
});
element('refresh-reports').addEventListener('click', refreshReports);
element('incident-filter').addEventListener('change', () => renderIncidents(true));
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  element('page-title').focus();
});

function navigate(focusTitle) {
  const [route, query] = location.hash.slice(1).split('?');
  const view = route === 'team-access' ? 'settings' : route;
  activePage = Object.hasOwn(views, view) ? view : 'overview';
  const [title, description] = views[activePage];
  setText('page-title', title);
  setText('page-description', description);
  document.title = title + ' | Gitmas';
  document.querySelectorAll('[data-view]').forEach(section => {
    section.hidden = section.id !== activePage;
  });
  document.querySelectorAll('[data-page]').forEach(link => {
    if (link.dataset.page === (route === 'team-access' && preferences?.manage_team ? route : activePage)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  element('workspace-error').hidden = true;
  if (focusTitle) element(route === 'team-access' && preferences?.manage_team ? 'team-heading' : 'page-title').focus();
  renderFleet();
  if (activePage === 'overview') renderChart();
  if (activePage === 'systems' && preferences) loadMonitoredApp();
  if (activePage === 'sharing') {
    refreshReports();
    const reference = new URLSearchParams(query).get('report');
    if (reference) {
      element('report-id').value = reference;
      openReport(reference);
    }
  }
  else if (activePage === 'settings' && preferences?.manage_team) refreshTeam();
  else refresh();
}

window.addEventListener('hashchange', () => navigate(true));
navigate(false);
loadPreferences();
setInterval(refresh, 2000);
