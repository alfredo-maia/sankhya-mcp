import * as stylex from '@stylexjs/stylex';
import { space } from '../tokens.stylex';
import { SEGURANCA_TRAVADA, SESSAO_PADRAO_HORAS, type SegurancaForm } from '../seguranca';
import { Alert, Field, Input, Section, ui } from '../ui';

const s = stylex.create({
  formGrid: {
    gridColumn: '1 / -1',
    display: 'grid',
    gridTemplateColumns: {
      default: 'repeat(2, minmax(0, 1fr))',
      '@media (max-width: 640px)': 'minmax(0, 1fr)',
    },
    gap: space.md,
    alignItems: 'start',
  },
});

/** Aba "Segurança" da empresa em Integrações. */
export function SegurancaEmpresa({
  form,
  travada,
  onChange,
}: {
  form: SegurancaForm;
  /** Cliente recebido do administrador: só ele muda. */
  travada?: boolean;
  onChange: (patch: Partial<SegurancaForm>) => void;
}) {
  return (
    <Section
      title="Segurança de acesso"
      desc="Quanto tempo um agente conectado por login fica autorizado, se esta empresa ainda aceita tokens fixos e se as consultas seguem as permissões do Sankhya."
    >
      {travada && <Alert kind="warn">{SEGURANCA_TRAVADA}</Alert>}
      <fieldset disabled={travada} {...stylex.props(s.formGrid, ui.fieldsetLimpo)}>
        <Field
          label="Duração do login do agente (horas)"
          hint={`Depois desse prazo o agente pede login de novo, mesmo em uso. Vazio usa o padrão (${SESSAO_PADRAO_HORAS} h). De 1 a 24.`}
        >
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={24}
            value={form.secSessionHours}
            onChange={(e) => onChange({ secSessionHours: e.target.value })}
            placeholder={String(SESSAO_PADRAO_HORAS)}
          />
        </Field>
        <Field
          label="Aceitar token fixo"
          hint="Desligado, só entram agentes conectados por login (com 2FA). Tokens fixos desta empresa param na hora; o assistente do WhatsApp continua."
        >
          <select
            value={form.secOauthOnly ? 'nao' : 'sim'}
            onChange={(e) => onChange({ secOauthOnly: e.target.value === 'nao' })}
            {...stylex.props(ui.input)}
          >
            <option value="sim">Aceitar (token fixo e login)</option>
            <option value="nao">Só login</option>
          </select>
        </Field>
        <Field
          label="Permissões do Sankhya nas consultas"
          hint="Ligada, cada leitura pelo MCP segue as telas que o usuário do Sankhya da pessoa pode consultar, e tabelas sem tela (como ALL_TRIGGERS) ficam só para o SUP. Desligada, agentes e pessoas leem tudo desta empresa pelo MCP. O assistente do WhatsApp segue a trava sempre."
        >
          <select
            value={form.secErpPermissions ? 'sim' : 'nao'}
            onChange={(e) => onChange({ secErpPermissions: e.target.value === 'sim' })}
            {...stylex.props(ui.input)}
          >
            <option value="sim">Aplicar (padrão)</option>
            <option value="nao">Não aplicar no MCP</option>
          </select>
        </Field>
        <Field
          label="Central de Certificações do Sankhya"
          hint="Regras que limitam as linhas que cada usuário vê, como empresa e centro de resultado. Observar anota na auditoria o que mudaria, sem alterar as respostas. Aplicar mostra a cada pessoa só as linhas do usuário dela e libera tabelas filhas das telas que ela acessa. Vale a partir da próxima conexão."
        >
          <select
            value={form.secCentral}
            onChange={(e) => onChange({ secCentral: e.target.value as SegurancaForm['secCentral'] })}
            {...stylex.props(ui.input)}
          >
            <option value="desligada">Desligada (padrão)</option>
            <option value="observar">Observar, sem filtrar</option>
            <option value="aplicar">Aplicar</option>
          </select>
        </Field>
      </fieldset>
    </Section>
  );
}
