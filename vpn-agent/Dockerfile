# vpn-agent: openfortivpn comandado pelo portal (uma VPN por vez).
# Sem dependências npm; só Node + openfortivpn + iproute2. Debian porque o
# openfortivpn não existe no Alpine estável.
ARG NODE_VERSION=24-bookworm-slim
FROM node:${NODE_VERSION}
RUN apt-get update \
 && apt-get install -y --no-install-recommends openfortivpn ppp iproute2 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
COPY src ./src
CMD ["node", "src/main.js"]
