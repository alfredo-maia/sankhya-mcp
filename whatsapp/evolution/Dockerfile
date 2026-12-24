# Evolution API 2.3.7 oficial, fixada por digest, com os endereços no evento do voto da enquete.
FROM evoapicloud/evolution-api:v2.3.7@sha256:1bd8afc4a6cf48822e6cf02469aeae7bd35a12a6b616eacd1291926307f4d339
COPY voto-da-enquete.cjs /tmp/voto-da-enquete.cjs
RUN node /tmp/voto-da-enquete.cjs /evolution/dist/main.js && node --check /evolution/dist/main.js && rm /tmp/voto-da-enquete.cjs
