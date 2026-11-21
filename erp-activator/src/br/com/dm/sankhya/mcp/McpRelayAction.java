package br.com.dm.sankhya.mcp;

import br.com.sankhya.extensions.actionbutton.AcaoRotinaJava;
import br.com.sankhya.extensions.actionbutton.ContextoAcao;
import br.com.sankhya.jape.core.JapeSession;
import br.com.sankhya.jape.dao.JdbcWrapper;
import br.com.sankhya.modelcore.util.EntityFacadeFactory;
import org.json.JSONArray;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Relay interno do MCP Sankhya.
 *
 * Disparado por ActionButtonsSP.executeJava (igual ao ModuleActivationAction),
 * executa a operacao DENTRO do ERP, sob a sessao autenticada do usuario.
 * Como roda in-process (mobileLogin=false no contexto do servidor), as operacoes
 * NAO sofrem a verificacao de Bearer token do Gateway por-operacao: o unico ponto
 * que cruza a trava e a propria chamada de disparo (um service.sbr externo).
 *
 * Primeira fatia: OPERACAO=QUERY (somente leitura). Escritas devem passar pelos
 * guard-rails do lado Node (ddl-guard / save-record) e serao adicionadas como
 * operacoes proprias depois, nunca como SQL arbitrario.
 */
public final class McpRelayAction implements AcaoRotinaJava {

    public static final String PREFIX = "DM_MCP_RELAY_V1:";
    public static final String VERSION = "1.0.0";
    private static final int MAX_ROWS = 5000;

    @Override
    public void doAction(ContextoAcao ctx) throws Exception {
        final String caller = ButtonAuthorization.require(ctx, McpRelayAction.class.getName());
        final String operation = parameter(ctx, "OPERACAO");

        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("protocol", 1);
        out.put("operation", operation);
        out.put("relayVersion", VERSION);
        out.put("caller", caller);

        try {
            if ("QUERY".equals(operation)) {
                out.putAll(runQuery(parameter(ctx, "SQL")));
            } else {
                throw new IllegalArgumentException("OPERACAO deve ser QUERY.");
            }
            out.put("ok", true);
        } catch (Exception e) {
            out.put("ok", false);
            out.put("error", e.getClass().getSimpleName());
            out.put("message", String.valueOf(e.getMessage()));
        }

        ctx.setMensagemRetorno(PREFIX + new JSONObject(out).toString());
    }

    private static Map<String, Object> runQuery(String sql) throws Exception {
        if (sql == null || sql.trim().isEmpty()) {
            throw new IllegalArgumentException("SQL obrigatorio.");
        }
        final String normalized = sql.trim();
        // Guard-rail: somente leitura e statement unico.
        if (!startsWithIgnoreCase(normalized, "SELECT") && !startsWithIgnoreCase(normalized, "WITH")) {
            throw new IllegalArgumentException("Apenas SELECT/WITH sao permitidos neste relay (leitura).");
        }
        if (normalized.indexOf(';') >= 0) {
            throw new IllegalArgumentException("Multiplos statements nao permitidos.");
        }

        JapeSession.SessionHandle handle = null;
        JdbcWrapper jdbc = null;
        boolean ownJdbcSession = false;
        try {
            handle = JapeSession.open();
            jdbc = EntityFacadeFactory.getDWFFacade().getJdbcWrapper();
            jdbc.openSession();
            ownJdbcSession = true;

            try (PreparedStatement ps = jdbc.getConnection().prepareStatement(normalized)) {
                ps.setFetchSize(500);
                try (ResultSet rs = ps.executeQuery()) {
                    ResultSetMetaData md = rs.getMetaData();
                    int cols = md.getColumnCount();
                    List<String> columns = new ArrayList<String>(cols);
                    for (int i = 1; i <= cols; i++) {
                        columns.add(md.getColumnLabel(i));
                    }

                    JSONArray rows = new JSONArray();
                    int count = 0;
                    while (rs.next()) {
                        if (count >= MAX_ROWS) {
                            break;
                        }
                        JSONObject row = new JSONObject();
                        for (int i = 1; i <= cols; i++) {
                            Object v = rs.getObject(i);
                            row.put(columns.get(i - 1), v == null ? JSONObject.NULL : jsonValue(v));
                        }
                        rows.put(row);
                        count++;
                    }

                    Map<String, Object> result = new LinkedHashMap<String, Object>();
                    result.put("columns", columns);
                    result.put("rows", rows);
                    result.put("rowCount", count);
                    result.put("truncated", count >= MAX_ROWS);
                    return result;
                }
            }
        } finally {
            if (ownJdbcSession && jdbc != null) {
                JdbcWrapper.closeSession(jdbc);
            }
            JapeSession.close(handle);
        }
    }

    private static Object jsonValue(Object v) {
        if (v instanceof BigDecimal || v instanceof Number) {
            return v;
        }
        if (v instanceof byte[]) {
            return Base64.getEncoder().encodeToString((byte[]) v);
        }
        // Timestamp/Date/Clob/etc.: forma textual estavel.
        return v.toString();
    }

    private static boolean startsWithIgnoreCase(String s, String prefix) {
        return s.length() >= prefix.length()
            && s.substring(0, prefix.length()).equalsIgnoreCase(prefix);
    }

    private static String parameter(ContextoAcao ctx, String name) {
        Object v = ctx.getParam(name);
        return v == null ? "" : v.toString().trim();
    }

    public McpRelayAction() {
    }
}
