import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, ACTIVATOR_CLASSES, type ActivatorInfo } from '../api';
import { Button, Card, Alert, CopyButton, PageHeader, ui } from '../ui';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  steps: { display: 'flex', flexDirection: 'column', gap: space.sm, margin: 0, paddingLeft: '1.2rem' },
  row: { display: 'flex', gap: space.sm, alignItems: 'center', flexWrap: 'wrap' },
  kv: { display: 'flex', gap: space.sm, flexWrap: 'wrap', fontSize: 13.5 },
  facts: {
    display: 'grid',
    gridTemplateColumns: 'max-content 1fr',
    columnGap: space.md,
    rowGap: space.sm,
    margin: 0,
    fontSize: 14,
    alignItems: 'center',
    '@media (max-width: 640px)': { gridTemplateColumns: '1fr', rowGap: 2 },
  },
  dt: { color: colors.textMuted, fontWeight: 600, fontSize: 13 },
  dd: { margin: 0, minWidth: 0, fontVariantNumeric: 'tabular-nums' },
  hashRow: { display: 'flex', gap: space.sm, alignItems: 'center', flexWrap: 'wrap' },
  hash: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12.5, wordBreak: 'break-all', flex: '1 1 260px' },
});

// a API pode responder vazio ou parcial: só mostra o que veio de verdade
function validInfo(i: ActivatorInfo | null): i is ActivatorInfo {
  return !!i && typeof i.version === 'string' && i.version.length > 0;
}
function sizeKb(bytes: unknown): string | null {
  return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0
    ? `${Math.round(bytes / 1024).toLocaleString('pt-BR')} KB`
    : null;
}

export function Activator() {
  const [info, setInfo] = useState<ActivatorInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .activatorInfo()
      .then(setInfo)
      .catch((e) =>
        setErr(e instanceof ApiError ? e.message : 'Falha ao consultar o ativador'),
      );
  }, []);

  async function download() {
    setErr(null);
    setBusy(true);
    try {
      await api.downloadActivatorJar();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao baixar o JAR');
    } finally {
      setBusy(false);
    }
  }

  const ok = validInfo(info);
  const size = ok ? sizeKb(info.bytes) : null;

  return (
    <div {...stylex.props(s.grid)}>
      <PageHeader
        title="Ativador do ERP"
        lede="Componente Java que permite ao MCP gravar dicionário por dentro do ERP e limpar o cache de eventos. Instale a mesma versão em todos os nós do ambiente."
      />
      {err && <Alert kind="err">{err}</Alert>}
      {info && !ok && !err && (
        <Alert kind="warn">
          O servidor não informou a versão do ativador. Tente de novo em instantes; se continuar,
          avise quem mantém o portal.
        </Alert>
      )}

      <Card>
        <div {...stylex.props(ui.stack)}>
          <dl {...stylex.props(s.facts)}>
            <dt {...stylex.props(s.dt)}>Versão</dt>
            <dd {...stylex.props(s.dd)}>
              <strong>{ok ? info.version : '—'}</strong>
            </dd>
            {ok && info.fileName && (
              <>
                <dt {...stylex.props(s.dt)}>Arquivo</dt>
                <dd {...stylex.props(s.dd)}>
                  {info.fileName}
                  {size ? ` · ${size}` : ''}
                </dd>
              </>
            )}
            {ok && info.sha256 && (
              <>
                <dt {...stylex.props(s.dt)}>SHA-256</dt>
                <dd {...stylex.props(s.dd, s.hashRow)}>
                  <code {...stylex.props(s.hash)}>{info.sha256}</code>
                  <CopyButton value={info.sha256} label="Copiar SHA-256" variant="ghost" />
                </dd>
              </>
            )}
          </dl>
          <div {...stylex.props(s.row)}>
            <Button variant="primary" onClick={download} disabled={busy || !ok}>
              {busy ? 'Baixando…' : `Baixar JAR${ok ? ` ${info.version}` : ''}`}
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <div {...stylex.props(ui.stack)}>
          <strong>Como instalar</strong>
          <ol {...stylex.props(s.steps)}>
            <li>Baixe o JAR acima e confira o SHA-256.</li>
            <li>
              No ERP, em <strong>Configurações</strong>, abra <strong>Módulos Adicionais</strong> e
              envie o JAR. Em cluster, faça em <strong>cada nó</strong>.
            </li>
            <li>
              No <strong>Construtor de Telas</strong>, crie um{' '}
              <strong>Botão de Ação</strong> do tipo <em>Rotina Java</em>, com{' '}
              <strong>Controla Acesso = Sim</strong>, para cada função que for&nbsp;usar:
            </li>
          </ol>
          <div {...stylex.props(s.kv)}>
            <span {...stylex.props(ui.muted)}>Gravação de dicionário:</span>
            <code {...stylex.props(ui.mono)}>{ACTIVATOR_CLASSES.McpRelayAction}</code>
          </div>
          <div {...stylex.props(s.kv)}>
            <span {...stylex.props(ui.muted)}>Cache de eventos:</span>
            <code {...stylex.props(ui.mono)}>
              {ACTIVATOR_CLASSES.ModuleActivationAction}
            </code>
          </div>
          <ol {...stylex.props(s.steps)} start={4}>
            <li>
              No cadastro do cliente, use <strong>“Localizar no ERP”</strong> para
              preencher o código de cada botão (IDBTNACAO), ou digite&nbsp;manualmente.
            </li>
          </ol>
        </div>
      </Card>
    </div>
  );
}
