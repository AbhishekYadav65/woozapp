# Optional: run the backend in a container (Render itself uses the native Python runtime, see render.yaml).
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8000
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY alembic.ini .
COPY migrations ./migrations
COPY app ./app
COPY scripts ./scripts
RUN useradd --create-home woozapp
USER woozapp
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && python -m app.scripts.seed && uvicorn app.main:asgi_app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
