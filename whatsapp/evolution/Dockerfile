# Evolution API 2.3.7 oficial, fixada por digest, só com a correção da lista nativa ("Selecionar").
# Ao subir para uma versão que já traga o PR #2461 (2.4+), apagar esta pasta e voltar para a imagem oficial.
FROM evoapicloud/evolution-api:v2.3.7@sha256:1bd8afc4a6cf48822e6cf02469aeae7bd35a12a6b616eacd1291926307f4d339
COPY corrigir-lista.cjs /tmp/corrigir-lista.cjs
RUN node /tmp/corrigir-lista.cjs /evolution/dist/main.js && node --check /evolution/dist/main.js && rm /tmp/corrigir-lista.cjs
