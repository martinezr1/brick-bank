FROM python:3.11-slim

COPY backend/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt

COPY backend/ /app/backend/
COPY frontend/ /app/frontend/

RUN adduser --system --no-create-home --uid 1001 brickbank \
    && mkdir -p /data/uploads \
    && chown -R brickbank /app /data

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

WORKDIR /app/backend

EXPOSE 8083

USER brickbank
ENTRYPOINT ["/entrypoint.sh"]
