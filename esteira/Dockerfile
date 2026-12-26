# Ambiente isolado das provas do QA: docker build -t sankhya-mcp-qa esteira
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git python3 openjdk-17-jre-headless && rm -rf /var/lib/apt/lists/*
