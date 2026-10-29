// Binary limit plus room for base64 expansion and JSON-RPC metadata.
export const MAX_JAR_BYTES = 25 * 1024 * 1024;
export const MAX_MCP_MESSAGE_BYTES = 40 * 1024 * 1024;
export const HTTP_BODY_LIMIT = '36mb';
export const JAR_LIMIT_LABEL = '25 MiB (26.214.400 bytes)';
export const BODY_LIMIT_ALERT = 'ALERTA_UPLOAD_JAR: requisição HTTP excedeu 36 MiB. O JAR pode ter até 25 MiB (26.214.400 bytes) antes de converter para base64. Confira o tamanho real e envie somente base64 puro, sem duplicar o conteúdo em outros campos. Para um JAR maior, transfira o artefato revisado por um meio autorizado para o servidor MCP e use caminhoArquivoLocal; não trunque nem reempacote o JAR revisado para contornar o limite.';
