import { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, CARGO_LABEL, formatPhone, type Cargo, type UserPublic } from '../api';
import { Alert, Button, Drawer, Field, Input, ui } from '../ui';

const s = stylex.create({
  check: { display: 'flex', alignItems: 'flex-start', gap: space.sm, fontSize: 14, cursor: 'pointer', lineHeight: 1.4 },
  checkBox: { marginTop: 3, accentColor: colors.primary },
  hint: { fontSize: 13, color: colors.textMuted },
  footErr: { color: colors.danger, fontSize: 13, marginRight: 'auto' },
});

const CARGOS: Cargo[] = ['diretor', 'gerente', 'supervisor', 'usuario'];

/** Todos que respondem (direta ou indiretamente) a `id`: não podem ser escolhidos como superior. */
function descendants(users: UserPublic[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const u of users) {
      if (u.reportsTo && out.has(u.reportsTo) && !out.has(u.id)) {
        out.add(u.id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * Perfil do usuário: telefone (WhatsApp), "Permite WhatsApp", cargo e superior.
 * O portal confere telefone único (com ou sem o 9), superior da mesma empresa e
 * hierarquia sem ciclo; aqui só ajudamos a não errar.
 */
export function UserProfileDrawer({
  user,
  users,
  onClose,
  onSaved,
}: {
  user: UserPublic | null;
  users: UserPublic[];
  onClose: () => void;
  onSaved: (u: UserPublic) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [wa, setWa] = useState(false);
  const [cargo, setCargo] = useState<Cargo | ''>('');
  const [boss, setBoss] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    setName(user.name || user.username);
    setPhone(user.phone ? formatPhone(user.phone) : '');
    setWa(user.whatsappAllowed === true);
    setCargo(user.cargo ?? '');
    setBoss(user.reportsTo ?? '');
    setErr(null);
  }, [user]);

  const blocked = useMemo(() => (user ? descendants(users, user.id) : new Set<string>()), [user, users]);
  const bosses = users.filter((u) => !blocked.has(u.id) && u.active);
  // com acessos dados pelo administrador, quem muda o telefone entraria no lugar da pessoa
  const semTelefone = user?.pode?.entrar === false;
  const waWithoutPhone = wa && !phone.trim();

  async function save() {
    if (!user) return;
    setErr(null);
    setBusy(true);
    try {
      // só o que mudou: o que a tela não mostra (superior de fora do alcance) não se perde
      const mudou = <T,>(novo: T, era: T) => (novo === era ? undefined : novo);
      const saved = await api.setUserProfile(user.id, {
        name: name.trim(),
        phone: mudou(phone.trim() || null, user.phone ? formatPhone(user.phone) : null),
        whatsappAllowed: mudou(wa, user.whatsappAllowed === true),
        cargo: mudou(cargo || null, user.cargo ?? null),
        reportsTo: mudou(boss || null, user.reportsTo ?? null),
      });
      onSaved(saved);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível salvar o perfil.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={user !== null}
      onClose={() => !busy && onClose()}
      title={user ? `Perfil de ${user.username}` : 'Perfil'}
      size="sm"
      footer={
        <>
          {err && (
            <span {...stylex.props(s.footErr)} role="alert">
              {err}
            </span>
          )}
          <Button variant="primary" onClick={save} disabled={busy || waWithoutPhone || !name.trim()}>
            {busy ? 'Salvando…' : 'Salvar perfil'}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
        </>
      }
    >
      <Field label="Nome">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      </Field>
      <Field label="Telefone (WhatsApp)" hint="Com DDD. É deste número que a pessoa conversa com o WhatsApp da empresa.">
        <Input
          inputMode="tel"
          autoComplete="off"
          value={phone}
          disabled={semTelefone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="(62) 99123-0496"
          maxLength={30}
        />
      </Field>
      <label {...stylex.props(s.check)}>
        <input
          type="checkbox"
          checked={wa}
          disabled={semTelefone}
          onChange={(e) => setWa(e.target.checked)}
          {...stylex.props(s.checkBox)}
        />
        <span>
          <strong>Permite WhatsApp</strong>
          <br />
          <span {...stylex.props(s.hint)}>
            Consulta só leitura pelo número da empresa, nas empresas a que tem acesso e com o
            recurso ligado. Sem isso, as mensagens dele são ignoradas.
          </span>
        </span>
      </label>
      {semTelefone && <Alert kind="warn">Esta pessoa tem acessos dados pelo administrador: só ele muda o telefone e o WhatsApp.</Alert>}
      {waWithoutPhone && <Alert kind="warn">Para permitir o WhatsApp, informe o telefone.</Alert>}
      <Field label="Cargo" hint="Define quem vê as consultas de quem na aba Consultas.">
        <select value={cargo} onChange={(e) => setCargo(e.target.value as Cargo | '')} {...stylex.props(ui.input)}>
          <option value="">Não informado</option>
          {CARGOS.map((c) => (
            <option key={c} value={c}>
              {CARGO_LABEL[c]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Responde a" hint="O superior vê as consultas desta pessoa. Precisa ter acesso a uma das mesmas empresas.">
        <select value={boss} onChange={(e) => setBoss(e.target.value)} {...stylex.props(ui.input)}>
          <option value="">Ninguém</option>
          {bosses.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name && u.name !== u.username ? `${u.name} (${u.username})` : u.username}
              {u.cargo ? ` — ${CARGO_LABEL[u.cargo]}` : ''}
            </option>
          ))}
        </select>
      </Field>
    </Drawer>
  );
}
