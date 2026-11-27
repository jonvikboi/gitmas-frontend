import {
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { PageId } from '../types/workspace';

interface PillarSidebarProps {
  activePage: PageId;
  workspaceName: string;
  role: string;
  incidentCount: number;
  attentionCount: number;
  onNavigate: (page: PageId) => void;
  onTeamAccess?: () => void;
  onTrackGlow: (event: ReactPointerEvent<HTMLElement>) => void;
}

interface PointerState {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  energy: number;
  targetEnergy: number;
  active: boolean;
}

const NAV_ITEMS: Array<{
  id: PageId;
  label: string;
  icon: 'overview' | 'systems' | 'incidents' | 'sharing' | 'settings';
}> = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'systems', label: 'Systems', icon: 'systems' },
  { id: 'incidents', label: 'Incidents', icon: 'incidents' },
  { id: 'sharing', label: 'Data governance', icon: 'sharing' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

const SVG_WIDTH = 306;
const SVG_HEIGHT = 1000;
const WAVE_STEPS = 36;
const INITIAL_EDGE =
  'M 258 0 C 288 115, 296 245, 268 390 C 242 520, 234 630, 262 770 C 280 860, 288 935, 270 1000';
const INITIAL_BODY = `M 0 0 L ${INITIAL_EDGE.slice(2)} L 0 1000 Z`;
const INITIAL_BEVEL =
  'M 249 0 C 279 115, 287 245, 259 390 C 233 520, 225 630, 253 770 C 271 860, 279 935, 261 1000';

function buildSmoothEdge(pts: Array<{ x: number; y: number }>, xOffset = 0): string {
  let d = `M ${(pts[0].x + xOffset).toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const px = pts[i].x + xOffset;
    const midX = ((px + pts[i + 1].x + xOffset) * 0.5).toFixed(2);
    const midY = ((pts[i].y + pts[i + 1].y) * 0.5).toFixed(2);
    d += ` Q ${px.toFixed(2)} ${pts[i].y.toFixed(2)} ${midX} ${midY}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${(last.x + xOffset).toFixed(2)} ${last.y.toFixed(2)}`;
  return d;
}

function sampleWavePoints(simTime: number, pointer: PointerState): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  const radius = 240;
  const clampedVx = Math.max(-12, Math.min(12, pointer.vx));

  for (let i = 0; i <= WAVE_STEPS; i++) {
    const u = i / WAVE_STEPS;
    const y = u * SVG_HEIGHT;

    let x =
      266 +
      Math.sin(u * Math.PI * 2.7 - simTime * 0.0018) * 18 +
      Math.sin(u * Math.PI * 1.4 + simTime * 0.0009) * 3.5;

    // Subtle "gliding over grass" silk sway near the cursor, matching FluidSilkCanvas
    if (pointer.energy > 0.004) {
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const dist = Math.hypot(dx, dy);
      if (dist < radius) {
        const proximity = 1 - dist / radius;
        const influence = Math.pow(proximity, 2.2) * pointer.energy;
        const dirX = dist > 0.001 ? dx / dist : 1;

        const softWave = Math.sin(dist * 0.016 - simTime * 0.002) * 4.5 * influence;
        const gentlePart = dirX * 9.5 * influence;
        x += gentlePart + softWave + clampedVx * influence * 0.45;
      }
    }

    pts.push({ x: Math.max(238, Math.min(300, x)), y });
  }
  return pts;
}

function NavIcon({ kind }: { kind: (typeof NAV_ITEMS)[number]['icon'] }) {
  switch (kind) {
    case 'overview':
      return (
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="7" height="7" rx="1.8" />
          <rect x="14" y="3" width="7" height="7" rx="1.8" />
          <rect x="14" y="14" width="7" height="7" rx="1.8" />
          <rect x="3" y="14" width="7" height="7" rx="1.8" />
        </svg>
      );
    case 'systems':
      return (
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v7c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
          <path d="M4 12v7c0 1.66 3.58 3 8 3s8-1.34 8-3v-7" />
        </svg>
      );
    case 'incidents':
      return (
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      );
    case 'sharing':
      return (
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
    case 'settings':
      return (
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </svg>
      );
  }
}

export function PillarSidebar({
  activePage,
  workspaceName,
  role,
  incidentCount,
  attentionCount,
  onNavigate,
  onTeamAccess,
  onTrackGlow,
}: PillarSidebarProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const bodyPathRef = useRef<SVGPathElement | null>(null);
  const rimPathRef = useRef<SVGPathElement | null>(null);
  const bevelPathRef = useRef<SVGPathElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const itemRefs = useRef<Partial<Record<PageId, HTMLAnchorElement | null>>>({});
  const activePageRef = useRef<PageId>(activePage);
  const pillInitializedRef = useRef(false);

  activePageRef.current = activePage;

  const syncPill = (page: PageId, animate: boolean) => {
    const pill = pillRef.current;
    const activeEl = itemRefs.current[page];
    if (!pill || !activeEl) return;

    if (!animate) {
      pill.classList.remove('is-ready');
    }

    pill.style.width = `${activeEl.offsetWidth}px`;
    pill.style.height = `${activeEl.offsetHeight}px`;
    pill.style.transform = `translate3d(${activeEl.offsetLeft}px, ${activeEl.offsetTop}px, 0)`;

    if (!animate) {
      // Force layout before enabling spring transition so initial paint never slides in from (0, 0)
      void pill.offsetWidth;
      pill.classList.add('is-ready');
      pillInitializedRef.current = true;
    }
  };

  useLayoutEffect(() => {
    syncPill(activePage, pillInitializedRef.current);
  }, [activePage]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    let prevW = nav.offsetWidth;
    let prevH = nav.offsetHeight;
    const observer = new ResizeObserver(() => {
      if (nav.offsetWidth !== prevW || nav.offsetHeight !== prevH) {
        prevW = nav.offsetWidth;
        prevH = nav.offsetHeight;
        syncPill(activePageRef.current, false);
      }
    });
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let rafId = 0;
    let lastTimestamp = 0;
    let simTime = 0;

    const pointer: PointerState = {
      x: 266,
      y: 500,
      targetX: 266,
      targetY: 500,
      vx: 0,
      vy: 0,
      energy: 0,
      targetEnergy: 0,
      active: false,
    };

    const onPointerMove = (event: PointerEvent) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nextX = ((event.clientX - rect.left) / rect.width) * SVG_WIDTH;
      const nextY = ((event.clientY - rect.top) / rect.height) * SVG_HEIGHT;

      const nearPillar =
        nextX >= -20 && nextX <= SVG_WIDTH + 150 && nextY >= -40 && nextY <= SVG_HEIGHT + 40;

      if (nearPillar) {
        if (!pointer.active) {
          pointer.x = nextX;
          pointer.y = nextY;
          pointer.active = true;
        }
        pointer.targetX = nextX;
        pointer.targetY = nextY;
        pointer.targetEnergy = 1;
      } else {
        pointer.targetEnergy = 0;
        pointer.active = false;
      }
    };

    const onPointerLeave = () => {
      pointer.targetEnergy = 0;
      pointer.active = false;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });

    const tick = (ts: number) => {
      const dt = lastTimestamp ? Math.min(32, ts - lastTimestamp) : 16;
      lastTimestamp = ts;

      // Smoothly accumulate time without phase jumps on hover
      simTime += dt * (1 + pointer.energy * 0.18);

      // Ultra-smooth gliding pointer damping matching FluidSilkCanvas
      const prevX = pointer.x;
      const prevY = pointer.y;
      pointer.x += (pointer.targetX - pointer.x) * 0.055;
      pointer.y += (pointer.targetY - pointer.y) * 0.055;
      pointer.vx = pointer.vx * 0.88 + (pointer.x - prevX) * 0.35;
      pointer.vy = pointer.vy * 0.88 + (pointer.y - prevY) * 0.35;
      pointer.energy +=
        (pointer.targetEnergy - pointer.energy) *
        (pointer.targetEnergy > pointer.energy ? 0.038 : 0.022);

      const pts = sampleWavePoints(simTime, pointer);
      const edgeD = buildSmoothEdge(pts, 0);
      const bevelD = buildSmoothEdge(pts, -9);
      const bodyD = `M 0 0 L ${edgeD.slice(2)} L 0 1000 Z`;

      bodyPathRef.current?.setAttribute('d', bodyD);
      rimPathRef.current?.setAttribute('d', edgeD);
      bevelPathRef.current?.setAttribute('d', bevelD);

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <aside className="gd-pillar" aria-label="Workspace navigation">
      {/* Sculpted Curved Architectural Pillar Silhouette */}
      <svg
        ref={svgRef}
        className="gd-pillar-svg"
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="gd-pillar-fill" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#edf2fa" />
            <stop offset="32%" stopColor="#f6f8fc" />
            <stop offset="68%" stopColor="#e8eef8" />
            <stop offset="88%" stopColor="#e3ebfa" />
            <stop offset="100%" stopColor="#eef2f9" />
          </linearGradient>
          <linearGradient id="gd-pillar-flute" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="rgba(155, 176, 215,0)" />
            <stop offset="48%" stopColor="rgba(155, 176, 215,0.045)" />
            <stop offset="100%" stopColor="rgba(155, 176, 215,0)" />
          </linearGradient>
          <linearGradient id="gd-pillar-rim" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(137, 166, 221,0.18)" />
            <stop offset="22%" stopColor="rgba(155, 176, 215,0.72)" />
            <stop offset="50%" stopColor="rgba(97, 133, 205,0.42)" />
            <stop offset="78%" stopColor="rgba(160, 182, 223,0.68)" />
            <stop offset="100%" stopColor="rgba(43, 67, 121,0.22)" />
          </linearGradient>
          <filter id="gd-pillar-glow" x="-20%" y="-5%" width="140%" height="110%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Sculpted S-curve pillar body: swells softly at top capital, tapers smoothly through waist, flares at base */}
        <path
          ref={bodyPathRef}
          d={INITIAL_BODY}
          fill="url(#gd-pillar-fill)"
        />
        {/* Subtle vertical architectural fluting light bands */}
        <rect x="34" y="0" width="44" height="1000" fill="url(#gd-pillar-flute)" />
        <rect x="144" y="0" width="52" height="1000" fill="url(#gd-pillar-flute)" />

        {/* Luminous carved rim along the exact curved edge */}
        <path
          ref={rimPathRef}
          d={INITIAL_EDGE}
          fill="none"
          stroke="url(#gd-pillar-rim)"
          strokeWidth="2.4"
          filter="url(#gd-pillar-glow)"
        />
        {/* Crisp inner bevel line */}
        <path
          ref={bevelPathRef}
          d={INITIAL_BEVEL}
          fill="none"
          stroke="rgba(155, 176, 215,0.11)"
          strokeWidth="1"
        />
      </svg>

      <div className="gd-pillar-inner">
        <div className="gd-pillar-top">
          <a
            className="gd-brand"
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('overview');
            }}
          >
            <img className="gd-brand-mark" src="/branding/gitmas-logo.png" alt="" width="34" height="34" />
            <span className="gd-brand-text">Gitmas</span>
          </a>

          <div className="gd-workspace-pill" title={workspaceName}>
            <span className="gd-workspace-dot" aria-hidden="true" />
            <div className="gd-workspace-meta">
              <strong>{workspaceName}</strong>
              <span>{role}</span>
            </div>
          </div>
        </div>

        <nav ref={navRef} className="gd-nav" aria-label="Workspace">
          <span ref={pillRef} className="gd-nav-pill" aria-hidden="true" />
          {NAV_ITEMS.map((item) => {
            const active = activePage === item.id;
            const badge =
              item.id === 'incidents' && incidentCount > 0
                ? incidentCount
                : item.id === 'systems' && attentionCount > 0
                  ? attentionCount
                  : null;
            return (
              <a
                key={item.id}
                ref={(el) => {
                  itemRefs.current[item.id] = el;
                }}
                href={`#${item.id}`}
                aria-current={active ? 'page' : undefined}
                className={`gd-nav-link${active ? ' is-active' : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate(item.id);
                }}
              >
                <span className="gd-nav-icon" aria-hidden="true">
                  <NavIcon kind={item.icon} />
                </span>
                <span className="gd-nav-label">{item.label}</span>
                {badge !== null && (
                  <span
                    className={`gd-nav-badge${item.id === 'incidents' ? ' is-alert' : ''}`}
                  >
                    {badge}
                  </span>
                )}
              </a>
            );
          })}
          {onTeamAccess && (
            <button type="button" className="gd-nav-link" onClick={onTeamAccess}>
              <span className="gd-nav-label">Team access</span>
            </button>
          )}
        </nav>

        <div className="gd-pillar-foot">
          <div className="gd-privacy-chip">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="11" width="18" height="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span>RLS Tenant Isolated</span>
          </div>

          <form action="/logout" method="post" className="gd-signout-form">
            <button
              type="submit"
              className="gd-signout-btn gd-glow-btn"
              onPointerMove={onTrackGlow}
            >
              <span className="gd-btn-inner">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                <span>Sign out</span>
              </span>
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
}
