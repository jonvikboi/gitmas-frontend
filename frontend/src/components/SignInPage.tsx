import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { FluidSilkCanvas } from './FluidSilkCanvas';

export interface AuthBootstrap {
  authMode: 'demo' | 'company';
  ssoSubtitle: string;
  ssoCta: string;
  companyDenied: boolean;
  companyErrorText: string;
}

type ActiveTab = 'demo' | 'company';
type ServiceHealth = 'checking' | 'online' | 'degraded' | 'offline';

const REMEMBER_USER_KEY = 'gitmas.remembered_username';

function trackButtonGlow(event: ReactPointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${event.clientX - rect.left}px`);
  el.style.setProperty('--my', `${event.clientY - rect.top}px`);
}

function revealStyle(step: number): CSSProperties {
  return { '--stagger': step } as CSSProperties;
}

export function SignInPage({ bootstrap }: { bootstrap: AuthBootstrap }) {
  const [activeTab, setActiveTab] = useState<ActiveTab>(bootstrap.authMode);
  const [hasSwitchedTab, setHasSwitchedTab] = useState(false);
  const [username, setUsername] = useState<string>(() => {
    try {
      return window.localStorage.getItem(REMEMBER_USER_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState<boolean>(() => {
    try {
      return Boolean(window.localStorage.getItem(REMEMBER_USER_KEY));
    } catch {
      return true;
    }
  });
  const [capsLock, setCapsLock] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ssoRedirecting, setSsoRedirecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>(
    bootstrap.companyDenied ? bootstrap.companyErrorText : '',
  );
  const [retrySeconds, setRetrySeconds] = useState(0);
  const [health, setHealth] = useState<ServiceHealth>('checking');

  const usernameRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);

  const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);

  useEffect(() => {
    let cancelled = false;
    fetch('/health', { cache: 'no-store' })
      .then((res) => {
        if (!cancelled) setHealth(res.ok ? 'online' : 'degraded');
      })
      .catch(() => {
        if (!cancelled) setHealth('offline');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (retrySeconds <= 0) return;
    const timer = window.setInterval(() => {
      setRetrySeconds((prev) => {
        if (prev <= 1) {
          setErrorMessage('');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retrySeconds]);

  const handlePasswordKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (typeof event.getModifierState === 'function') {
      setCapsLock(event.getModifierState('CapsLock'));
    }
  };

  const handleDemoSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || retrySeconds > 0) return;

    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setErrorMessage('Enter both your username and password to continue.');
      (!trimmedUser ? usernameRef : passwordRef).current?.focus();
      return;
    }

    setErrorMessage('');
    setSubmitting(true);

    try {
      const response = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: trimmedUser, password }),
      });

      if (response.ok) {
        try {
          if (rememberMe) {
            window.localStorage.setItem(REMEMBER_USER_KEY, trimmedUser);
          } else {
            window.localStorage.removeItem(REMEMBER_USER_KEY);
          }
        } catch {
          // Ignore storage restrictions
        }
        window.location.replace('/');
        return;
      }

      if (response.status === 401) {
        setErrorMessage('The username or password is incorrect.');
        passwordRef.current?.select();
      } else if (response.status === 429) {
        const retryHeader = Number(response.headers.get('Retry-After'));
        const seconds = Number.isFinite(retryHeader) && retryHeader > 0 ? Math.min(300, retryHeader) : 60;
        setRetrySeconds(seconds);
        setErrorMessage(`Too many attempts. Wait ${seconds} seconds and try again.`);
      } else if (response.status === 404) {
        setErrorMessage('Local demo sign-in is disabled in company SSO mode. Switch to Company SSO.');
      } else if (response.status === 400) {
        setErrorMessage('Check your username and password format and try again.');
      } else if (response.status === 503) {
        setErrorMessage('Sign-in capacity is temporarily full. Try again shortly.');
      } else {
        setErrorMessage('Sign-in is unavailable. Try again shortly.');
      }
    } catch {
      setErrorMessage('Could not reach Gitmas. Try again shortly.');
    }

    setSubmitting(false);
  };

  const handleTabChange = (nextTab: ActiveTab) => {
    if (nextTab !== activeTab) {
      setHasSwitchedTab(true);
      setActiveTab(nextTab);
    }
    setShowHelp(false);
    if (!bootstrap.companyDenied || nextTab === 'demo') {
      setErrorMessage('');
    }
  };

  const healthText =
    health === 'online'
      ? 'All monitoring services operational'
      : health === 'degraded'
        ? 'Monitoring services degraded'
        : health === 'offline'
          ? 'Telemetry services unreachable'
          : 'Verifying platform status…';

  return (
    <div className="gs-viewport">
      <div className="gs-frame">
        <main className="gs-left-pane">
          <div className="gs-form-wrap">
            <header className="gs-header">
              <a className="gs-brand gs-reveal" style={revealStyle(0)} href="/">
                <span className="gs-brand-mark" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2.2c.6 5.2 4.6 9.2 9.8 9.8-5.2.6-9.2 4.6-9.8 9.8-.6-5.2-4.6-9.2-9.8-9.8 5.2-.6 9.2-4.6 9.8-9.8Z" />
                  </svg>
                </span>
                <span className="gs-brand-name">Gitmas</span>
              </a>

              <h1 className="gs-title gs-reveal" style={revealStyle(1)}>
                Operator Sign-In
              </h1>
              <p className="gs-subtitle gs-reveal" style={revealStyle(2)}>
                {activeTab === 'company'
                  ? bootstrap.ssoSubtitle
                  : 'Authenticate to access the internal observability console'}
              </p>
            </header>

            <div
              className="gs-segmented gs-reveal"
              style={revealStyle(3)}
              data-active={activeTab}
              role="tablist"
              aria-label="Authentication method"
            >
              <span className="gs-seg-thumb" aria-hidden="true" />
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'demo'}
                className={`gs-seg-btn${activeTab === 'demo' ? ' is-active' : ''}`}
                onClick={() => handleTabChange('demo')}
              >
                Local Access
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'company'}
                className={`gs-seg-btn${activeTab === 'company' ? ' is-active' : ''}`}
                onClick={() => handleTabChange('company')}
              >
                Corporate SSO
              </button>
            </div>

            <div key={activeTab} className={`gs-tab-stage${hasSwitchedTab ? ' gs-no-stagger' : ''}`}>
              {activeTab === 'demo' ? (
                <form id="login" className="gs-form" onSubmit={handleDemoSubmit} noValidate>
                  <div className="gs-input-group gs-reveal" style={revealStyle(4)}>
                    <label className="gs-sr-only" htmlFor="username">
                      Username
                    </label>
                    <input
                      ref={usernameRef}
                      id="username"
                      name="username"
                      type="text"
                      className="gs-pill-input"
                      placeholder="Operator username"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      maxLength={80}
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        if (errorMessage) setErrorMessage('');
                      }}
                    />
                    <span className="gs-input-trailing" aria-hidden="true">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="5" width="18" height="14" rx="2.5" />
                        <path d="m4 7 8 6 8-6" />
                      </svg>
                    </span>
                  </div>

                  <div className="gs-input-group gs-reveal" style={revealStyle(5)}>
                    <label className="gs-sr-only" htmlFor="password">
                      Password
                    </label>
                    <input
                      ref={passwordRef}
                      id="password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      className="gs-pill-input"
                      placeholder="Password"
                      autoComplete="current-password"
                      required
                      maxLength={256}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMessage) setErrorMessage('');
                      }}
                      onKeyDown={handlePasswordKey}
                      onKeyUp={handlePasswordKey}
                      onBlur={() => setCapsLock(false)}
                    />
                    <button
                      type="button"
                      id="toggle-password"
                      className="gs-input-trailing gs-icon-btn"
                      aria-pressed={showPassword}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => {
                        setShowPassword((prev) => !prev);
                        passwordRef.current?.focus({ preventScroll: true });
                      }}
                    >
                      {showPassword ? (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94" />
                          <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19" />
                          <line x1="2" y1="2" x2="22" y2="22" />
                        </svg>
                      ) : (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>

                  <div className="gs-options-row gs-reveal" style={revealStyle(6)}>
                    <label className="gs-remember">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                      />
                      <span className="gs-check-box" aria-hidden="true">
                        <svg viewBox="0 0 16 16" fill="none" className="gs-check-svg">
                          <path
                            className="gs-check-path"
                            d="M3.4 8.3L6.6 11.4L12.7 4.8"
                            stroke="currentColor"
                            strokeWidth="2.1"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                      <span>Remember me</span>
                    </label>

                    <button
                      type="button"
                      className="gs-text-link"
                      aria-expanded={showHelp}
                      onClick={() => setShowHelp((prev) => !prev)}
                    >
                      Access assistance
                    </button>
                  </div>

                  {capsLock && (
                    <p className="gs-inline-note gs-pop-in" role="status">
                      Caps Lock is currently active.
                    </p>
                  )}

                  {showHelp && (
                    <p className="gs-inline-note gs-pop-in" role="note">
                      {bootstrap.authMode === 'company'
                        ? 'Credential resets and workspace provisioning are managed by IT Identity Administration.'
                        : 'Local operator credentials are managed in the deployment environment configuration. Contact IT Administration for workspace provisioning.'}
                    </p>
                  )}

                  {errorMessage && (
                    <div className="gs-error-banner gs-pop-in" role="alert">
                      {retrySeconds > 0
                        ? `Too many attempts. Try again in ${retrySeconds}s.`
                        : errorMessage}
                    </div>
                  )}

                  <button
                    type="submit"
                    className="gs-primary-pill gs-glow-btn gs-reveal"
                    style={revealStyle(7)}
                    onPointerMove={trackButtonGlow}
                    disabled={submitting || retrySeconds > 0}
                  >
                    <span className="gs-btn-inner">
                      {submitting
                        ? 'Authenticating…'
                        : retrySeconds > 0
                          ? `Wait ${retrySeconds}s`
                          : 'Sign in'}
                    </span>
                  </button>
                </form>
              ) : (
                <div className="gs-sso-panel">
                  {errorMessage && (
                    <div className="gs-error-banner gs-pop-in" role="alert">
                      {errorMessage}
                    </div>
                  )}

                  <p className="gs-sso-copy">
                    {bootstrap.authMode === 'company'
                      ? 'Authenticate via the organization identity provider (OIDC + PKCE). Enterprise credentials are verified directly and never stored by this platform.'
                      : 'Corporate SSO federation is currently inactive in this deployment. Configure Keycloak or Microsoft Entra ID in the environment to enable enterprise SSO.'}
                  </p>

                  {bootstrap.authMode === 'company' ? (
                    <a
                      className={`gs-primary-pill gs-glow-btn gs-link-pill${ssoRedirecting ? ' is-busy' : ''}`}
                      href="/auth/company"
                      onPointerMove={trackButtonGlow}
                      onClick={() => setSsoRedirecting(true)}
                    >
                      <span className="gs-btn-inner">
                        {ssoRedirecting ? 'Redirecting…' : bootstrap.ssoCta}
                      </span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      className="gs-primary-pill gs-glow-btn"
                      onPointerMove={trackButtonGlow}
                      onClick={() => handleTabChange('demo')}
                    >
                      <span className="gs-btn-inner">Use Local Operator Access</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="gs-divider gs-reveal" style={revealStyle(8)} aria-hidden="true">
              <span>OR</span>
            </div>

            <div className="gs-secondary-stack gs-reveal" style={revealStyle(9)}>
              {bootstrap.authMode === 'company' ? (
                <a
                  className="gs-dark-pill gs-glow-btn"
                  href="/auth/company"
                  onPointerMove={trackButtonGlow}
                  onClick={() => setSsoRedirecting(true)}
                >
                  <span className="gs-btn-inner">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                    <span>{bootstrap.ssoCta}</span>
                  </span>
                </a>
              ) : (
                <button
                  type="button"
                  className="gs-dark-pill gs-glow-btn"
                  onPointerMove={trackButtonGlow}
                  onClick={() => handleTabChange(activeTab === 'demo' ? 'company' : 'demo')}
                >
                  <span className="gs-btn-inner">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                    <span>
                      {activeTab === 'demo' ? 'Sign in with Corporate SSO' : 'Sign in with Local Access'}
                    </span>
                  </span>
                </button>
              )}

              {isLocalHost ? (
                <a
                  className="gs-outline-pill gs-glow-btn"
                  href="http://127.0.0.1:8091/"
                  target="_blank"
                  rel="noopener noreferrer"
                  onPointerMove={trackButtonGlow}
                >
                  <span className="gs-btn-inner">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="11" width="18" height="11" rx="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                    <span>Egress Verification Panel</span>
                  </span>
                </a>
              ) : (
                <button
                  type="button"
                  className="gs-outline-pill gs-glow-btn"
                  onPointerMove={trackButtonGlow}
                  onClick={() => setShowHelp((prev) => !prev)}
                >
                  <span className="gs-btn-inner">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="10" />
                      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                    <span>IT Access Support</span>
                  </span>
                </button>
              )}
            </div>
          </div>
        </main>

        <aside className="gs-right-pane" aria-label="Gitmas data governance notice">
          <FluidSilkCanvas />

          <div className="gs-glass-capsule">
            <p className="gs-glass-copy">
              © 2026 Gitmas Enterprise Operations. Authorized personnel only.
              <br />
              Raw telemetry remains confined to internal infrastructure; only SHA-256 verified metadata is transmitted.
            </p>
            <p className="gs-glass-status" data-state={health} role="status" aria-live="polite">
              <span className="gs-status-dot" aria-hidden="true" />
              <span>{healthText}</span>
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
