FROM node:20-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates python3 \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 10001 sandbox
USER sandbox
WORKDIR /workspace
