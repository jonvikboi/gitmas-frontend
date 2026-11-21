FROM python:3.12-slim AS common
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY analysis_rules.py app_monitor.py contract.py ./

FROM common AS api
RUN pip install --no-cache-dir "msal>=1.39,<2" "authlib>=1.6,<2"
COPY company_auth.py keycloak_auth.py backend.py landing.html dashboard.html login.html company_login.html login.js workspace.js workspace.css ./
COPY landing-fonts/ ./landing-fonts/
COPY frontend/public/branding/ ./frontend/public/branding/

FROM common AS collector
COPY collector.py replay.json ./
