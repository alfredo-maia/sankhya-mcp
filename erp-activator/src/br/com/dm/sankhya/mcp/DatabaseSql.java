package br.com.dm.sankhya.mcp;

/** Database product comes from the active JDBC connection, not caller input. */
final class DatabaseSql {
    static String moduleLock(String product) {
        if ("Oracle".equalsIgnoreCase(product)) return "SELECT CODMODULO FROM TSIMOD WHERE CODMODULO = ? FOR UPDATE";
        if ("Microsoft SQL Server".equalsIgnoreCase(product)) return "SELECT CODMODULO FROM TSIMOD WITH (UPDLOCK, HOLDLOCK, NOWAIT) WHERE CODMODULO = ?";
        throw new IllegalArgumentException("Banco nao suportado pelo ativador: " + product);
    }
}
