import { useCallback, useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type ErpLinkCompany } from '../api';
import { Alert, Button, EnvBadge, Field, Input, Status, ui } from '../ui';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  wrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.md,
    paddingTop: space.md,
    borderTop: `1px solid ${colors.border}`,
  },
  title: { fontWeight: 700, fontSize: 14, margin: 0 },
  lede: { margin: 0, fontSize: 14, lineHeight: 1.5, color: colors.textMuted, maxWidth: '68ch' },
  company: { display: 'flex', flexDirection: 'column', gap: space.sm },
  row: { display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap', fontSize: 14 },
  name: { fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: space.sm },
  muted: { fontSize: 13, color: colors.textMuted },
  push: { marginLeft: 'auto', display: 'flex', gap: space.md },
  form: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 200px) minmax(0, 200px) auto',
    gap: space.md,
    alignItems: 'end',
    [MOBILE]: { gridTemplateColumns: '1fr' },
  },
});

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

/**
 * "Seu usuário do Sankhya", dentro do cartão do WhatsApp: a pessoa prova, com login e senha do
 * Sankhya, qual é o usuário dela no ERP. O portal guarda só o código; a senha não fica em lugar nenhum.
 */
export function ErpLinkSection({ clientIds }: { clientIds: string[] }) {
  const [companies, setCompanies] = useState<ErpLinkCompany[] | null>(null);

  const load = useCallback(async () => {
    try {
      setCompanies(await api.myErpLinks());
    } catch {
      setCompanies(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = (companies ?? []).filter((c) => clientIds.includes(c.id));
  if (shown.length === 0) return null;

  return (
    <section {...stylex.props(s.wrap)} aria-labelledby="erp-link-title">
      <h3 id="erp-link-title" {...stylex.props(s.title)}>Seu usuário do Sankhya</h3>
      <p {...stylex.props(s.lede)}>
        O assistente vai mostrar só o que o seu usuário do Sankhya pode ver. Confirme qual é o seu entrando uma
        vez com o login e a senha do Sankhya. A senha não fica guardada.
      </p>
      {shown.map((c) => (
        <CompanyLink key={c.id} company={c} onChange={load} showName={shown.length > 1} />
      ))}
    </section>
  );
}

function CompanyLink({ company, onChange, showName }: { company: ErpLinkCompany; onChange: () => Promise<void>; showName: boolean }) {
  const [editing, setEditing] = useState(false);
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const id = company.id.slice(0, 8);
  const label = showName ? (
    <span {...stylex.props(s.name)}>
      {company.name} <EnvBadge environment={company.environment} />
    </span>
  ) : null;

  async function confirm() {
    setErr(null);
    if (!login.trim() || !password) {
      setErr('Informe o login e a senha do Sankhya.');
      return;
    }
    setBusy(true);
    try {
      await api.linkErp({ clientId: company.id, login: login.trim(), password });
      setEditing(false);
      setLogin('');
      await onChange();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível falar com o portal. Tente de novo.');
    } finally {
      setPassword(''); // nunca fica na tela depois da tentativa
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setErr(null);
    try {
      await api.unlinkErp(company.id);
      await onChange();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível falar com o portal. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  if (company.link && !editing) {
    return (
      <div {...stylex.props(s.company)}>
        <div {...stylex.props(s.row)}>
          {label}
          <Status tone="ok">
            {company.link.nomeUsu} (cód. {company.link.codUsu})
          </Status>
          <span {...stylex.props(s.muted)}>conferido em {fmtDate(company.link.verifiedAt)}</span>
          <span {...stylex.props(s.push)}>
            <button type="button" onClick={() => setEditing(true)} disabled={busy} {...stylex.props(ui.textAction)}>
              Trocar
            </button>
            <button type="button" onClick={remove} disabled={busy} {...stylex.props(ui.textAction, ui.textActionDanger)}>
              Remover
            </button>
          </span>
        </div>
        {err && <Alert kind="err">{err}</Alert>}
      </div>
    );
  }

  return (
    <div {...stylex.props(s.company)}>
      {label && <div {...stylex.props(s.row)}>{label}{!company.link && <Status tone="warn">não confirmado</Status>}</div>}
      <form
        {...stylex.props(s.form)}
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <Field label="Login do Sankhya">
          <Input
            id={`erp-login-${id}`}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={40}
            value={login}
            onChange={(e) => setLogin(e.target.value)}
          />
        </Field>
        <Field label="Senha do Sankhya">
          <Input
            id={`erp-pass-${id}`}
            type="password"
            autoComplete="off"
            maxLength={200}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <span {...stylex.props(s.row)}>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Conferindo…' : 'Confirmar usuário'}
          </Button>
          {editing && (
            <button type="button" onClick={() => { setEditing(false); setErr(null); setPassword(''); }} {...stylex.props(ui.textAction)}>
              Cancelar
            </button>
          )}
        </span>
      </form>
      {err && <Alert kind="err">{err}</Alert>}
    </div>
  );
}
