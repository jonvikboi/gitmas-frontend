import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import signinCss from './styles/signin.css?inline';
import { App } from './App';

const STYLE_ID = 'gitmas-signin-styles';
if (!document.getElementById(STYLE_ID)) {
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = signinCss;
  document.head.appendChild(style);
}

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
