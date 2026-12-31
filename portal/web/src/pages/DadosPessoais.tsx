import { useCallback, useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { ApiError, req, type FeaturesConfig } from '../api';
import { avisoProtecao, avisos, dicaMedicao, filtro, linhas, percentual, semMedicao, type Periodo, type RespostaDados } from '../dados-pessoais';
import { segurancaDoCadastro, type SegurancaForm } from '../seguranca';
import { Alert, Badge, Button, Field, LoadError, Section, Segmented, Skeleton, Switch, ui } from '../ui';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  coluna: { gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: space.md, maxWidth: 640, minWidth: 0 },
  barra: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  fatos: { margin: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto' },
  fato: { padding: `${space.sm} 0`, borderBottom: `1px solid ${colors.border}`, fontSize: 14, margin: 0 },
  valor: { textAlign: 'right', paddingLeft: space.md, fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
  alerta: { color: colors.danger },
  tabela: { width: '100%', borderCollapse: 'collapse', fontSize: 14 },
  th: { textAlign: 'left', fontSize: 12.5, fontWeight: 600, color: colors.textMuted, padding: `${space.sm} 0`, borderBottom: `1px solid ${colors.border}` },
  td: { padding: `${space.sm} 0`, borderBottom: `1px solid ${colors.border}`, fontWeight: 400, textAlign: 'left' },
  num: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  tipo: { width: 120, [MOBILE]: { width: 92 } },
});

const PERIODOS: { id: Periodo; label: string }[] = [
  { id: '1', label: '24 horas' },
  { id: '7', label: '7 dias' },
  { id: '30', label: '30 dias' },
];
const n = (v: number) => v.toLocaleString('pt-BR');

/**
 * Aba "Dados pessoais" da empresa: liga a proteção e a medição (salvas com o resto do cadastro) e
 * mostra quanto dado pessoal o MCP entregou à IA. Só categorias e números.
 */
export function DadosPessoais({
  clientId,
  form,
  features,
  mudaSegredos,
  onChange,
}: {
  clientId: string;
  form: SegurancaForm;
  /** Como está no cadastro, antes de salvar a mudança. */
  features: FeaturesConfig | null | undefined;
  /** Só o Master liga e desliga a proteção de senhas. */
  mudaSegredos: boolean;
  onChange: (p: Partial<SegurancaForm>) => void;
}) {
  const cadastro = segurancaDoCadastro(features);
  const ligada = form.secDados;
  const salva = cadastro.secDados;
  const mudouProtecao = form.secMascarar !== cadastro.secMascarar || form.secBloquear !== cadastro.secBloquear || form.secSegredos !== cadastro.secSegredos;
  const [periodo, setPeriodo] = useState<Periodo>('7');
  const [dados, setDados] = useState<RespostaDados | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const pedido = useRef(0);

  const load = useCallback(async () => {
    const este = ++pedido.current;
    setLoadErr(null);
    setDados(null);
    try {
      const f = filtro(clientId, periodo);
      const r = await req<RespostaDados>('GET', `/me/consultas/dados-pessoais?${new URLSearchParams({ empresa: f.empresa!, de: f.de! })}`);
      if (este === pedido.current) setDados(r);
    } catch (e) {
      if (este === pedido.current) setLoadErr(e instanceof ApiError ? e.message : 'Não foi possível carregar a medição.');
    }
  }, [clientId, periodo]);

  useEffect(() => {
    void load();
    return () => {
      pedido.current++;
    };
  }, [load]);

  const r = dados?.empresas.find((x) => x.clientId === clientId);
  const cats = r ? linhas(r) : [];

  return (
    <>
      <Section
        title="Proteção"
        desc="O que o MCP esconde antes de responder aos agentes de IA, como Claude, Codex e Cursor. Nome, razão social, PDF, planilha e o que a pessoa cola na conversa não são protegidos."
      >
        <div {...stylex.props(s.coluna)}>
          <Field
            label="Mascarar dados pessoais"
            hint="CPF, CNPJ, telefone, e-mail, endereço e salário chegam como [protegido]. O agente não consegue ler nem conferir esses dados. No WhatsApp já é sempre assim."
          >
            <Switch checked={form.secMascarar} onChange={(v) => onChange({ secMascarar: v })} on="Ligada" off="Desligada" />
          </Field>
          <Field
            label="Bloquear dados sensíveis"
            hint="Saúde, sindicato, raça, religião, biometria e política. O pedido que cita um desses campos é recusado. Vale também no WhatsApp."
          >
            <Switch checked={form.secBloquear} onChange={(v) => onChange({ secBloquear: v })} on="Ligado" off="Desligado" />
          </Field>
          <Field
            label="Proteger senhas e chaves"
            hint={`Senhas, tokens e chaves guardados no Sankhya chegam como [protegido]. No WhatsApp é sempre assim.${mudaSegredos ? '' : ' Seu perfil não muda esta opção.'}`}
          >
            <Switch checked={form.secSegredos} onChange={(v) => onChange({ secSegredos: v })} disabled={!mudaSegredos} on="Ligada" off="Desligada" />
          </Field>
          {!form.secSegredos && (
            <Alert kind="warn">
              Com a proteção desligada, senhas, tokens e chaves desta empresa podem aparecer na conversa, passar pelo fornecedor da IA e ficar no histórico. Desligue só pelo tempo necessário.
            </Alert>
          )}
          {mudouProtecao ? (
            <Alert kind="warn">{avisoProtecao(true)}</Alert>
          ) : (
            <span {...stylex.props(ui.muted)}>{avisoProtecao(false)}</span>
          )}
        </div>
      </Section>
      <Section
        divider
        title="Medição de dados pessoais"
        desc="Conta quantos dados pessoais, como CPF, nome, salário e saúde, o MCP entrega aos agentes de IA desta empresa. Guarda só números, nunca o valor. O que a proteção esconde não entra na conta."
      >
        <Field
          label="Medição"
          hint={dicaMedicao(ligada, salva)}
        >
          <Switch checked={ligada} onChange={(v) => onChange({ secDados: v })} on="Ligada" off="Desligada" />
        </Field>
      </Section>
      <Section title="O que foi entregue à IA" divider>
        <div {...stylex.props(s.coluna)}>
          <div {...stylex.props(s.barra)}>
            <Segmented label="Período" items={PERIODOS} value={periodo} onChange={setPeriodo} />
            <Button onClick={load}>Atualizar</Button>
          </div>
          {loadErr && <LoadError message={loadErr} onRetry={load} />}
          {!dados && !loadErr && (
            <div aria-busy="true" aria-label="Carregando a medição" role="region">
              {[0, 1, 2].map((i) => (
                <div key={i} {...stylex.props(s.fato)} aria-hidden="true">
                  <Skeleton width="60%" height={14} />
                </div>
              ))}
            </div>
          )}
          {dados &&
            avisos(dados, r).map((a) => (
              <Alert key={a} kind="warn" live={false}>
                {a}
              </Alert>
            ))}
          {dados && !r && (
            <span {...stylex.props(ui.muted)} role="status">
              {semMedicao(dados, salva)}
            </span>
          )}
          {dados && r && (
            <>
              <dl {...stylex.props(s.fatos)}>
                <dt {...stylex.props(s.fato)}>Consultas medidas</dt>
                <dd {...stylex.props(s.fato, s.valor)}>{n(r.chamadasMedidas)}</dd>
                <dt {...stylex.props(s.fato)}>Com dado pessoal</dt>
                <dd {...stylex.props(s.fato, s.valor)}>
                  {n(r.comDadoPessoal)} ({percentual(r.comDadoPessoal, r.chamadasMedidas)})
                </dd>
                <dt {...stylex.props(s.fato)}>Com dado sensível (a meta é zero)</dt>
                <dd {...stylex.props(s.fato, s.valor, r.comDadoSensivel > 0 && s.alerta)}>
                  {n(r.comDadoSensivel)} ({percentual(r.comDadoSensivel, r.chamadasMedidas)})
                </dd>
              </dl>
              {cats.length > 0 ? (
                <table {...stylex.props(s.tabela)}>
                  <thead>
                    <tr>
                      <th scope="col" {...stylex.props(s.th)}>Tipo de dado</th>
                      <th scope="col" {...stylex.props(s.th, s.tipo)}>Na LGPD</th>
                      <th scope="col" {...stylex.props(s.th, s.num)}>Valores entregues</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cats.map((c) => (
                      <tr key={c.id}>
                        <th scope="row" {...stylex.props(s.td)}>{c.nome}</th>
                        <td {...stylex.props(s.td, s.tipo)}>
                          <Badge tone={c.sensivel ? 'err' : 'off'}>{c.sensivel ? 'Sensível' : 'Pessoal'}</Badge>
                        </td>
                        <td {...stylex.props(s.td, s.num)}>{n(c.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <span {...stylex.props(ui.muted)}>Nenhum dado pessoal reconhecido nas consultas medidas.</span>
              )}
              <span {...stylex.props(ui.muted)}>
                O mesmo dado conta de novo a cada consulta. Zero não prova ausência: doença escrita em texto livre, por exemplo, não é percebida.
              </span>
            </>
          )}
        </div>
      </Section>
    </>
  );
}
