# syntax=docker/dockerfile:1
# Portal Web (Vite/React) — build em camadas e runtime nginx servindo estático.
# O proxy de /api fica no Caddy do host (borda); aqui é só SPA estática.
ARG NODE_VERSION=24-alpine

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:${NODE_VERSION} AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# VITE_* de build podem vir como build-args, se necessário
ARG VITE_API_BASE=/api
ARG VITE_MCP_URL=https://sankhya-mcp.aponta.cloud/mcp
ENV VITE_API_BASE=${VITE_API_BASE} VITE_MCP_URL=${VITE_MCP_URL}
RUN npm run build

FROM nginx:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
