const SESSION_COOKIE = 'gitmas_showcase_session';
const SOURCE_ID = 'showcase-edge-node-01';

const DEFAULT_THRESHOLDS = {
  collector_fair_s: 30,
  collector_poor_s: 90,
  stale_metric_s: 45,
  cpu_fair: 75,
  cpu_poor: 90,
  memory_fair: 80,
  memory_poor: 92,
  disk_fair: 80,
  disk_poor: 92,
  latency_fair_ms: 35,
  latency_poor_ms: 85,
  packet_loss_fair_pct: 2,
  packet_loss_poor_pct: 8,
};

let workspacePrefs = {
  name: 'Primary workspace',
  time_zone: 'local',
};
let thresholds = { ...DEFAULT_THRESHOLDS };
let monitorUrl = null;
const remediations = [];

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function getAccount(req) {
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE] || 'operator';
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}

function buildDemoTelemetry() {
  const now = Date.now();
  const readings = [];
  const reports = [];

  for (let i = 28; i >= 1; i--) {
    const ts = new Date(now - i * 2000).toISOString();
    const wave = Math.sin(i * 0.65);
    let latency = Number((1.2 + Math.abs(wave) * 0.7).toFixed(2));
    let loss = 0.0;
    if (i >= 6 && i <= 8) {
      latency = Number((42.5 + (8 - i) * 6.0).toFixed(2));
      loss = 4.2;
    }
    const payloadId = `demo-payload-${String(29 - i).padStart(3, '0')}`;
    const sha = payloadId.padEnd(64, 'a');
    readings.push({
      event_at: ts,
      value: latency,
      source_id: SOURCE_ID,
      payload_id: payloadId,
      sha256: sha,
      metric: 'tcp_connect_ms',
    });
    reports.unshift({
      payload_id: payloadId,
      event_at: ts,
      received_at: ts,
      sha256: sha,
      signals: [
        { metric: 'cpu_pct', value: Number((24.5 + wave * 3.1).toFixed(2)), source_id: SOURCE_ID, event_at: ts },
        { metric: 'memory_pct', value: Number((58.2 + wave * 0.6).toFixed(2)), source_id: SOURCE_ID, event_at: ts },
        { metric: 'disk_pct', value: 46.8, source_id: SOURCE_ID, event_at: ts },
        { metric: 'bandwidth_bps', value: Math.round(315000 + wave * 82000), source_id: SOURCE_ID, event_at: ts },
        { metric: 'tcp_connect_ms', value: latency, source_id: SOURCE_ID, event_at: ts },
        { metric: 'packet_loss_pct', value: loss, source_id: SOURCE_ID, event_at: ts },
      ],
    });
  }

  const latestTs = new Date(now).toISOString();
  const metrics = [
    {
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'cpu_pct',
      event_at: latestTs,
      value: 25.4,
      state: 'Excellent',
      reason: 'Within the recent baseline',
      aiops: { mode: 'statistical', calibrated: true, z_score: 0.4, median: 24.8, mad: 2.1 },
    },
    {
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'memory_pct',
      event_at: latestTs,
      value: 58.6,
      state: 'Excellent',
      reason: 'Within the recent baseline',
      aiops: { mode: 'statistical', calibrated: true, z_score: 0.3, median: 58.2, mad: 0.8 },
    },
    {
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'disk_pct',
      event_at: latestTs,
      value: 46.8,
      state: 'Excellent',
      reason: 'Within the recent baseline',
      aiops: { mode: 'statistical', calibrated: true, z_score: 0.1, median: 46.8, mad: 0.2 },
    },
    {
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'bandwidth_bps',
      event_at: latestTs,
      value: 342000,
      state: 'Excellent',
      reason: 'Within the recent baseline',
      aiops: { mode: 'statistical', calibrated: true, z_score: 0.5, median: 315000, mad: 42000 },
    },
    {
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'tcp_connect_ms',
      event_at: latestTs,
      value: 1.6,
      state: 'Excellent',
      reason: 'Within the recent baseline',
      aiops: { mode: 'statistical', calibrated: true, z_score: 0.6, median: 1.5, mad: 0.3 },
    },
    {
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'packet_loss_pct',
      event_at: latestTs,
      value: 0.0,
      state: 'Excellent',
      reason: 'No packet loss detected',
      aiops: { mode: 'threshold', calibrated: true, z_score: 0.0, median: 0.0, mad: 0.0 },
    },
    {
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'reachable',
      event_at: latestTs,
      value: 1,
      state: 'Excellent',
      reason: 'Host reachable',
      aiops: { mode: 'binary', calibrated: true, z_score: 0.0, median: 1.0, mad: 0.0 },
    },
    {
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'service_up',
      event_at: latestTs,
      value: 1,
      state: 'Excellent',
      reason: 'Service healthy',
      aiops: { mode: 'binary', calibrated: true, z_score: 0.0, median: 1.0, mad: 0.0 },
    },
  ];

  const incidents = [
    {
      incident_key: `${SOURCE_ID}:tcp_connect_ms`,
      source_id: SOURCE_ID,
      source_name: 'edge-node-01',
      metric: 'tcp_connect_ms',
      severity: 'Fair',
      title: 'Transient TCP handshake latency spike',
      summary: '3 consecutive elevated probes (54.5 ms) detected and correlated with brief packet loss.',
      event_at: new Date(now - 14000).toISOString(),
      evidence: ['tcp_connect_ms', 'packet_loss_pct'],
      remediation_eligible: true,
    },
  ];

  const transitions = [
    {
      id: 2,
      entity: 'tcp_connect_ms',
      previous_state: 'Fair',
      new_state: 'Excellent',
      reason: 'Within the recent baseline',
      transitioned_at: new Date(now - 6000).toISOString(),
    },
    {
      id: 1,
      entity: 'tcp_connect_ms',
      previous_state: 'Excellent',
      new_state: 'Fair',
      reason: 'Outside the recent median and expected variation',
      transitioned_at: new Date(now - 16000).toISOString(),
    },
  ];

  return { latestTs, readings, reports, metrics, incidents, transitions };
}

