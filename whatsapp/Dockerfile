# syntax=docker/dockerfile:1
# Assistente Sankhya no WhatsApp: Node + Claude Code CLI (claude -p) + fallback Antigravity CLI (agy -p), sem porta exposta.
# Debian slim (glibc): o binário nativo do Claude Code não roda em musl/alpine.
ARG NODE_VERSION=24-bookworm-slim

# Transcrição local de áudio e vídeo (whisper.cpp): a voz não sai do servidor.
FROM debian:bookworm-slim AS whisper
ARG WHISPER_VERSION=v1.9.6
# modelo "small" quantizado (q5_1, 190 MB): bom em português e rápido em CPU
ARG WHISPER_MODEL=ggml-small-q5_1.bin
ARG WHISPER_MODEL_SHA256=ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch ${WHISPER_VERSION} https://github.com/ggml-org/whisper.cpp /src \
 && cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF \
      -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
 && cmake --build /build -j --target whisper-cli \
 && mkdir -p /out && cp /build/bin/whisper-cli /out/
RUN curl -fsSL -o /out/modelo.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${WHISPER_MODEL} \
 && echo "${WHISPER_MODEL_SHA256}  /out/modelo.bin" | sha256sum -c -

# Antigravity CLI (agy): fallback automático quando a conta do Claude bate no limite ou falha.
FROM debian:bookworm-slim AS agy
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl tar \
 && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://antigravity.google/cli/install.sh | bash -s -- --dir /out

# Voz das respostas em áudio (Piper, GPL-3, rodado como programa à parte; voz "faber", CC0): o texto não sai do servidor.
FROM debian:bookworm-slim AS voz
ARG PIPER_VERSION=1.9.2
ARG VOZ_URL=https://huggingface.co/rhasspy/piper-voices/resolve/main/pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir --only-binary=:all: --target /out/py piper-tts==${PIPER_VERSION} \
 && curl -fsSL -o /out/voz.onnx ${VOZ_URL} && curl -fsSL -o /out/voz.onnx.json ${VOZ_URL}.json \
 && echo "75e913eb463db0b6ac7ddf68d3e4c9ac19ace36dc3b710a81039b448352b8ffc  /out/voz.onnx" | sha256sum -c - \
 && echo "6b6801319e5a70aa4d75c63343515f55d1cd671ecd1ac511586bc16216812261  /out/voz.onnx.json" | sha256sum -c -

FROM node:${NODE_VERSION}
ENV NODE_ENV=production \
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    WA_WHISPER_BIN=/opt/whisper/whisper-cli \
    WA_WHISPER_MODEL=/opt/whisper/modelo.bin \
    WA_VOZ_MODELO=/opt/voz/voz.onnx \
    PYTHONPATH=/opt/voz/py \
    PYTHONDONTWRITEBYTECODE=1
# ca-certificates: raízes TLS do SO usadas pelo binário Go do Antigravity (agy);
# ffmpeg: converte o áudio do WhatsApp (ogg/opus) e tira o áudio e um quadro do vídeo;
# poppler-utils: texto e páginas de PDF recebido;
# python3: roda o Piper (voz);
# webp (webpmux): primeiro quadro de figurinha animada, que o ffmpeg do Debian não lê
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg webp poppler-utils python3 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /out/ /opt/whisper/
COPY --from=voz /out/ /opt/voz/
COPY --from=agy /out/agy /usr/local/bin/agy
ARG CLAUDE_CODE_VERSION=2.1.333
RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
 && npm cache clean --force
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
# /data: estado da conversa e config do MCP por vínculo (volume nomeado); HOME do Claude.
# /app/var/logs: log em JSONL por dia (volume nomeado; sobrevive ao deploy). Criada aqui com dono
# node para o volume novo herdar a permissão.
RUN mkdir -p /data /app/var/logs && chown node:node /data /app/var /app/var/logs
USER node
CMD ["node", "src/index.js"]
