import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import dashboardCss from './styles/dashboard.css?inline';
import { WorkspaceApp } from './components/WorkspaceApp';

const STYLE_ID = 'gitmas-dashboard-styles';
if (!document.getElementById(STYLE_ID)) {
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = dashboardCss;
  document.head.appendChild(style);
}

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <WorkspaceApp />
    </StrictMode>,
  );
}
