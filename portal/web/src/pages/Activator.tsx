import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { space } from '../tokens.stylex';
import { api, ApiError, ACTIVATOR_CLASSES, type ActivatorInfo } from '../api';
import { Button, Card, Alert, ui } from '../ui';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  steps: { display: 'flex', flexDirection: 'column', gap: space.sm, margin: 0, paddingLeft: '1.2rem' },
  row: { display: 'flex', gap: space.sm, alignItems: 'center', flexWrap: 'wrap' },
  kv: { display: 'flex', gap: space.sm, flexWrap: 'wrap', fontSize: 13.5 },
});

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

  return (
    <div {...stylex.props(s.grid)}>
      <h1 {...stylex.props(ui.h1)}>Ativador do ERP</h1>
      {err && <Alert kind="err">{err}</Alert>}

      <Card>
        <div {...stylex.props(ui.stack)}>
          <strong>Download</strong>
          <span {...stylex.props(ui.muted)}>
            Componente Java que permite ao MCP gravar dicionário por dentro do ERP
            (relay) e limpar o cache de eventos. Instale a mesma versão em todos os
            nós do ambiente.
          </span>
          <div {...stylex.props(s.kv)}>
            <span {...stylex.props(ui.muted)}>Versão:</span>
            <strong>{info ? info.version : '—'}</strong>
          </div>
          {info?.sha256 && (
            <div {...stylex.props(s.kv)}>
              <span {...stylex.props(ui.muted)}>SHA-256:</span>
              <span {...stylex.props(ui.mono)}>{info.sha256}</span>
            </div>
          )}
          <div {...stylex.props(s.row)}>
            <Button variant="primary" onClick={download} disabled={busy || !info}>
              {busy ? 'Baixando…' : `Baixar JAR${info ? ` ${info.version}` : ''}`}
            </Button>
            {info && (
              <span {...stylex.props(ui.muted)}>
                {info.fileName} · {(info.bytes / 1024).toFixed(0)} KB
              </span>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <div {...stylex.props(ui.stack)}>
          <strong>Como instalar</strong>
          <ol {...stylex.props(s.steps)}>
            <li>Baixe o JAR acima e confira o SHA-256.</li>
            <li>
              No ERP, abra <strong>Configurações → Módulos Adicionais</strong> e envie
              o JAR. Em cluster, faça em <strong>cada nó</strong>.
            </li>
            <li>
              No <strong>Construtor de Telas</strong>, crie um{' '}
              <strong>Botão de Ação</strong> do tipo <em>Rotina Java</em>, com{' '}
              <strong>Controla Acesso = Sim</strong>, para cada função que for usar:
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
              preencher o IDBTNACAO de cada botão — ou digite manualmente.
            </li>
          </ol>
        </div>
      </Card>
    </div>
  );
}
