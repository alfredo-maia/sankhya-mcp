// Metadado do ambiente; nunca inferir banco pelo nome do cliente ou pelo cluster.
export function databaseType(value = process.env.SANKHYA_DB_TYPE) {
    const type = String(value || '').trim().toLowerCase();
    if (!['oracle', 'sqlserver'].includes(type)) {
        throw new Error('Banco não configurado: defina databaseType no perfil do gateway ou SANKHYA_DB_TYPE=oracle|sqlserver no MCP direto. Nenhuma escrita DMEXE enviada.');
    }
    return type;
}

export function sqlServerText(value) {
    if (typeof value !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw new Error('Texto inválido.');
    // UTF-16LE preserva Unicode e mantém aspas/metacaracteres fora do código SQL.
    const bytes = Buffer.from(value, 'utf16le');
    const parts = [];
    for (let start = 0; start < bytes.length; start += 6000) parts.push(`CONVERT(nvarchar(max), 0x${bytes.subarray(start, start + 6000).toString('hex')})`);
    return parts.length ? `(${parts.join(' + ')})` : "CAST(N'' AS nvarchar(max))";
}
