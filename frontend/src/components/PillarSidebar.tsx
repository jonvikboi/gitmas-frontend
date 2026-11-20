import type { PointerEvent as ReactPointerEvent } from 'react';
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
  return (
    <aside className="gd-pillar" aria-label="Workspace navigation">
      {/* Sculpted Curved Architectural Pillar Silhouette */}
      <svg
        className="gd-pillar-svg"
        viewBox="0 0 280 1000"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="gd-pillar-fill" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#081a14" />
            <stop offset="32%" stopColor="#0d261e" />
            <stop offset="68%" stopColor="#0a2019" />
            <stop offset="88%" stopColor="#123228" />
            <stop offset="100%" stopColor="#0b221b" />
          </linearGradient>
          <linearGradient id="gd-pillar-flute" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="rgba(189,242,208,0)" />
            <stop offset="48%" stopColor="rgba(189,242,208,0.045)" />
            <stop offset="100%" stopColor="rgba(189,242,208,0)" />
          </linearGradient>
          <linearGradient id="gd-pillar-rim" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(139,235,191,0.18)" />
            <stop offset="22%" stopColor="rgba(189,242,208,0.72)" />
            <stop offset="50%" stopColor="rgba(45,168,122,0.42)" />
            <stop offset="78%" stopColor="rgba(155,240,200,0.68)" />
            <stop offset="100%" stopColor="rgba(20,95,73,0.22)" />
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
          d="M 0 0 L 236 0 C 266 115, 274 245, 246 390 C 220 520, 212 630, 240 770 C 258 860, 266 935, 248 1000 L 0 1000 Z"
          fill="url(#gd-pillar-fill)"
        />
        {/* Subtle vertical architectural fluting light bands */}
        <rect x="28" y="0" width="44" height="1000" fill="url(#gd-pillar-flute)" />
        <rect x="132" y="0" width="52" height="1000" fill="url(#gd-pillar-flute)" />

        {/* Luminous carved rim along the exact curved edge */}
        <path
          d="M 236 0 C 266 115, 274 245, 246 390 C 220 520, 212 630, 240 770 C 258 860, 266 935, 248 1000"
          fill="none"
          stroke="url(#gd-pillar-rim)"
          strokeWidth="2.4"
          filter="url(#gd-pillar-glow)"
        />
        {/* Crisp inner bevel line */}
        <path
          d="M 227 0 C 257 115, 265 245, 237 390 C 211 520, 203 630, 231 770 C 249 860, 257 935, 239 1000"
          fill="none"
          stroke="rgba(189,242,208,0.11)"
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
            <span className="gd-brand-mark" aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2.2c.6 5.2 4.6 9.2 9.8 9.8-5.2.6-9.2 4.6-9.8 9.8-.6-5.2-4.6-9.2-9.8-9.8 5.2-.6 9.2-4.6 9.8-9.8Z" />
              </svg>
            </span>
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

        <nav className="gd-nav" aria-label="Workspace">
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
