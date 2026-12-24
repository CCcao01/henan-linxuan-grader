FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CLOUD_PORT=8089 \
    CLOUD_DATA_DIR=/data

WORKDIR /app
COPY . /app
RUN mkdir -p /data && useradd --create-home --uid 10001 appuser && chown -R appuser:appuser /data /app
USER appuser

EXPOSE 8089
CMD ["python", "/app/cloud/server.py"]
