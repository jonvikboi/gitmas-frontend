FROM python:3.12-slim AS common
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY analysis_rules.py contract.py ./

FROM common AS api
COPY backend.py dashboard.html ./

FROM common AS collector
COPY collector.py replay.json ./
