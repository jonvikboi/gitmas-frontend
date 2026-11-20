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
  cpu_pct: 'Processor usage',
  memory_pct: 'Memory usage',
  disk_pct: 'Storage usage',
  bandwidth_bps: 'Network traffic',
  packet_loss_pct: 'Data lost in transit',
  reachable: 'Network connection',
  service_up: 'Service availability',
  auth_failures_30s: 'Failed sign-ins',
};
const actions = {
  rtt_ms: 'Check whether other devices on the same network are also slow.',
  tcp_connect_ms: 'Check the connection to Gitmas from another device on the same network.',
  packet_loss_pct: 'Ask your network team to check the connection for errors.',
  cpu_pct: 'Check which apps are using the most processing power.',
  memory_pct: 'Check which apps are using the most memory and whether usage keeps rising.',
  disk_pct: 'Check which files are taking up the most space.',
  bandwidth_bps: 'Check whether backups, downloads, or other large transfers are running.',
  reachable: 'Check whether the monitored device is on and connected.',
  service_up: 'Try opening the service from inside your organization.',
  auth_failures_30s: 'Ask your security team to review recent failed sign-ins in your local records.',
};
const reasons = {
  'Availability check failed': 'The system did not respond to its latest check.',
  'At least five failed sign-ins in 30 seconds': 'Five or more sign-ins failed in 30 seconds.',
  'Outside the recent median and expected variation': 'The reading changed more than it usually does.',
  'Within the recent baseline': 'The reading is within its usual range.',
  'Within operating limits': 'The reading is within its expected limits.',
  'Baseline warming up': 'Gitmas is still learning what is normal here.',
  'Metric data is stale': 'Gitmas has not received a recent reading.',
};
const healthLabels = {Excellent: 'Healthy', Good: 'Learning', Fair: 'Needs attention', Poor: 'Unavailable'};
const network = new Set(['rtt_ms', 'tcp_connect_ms', 'packet_loss_pct', 'reachable', 'service_up']);
const label = metric => labels[metric] ?? 'System reading';
const number = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2});
let preferences;
let fleet;
let readings = [];
let activePage;
let currentReportRequest = 0;
let refreshInProgress = false;
let incidentSnapshot = '';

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
  if (metric === 'reachable') return value ? 'Connected' : 'Unreachable';
  if (metric === 'service_up') return value ? 'Responding' : 'No response';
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
  if (metric === 'reachable') return 'A system could not be reached';
  return label(metric) + ' changed unexpectedly';
}

function incidentAdvice(incident) {
  const evidence = incident.evidence;
  const action = evidence.find(item => network.has(item.metric) && item.metric !== 'service_up') ?? evidence[0];
  return actions[action?.metric] ?? 'Review the affected system’s latest readings.';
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
  connection.textContent = collector.state === 'Excellent' ? 'Connected' : healthLabels[collector.state];
  connection.dataset.state = collector.state;
  setText('system-check-in', collector.last_seen ? 'Last check-in ' + time(collector.last_seen) : 'No check-in has been received.');
  setText('systems-note', metrics.length ? 'Shows the latest source in this workspace.' : 'No recent readings to show.');
  const list = element('signals');
  list.replaceChildren(...metrics.map(row => {
    const item = makeRow(label(row.metric), describe(row.metric, row.value), reasons[row.reason] ?? row.reason);
    const badge = node('span', healthLabels[row.state], 'health');
    badge.dataset.state = row.state;
    item.lastChild.append(document.createElement('br'), badge);
    return item;
  }));
}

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
    readingsList.append(...evidence.map(item => makeRow(
      label(item.metric), describe(item.metric, item.value),
      item.baseline === null ? (reasons[item.reason] ?? item.reason) : 'Usually around ' + describe(item.metric, item.baseline),
    )));
    if (evidence.length > 1) {
      detail.append(node('summary', 'Why these readings are grouped'),
        node('p', 'These readings came from the same monitored source within 30 seconds. They may be related.'), readingsList);
    } else {
      detail.append(node('summary', 'See the readings'), readingsList);
    }
    const next = node('p');
    next.append(node('strong', 'What to check first'), node('br'), document.createTextNode(incidentAdvice(incident)));
    card.append(node('h2', titleOf(incident)), node('p', time(incident.event_at), 'incident-meta'), next, detail);
    return card;
  }));
}

function renderOverview(collector, metrics, incidents) {
  const connection = collector.state === 'Excellent' ? 'Connected' : healthLabels[collector.state];
  setText('summary-connection', connection);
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
      const row = makeRow(time(report.received_at), '', 'Received by Gitmas');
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
  element('local-proof').hidden = !(settings.local_proof_available && amLocal());
}

async function loadPreferences() {
  try {
    setPreferences(await request('/api/workspace'));
    renderFleet();
    if (activePage === 'overview') renderChart();
    if (activePage === 'sharing') refreshReports();
    if (activePage === 'settings' && preferences.manage_team) refreshTeam();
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
  const view = location.hash.slice(1);
  activePage = Object.hasOwn(views, view) ? view : 'overview';
  const [title, description] = views[activePage];
  setText('page-title', title);
  setText('page-description', description);
  document.title = title + ' | Gitmas';
  document.querySelectorAll('[data-view]').forEach(section => {
    section.hidden = section.id !== activePage;
  });
  document.querySelectorAll('[data-page]').forEach(link => {
    if (link.dataset.page === activePage) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  element('workspace-error').hidden = true;
  if (focusTitle) element('page-title').focus();
  renderFleet();
  if (activePage === 'overview') renderChart();
  if (activePage === 'sharing') refreshReports();
  else if (activePage === 'settings' && preferences?.manage_team) refreshTeam();
  else refresh();
}

window.addEventListener('hashchange', () => navigate(true));
navigate(false);
loadPreferences();
setInterval(refresh, 2000);
