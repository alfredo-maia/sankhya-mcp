import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type ClientPublic, type UserPublic } from '../api';
import { precisaDeConcessao } from '../perfil';
import { Alert, Button, Drawer, EnvBadge, ui } from '../ui';

const s = stylex.create({
  lista: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' },
  item: { display: 'flex', flexDirection: 'column', gap: space.sm, padding: `${space.sm} 0`, borderBottom: `1px solid ${colors.border}` },
  nome: { display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap', fontSize: 14, overflowWrap: 'anywhere' },
  opcao: { display: 'flex', alignItems: 'flex-start', gap: space.sm, fontSize: 13, lineHeight: 1.45 },
});

type Opcoes = { dadosPessoais: boolean; folha: boolean };
const NADA: Opcoes = { dadosPessoais: false, folha: false };
const OPCOES = [
  ['dadosPessoais', 'Pode ver dados pessoais', 'telefone, e-mail, endereço e CPF'],
  ['folha', 'Pode ver valores da folha', 'salário e valores por funcionário'],
] as const;

/** O que a pessoa recebe na conversa com a IA, por cliente (docs/specs/221-permissao-dados-pessoais.md). */
export function DadosDaPessoa({ pessoa, clientes, acessa, onClose, onSaved }: {
  pessoa: UserPublic | null;
  clientes: ClientPublic[];
  /** A pessoa tem acesso gravado a este cliente? */
  acessa: (clientId: string) => boolean;
  onClose: () => void;
  onSaved: (texto: string) => void;
}) {
  const [gravadas, setGravadas] = useState<Record<string, Opcoes> | null>(null);
  const [mudadas, setMudadas] = useState<Record<string, Opcoes>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const id = pessoa?.id;

  useEffect(() => {
    setGravadas(null);
    setMudadas({});
    setErro(null);
    if (!id) return;
    let vale = true; // trocou de pessoa antes da resposta: descarta
    api.permissoesDados(id).then(
      (l) => vale && setGravadas(Object.fromEntries(l.map((p) => [p.clientId, { dadosPessoais: p.dadosPessoais, folha: p.folha }]))),
      (e) => vale && setErro(e instanceof ApiError ? e.message : 'Não foi possível carregar as permissões. Feche e abra de novo.'),
    );
    return () => { vale = false; };
  }, [id]);

  const lista = !pessoa ? [] : clientes.filter((c) => c.active && (pessoa.role === 'admin' || (!c.especial && (!precisaDeConcessao(pessoa.role) || acessa(c.id)))));
  const antes = (c: string) => gravadas?.[c] ?? NADA;
  const agora = (c: string) => mudadas[c] ?? antes(c);
  const mudou = lista.filter((c) => OPCOES.some(([k]) => agora(c.id)[k] !== antes(c.id)[k]));

  async function salvar() {
    if (!pessoa) return;
    setErro(null);
    setSalvando(true);
    try {
      for (const c of mudou) {
        const p = agora(c.id);
        await api.salvarPermissaoDados(pessoa.id, c.id, p);
        setGravadas((g) => ({ ...g, [c.id]: p })); // se parar no meio, o que já foi salvo não fica pendente
      }
      onSaved(`Dados na conversa de ${pessoa.username} salvos. Vale na próxima pergunta à IA.`);
    } catch (e) {
      setErro(`${e instanceof ApiError ? e.message : 'Falha de conexão.'} O que falta continua pendente; tente de novo.`);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Drawer
      open={pessoa !== null}
      onClose={() => !salvando && onClose()}
      title={pessoa ? `Dados na conversa de ${pessoa.username}` : 'Dados na conversa'}
      size="sm"
      footer={
        <>
          <Button variant="primary" onClick={salvar} disabled={salvando || mudou.length === 0}>{salvando ? 'Salvando…' : 'Salvar'}</Button>
          <Button variant="ghost" onClick={onClose} disabled={salvando}>Cancelar</Button>
        </>
      }
    >
      <span {...stylex.props(ui.muted)}>
        O que a IA entrega quando esta pessoa pede, no agente e no WhatsApp. Não libera tela negada no Sankhya nem mostra senhas.
      </span>
      <Alert kind="warn">O dado entregue passa pelo provedor de IA e fica no histórico da conversa. Ligue só para quem precisa.</Alert>
      {erro && <Alert kind="err">{erro}</Alert>}
      {!gravadas && !erro && <span {...stylex.props(ui.muted)}>Carregando…</span>}
      {gravadas && (
        <ul {...stylex.props(s.lista)}>
          {lista.map((c) => (
            <li key={c.id} {...stylex.props(s.item)}>
              <span {...stylex.props(s.nome)}>{c.name}<EnvBadge environment={c.environment} /></span>
              {OPCOES.map(([k, rotulo, oQue]) => (
                <label key={k} {...stylex.props(s.opcao)}>
                  <input
                    type="checkbox"
                    aria-label={`${rotulo} em ${c.name}`}
                    checked={agora(c.id)[k]}
                    disabled={salvando}
                    onChange={(e) => { const v = e.target.checked; setMudadas((m) => ({ ...m, [c.id]: { ...(m[c.id] ?? antes(c.id)), [k]: v } })); }}
                  />
                  <span>{rotulo} <span {...stylex.props(ui.muted)}>({oQue})</span></span>
                </label>
              ))}
            </li>
          ))}
          {lista.length === 0 && <li {...stylex.props(ui.muted)}>Esta pessoa ainda não tem acesso a nenhum cliente. Conceda primeiro em Acessos.</li>}
        </ul>
      )}
    </Drawer>
  );
}
