// O navegador não pode preencher credenciais de ERP/VPN com o login do portal.
//
// Caso real (19/12/2026): ao editar um cliente, "Usuário do ERP" e "Senha do ERP" vinham em branco
// (o portal nunca mostra o valor salvo) e sem autocomplete. O Chrome enxergava um formulário de
// login e preenchia o usuário e a senha salvos para o portal ("alfredo"). Ao salvar, essa dupla
// virava a credencial do ERP do cliente. O teste lê os .tsx do portal (sem navegador) e trava:
//   1. todo campo type="password" declara autoComplete (login usa current-password/one-time-code,
//      os demais new-password, que o Chrome respeita);
//   2. os campos de credencial que o MCP usa no ERP e na VPN usam off (usuário/id) e new-password
//      (segredos), e na edição dizem que em branco mantém o valor atual.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../portal/web/src/', import.meta.url));
const arquivos = (dir) => readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? arquivos(p) : (p.endsWith('.tsx') ? [p] : []);
});

/** Cada <Input ...> ou <input ...> com o texto dos atributos (até o primeiro "/>" ou ">" de fechamento). */
function campos(src) {
    const out = [];
    const re = /<(Input|input)\b/g;
    let m;
    while ((m = re.exec(src))) {
        let i = m.index + m[0].length, nivel = 0;
        for (; i < src.length; i++) {
            const c = src[i];
            if (c === '{') nivel++;
            else if (c === '}') nivel--;
            else if (c === '>' && nivel === 0) break;
        }
        const attrs = src.slice(m.index, i + 1);
        out.push({ attrs, linha: src.slice(0, m.index).split('\n').length });
    }
    return out;
}
const autoComplete = (attrs) => attrs.match(/autoComplete="([^"]+)"/)?.[1];

// 1. nenhum campo de senha sem autoComplete
const PERMITIDOS = new Set(['new-password', 'current-password', 'one-time-code']);
let senhas = 0;
for (const f of arquivos(web)) {
    const rel = path.relative(web, f);
    for (const { attrs, linha } of campos(readFileSync(f, 'utf8'))) {
        // fixo (type="password") ou alternado pelo botão de mostrar (type={show ? 'text' : 'password'})
        if (!/type=("password"|\{[^}]*'password'[^}]*\})/.test(attrs)) continue;
        senhas++;
        const ac = autoComplete(attrs);
        assert.ok(ac, `${rel}:${linha}: campo de senha sem autoComplete (o Chrome preenche com o login do portal)`);
        assert.ok(PERMITIDOS.has(ac), `${rel}:${linha}: autoComplete="${ac}" em campo de senha`);
        // só as telas de login podem pedir a senha salva do portal
        if (ac === 'current-password') assert.match(rel, /Login\.tsx$/, `${rel}:${linha}: current-password fora da tela de login`);
    }
}
assert.ok(senhas >= 6, `esperava achar os campos de senha do portal, achou ${senhas}`);

// 2. credenciais que o MCP usa: usuário/id com off, segredo com new-password, e dica de "mantém"
const ESPERADO = {
    'pages/Clients.tsx': { erpUser: 'off', erpPassword: 'new-password', gwClientId: 'off', gwClientSecret: 'new-password', gwToken: 'new-password' },
};
for (const [rel, porCampo] of Object.entries(ESPERADO)) {
    const lista = campos(readFileSync(path.join(web, rel), 'utf8'));
    for (const [campo, ac] of Object.entries(porCampo)) {
        const achado = lista.find(({ attrs }) => attrs.includes(`data-field="${campo}"`));
        assert.ok(achado, `${rel}: campo ${campo} não encontrado`);
        assert.equal(autoComplete(achado.attrs), ac, `${rel}:${achado.linha}: ${campo} deve ter autoComplete="${ac}"`);
        assert.match(achado.attrs, /placeholder=\{editing \? 'deixe em branco para manter'/, `${rel}:${achado.linha}: ${campo} sem a dica de manter na edição`);
    }
}
const vpn = campos(readFileSync(path.join(web, 'pages/VpnNetworks.tsx'), 'utf8'));
assert.equal(autoComplete(vpn.find(({ attrs }) => attrs.includes('value={form.username}')).attrs), 'off');
assert.equal(autoComplete(vpn.find(({ attrs }) => attrs.includes('value={form.password}')).attrs), 'new-password');

// 3. na edição, segredo em branco não vai no pedido (mantém o salvo)
const clients = readFileSync(path.join(web, 'pages/Clients.tsx'), 'utf8');
assert.match(clients, /if \(!gwOnly && \(!editing \|\| form\.erpUser\)\) dto\.erpUser = form\.erpUser;/);
assert.match(clients, /if \(!gwOnly && \(!editing \|\| form\.erpPassword\)\) dto\.erpPassword = form\.erpPassword;/);

console.log(`portal-autofill-credenciais: ok (${senhas} campos de senha conferidos)`);
