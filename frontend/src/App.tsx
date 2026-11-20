import { useMemo } from 'react';
import { SignInPage, type AuthBootstrap } from './components/SignInPage';

function readBootstrap(): AuthBootstrap {
  const root = document.getElementById('root');
  const authMode = root?.dataset.authMode === 'company' ? 'company' : 'demo';
  const subtitleEl = document.getElementById('sso-subtitle');
  const ctaEl = document.getElementById('sso-cta');
  const errorEl = document.getElementById('login-error');

  const ssoSubtitle =
    subtitleEl?.textContent?.trim() || 'Use your organization identity provider to continue.';
  const ssoCta = ctaEl?.textContent?.trim() || 'Continue to company sign-in';
  const companyDenied = Boolean(
    (errorEl && !errorEl.hasAttribute('hidden')) ||
      new URLSearchParams(window.location.search).get('company') === 'denied',
  );
  const companyErrorText =
    errorEl?.textContent?.trim() ||
    'Sign-in could not be completed. Ask your workspace administrator to confirm your access.';

  return {
    authMode,
    ssoSubtitle,
    ssoCta,
    companyDenied,
    companyErrorText,
  };
}

export function App() {
  const bootstrap = useMemo(readBootstrap, []);
  return <SignInPage bootstrap={bootstrap} />;
}