export default async function handler(req, res) {
  const url = new URL(req.url || '/api/health', 'http://localhost');
  const route = url.pathname.replace(/^\/api/, '') || '/';
  const method = (req.method || 'GET').toUpperCase();

  res.setHeader('Cache-Control', 'no-store');

  if (route === '/health') {
    return res.status(200).json({ status: 'ok' });
  }

  if (route === '/session' && method === 'POST') {
    const data = await readJson(req);
    const username = String(data.username || '').trim();
    const password = String(data.password || '');
    if (!username || !password) {
      return res.status(401).json({ detail: 'Missing credentials' });
    }
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=${encodeURIComponent(username)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800`,
    );
    return res.status(200).json({ status: 'ok' });
  }

  if (route === '/logout' && method === 'POST') {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    );
    res.writeHead(303, { Location: '/login' });
    return res.end();
  }

  if (route === '/workspace') {
    if (method === 'PUT') {
      const data = await readJson(req);
      const name = String(data.name || '').trim();
      if (!name || name.length > 60) {
        return res.status(422).json({ detail: 'Invalid workspace name' });
      }
      workspacePrefs = {
        name,
        time_zone: String(data.time_zone || 'local'),
      };
      return res.status(200).json(workspacePrefs);
    }
    return res.status(200).json({
      ...workspacePrefs,
      account: getAccount(req),
      role: 'admin',
      manage_team: false,
      local_proof_available: false,
    });
  }

  const demo = buildDemoTelemetry();

  if (route === '/readings') {
    return res.status(200).json(demo.readings);
  }

  if (route === '/fleet') {
    return res.status(200).json({
      collector: {
        state: 'Excellent',
        last_seen: demo.latestTs,
        age_seconds: 1.2,
        version: '1.0.0',
        cpu_pct: 25.4,
        memory_pct: 58.6,
        config_status: 'ready',
        region: 'ap-south-1',
      },
      aiops: {
        engine: 'Rolling Median + MAD (Deterministic AIOps)',
        z_threshold: 3.5,
        window_size: 30,
        warmup_samples: 15,
        confirmation_readings: 3,
        correlation_window_s: 30,
        total_signals: demo.metrics.length,
        statistical_signals: 5,
        calibrated_signals: 5,
        active_anomalies: 0,
        correlated_incidents: demo.incidents.length,
        grouped_evidence: 2,
      },
      metrics: demo.metrics,
      incidents: demo.incidents,
      transitions: demo.transitions,
    });
  }

  if (route === '/thresholds') {
    if (method === 'PUT') {
      const data = await readJson(req);
      for (const k of Object.keys(DEFAULT_THRESHOLDS)) {
        if (k in data) thresholds[k] = Number(data[k]);
      }
    }
    return res.status(200).json(thresholds);
  }

  if (route === '/remediations' && method === 'GET') {
    return res.status(200).json(remediations);
  }

  if (route === '/remediations/approve' && method === 'POST') {
    const data = await readJson(req);
    const now = new Date().toISOString();
    const item = {
      id: `rem-${Date.now()}`,
      incident_key: String(data.incident_key || ''),
      metric: String(data.metric || 'tcp_connect_ms'),
      action_title: String(data.action_title || 'Shift traffic away from degraded edge link'),
      policy_check: 'Verified against change-freeze & SLA guardrails',
      rollback_plan: 'Restore original edge routing weight',
      status: 'approved',
      actor: getAccount(req),
      created_at: now,
      updated_at: now,
    };
    remediations.unshift(item);
    return res.status(200).json(item);
  }

  if (route.startsWith('/remediations/') && route.endsWith('/rollback') && method === 'POST') {
    const id = route.split('/')[2];
    const item = remediations.find((r) => r.id === id);
    if (!item) return res.status(404).json({ detail: 'Not found' });
    item.status = 'rolled_back';
    item.updated_at = new Date().toISOString();
    return res.status(200).json(item);
  }

  if (route === '/sharing') {
    return res.status(200).json(
      demo.reports.slice(0, 12).map((r) => ({
        payload_id: r.payload_id,
        event_at: r.event_at,
        received_at: r.received_at,
      })),
    );
  }

  if (route.startsWith('/sharing/')) {
    const id = route.split('/')[2];
    const report = demo.reports.find((r) => r.payload_id === id) || demo.reports[0];
    return res.status(200).json({
      payload_id: report.payload_id,
      received_at: report.received_at,
      sha256: report.sha256,
      signals: report.signals,
    });
  }

  if (route === '/monitor') {
    if (method === 'PUT') {
      const data = await readJson(req);
      monitorUrl = data.url || null;
    }
    return res.status(200).json({ url: monitorUrl });
  }

  return res.status(404).json({ detail: 'Not found' });
}
