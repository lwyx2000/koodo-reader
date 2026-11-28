FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    DATA_DIR=/data \
    PORT=8102

WORKDIR /app
COPY server.py /app/server.py

RUN mkdir -p /data/covers

EXPOSE 8102
CMD ["python", "-u", "server.py"]
