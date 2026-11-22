package br.com.dm.sankhya.mcp;

import br.com.sankhya.extensions.actionbutton.AcaoRotinaJava;
import br.com.sankhya.extensions.actionbutton.ContextoAcao;
import br.com.sankhya.jape.core.JapeSession;
import br.com.sankhya.jape.dao.JdbcWrapper;
import br.com.sankhya.modelcore.util.EntityFacadeFactory;
import br.com.sankhya.modelcore.facades.MGEFrontFacade;
import br.com.sankhya.modelcore.servicecaller.ServiceCaller;
import br.com.sankhya.ws.ServiceContext;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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
    public static final String VERSION = "1.1.0";
    private static final int MAX_ROWS = 5000;

    // Entidades de dicionario que a trava snk.block.create.btn.action.api
    // (ValidadorAcessosCrud.checkSaveAcess, 4.36) recusa gravar em sessao mobile.
    // SAVE_RECORD as grava por dentro, via ServiceCaller (sessao interna, mobile=false).
    // ArquivoModulo (JAR) fica numa operacao propria (upload de arquivo, nao saveRecord inline).
    private static final Set<String> SAVE_RECORD_ENTITIES =
        new HashSet<String>(Arrays.asList("Campo", "BotaoAcao", "EventoProgramavel"));
    private static final int MAX_DATASET_CHARS = 200_000;
    private static final Pattern ROOT_ENTITY = Pattern.compile("rootEntity\\s*=\\s*[\"']([^\"']+)[\"']");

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
            } else if ("SAVE_RECORD".equals(operation)) {
                out.putAll(runSaveRecord(parameter(ctx, "ENTITY"), parameter(ctx, "DATASET"), parameter(ctx, "SERVICE")));
            } else {
                throw new IllegalArgumentException("OPERACAO deve ser QUERY ou SAVE_RECORD.");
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

    /**
     * Grava uma entidade de dicionario por dentro do ERP, via ServiceCaller.
     *
     * O ServiceCaller.callService marca a sessao aninhada como interna
     * (AuthenticationInfo.setMobileLogin(false)) e despacha por
     * HttpServiceBroker.directCall, salvando/restaurando o ServiceContext.
     * Assim o CRUDServiceProvider.saveRecord aninhado passa limpo pelo
     * ValidadorAcessosCrud.checkSaveAcess (que so recusa sessao mobile).
     *
     * Guard-rails: entidade precisa estar na allowlist e o rootEntity do
     * DATASET tem de bater com ENTITY; so CRUDServiceProvider.saveRecord.
     * A autorizacao nativa ja foi exigida em ButtonAuthorization.require.
     */
    private static Map<String, Object> runSaveRecord(String entity, String dataset, String service) throws Exception {
        if (entity == null || entity.trim().isEmpty()) {
            throw new IllegalArgumentException("ENTITY obrigatorio.");
        }
        final String ent = entity.trim();
        if (!SAVE_RECORD_ENTITIES.contains(ent)) {
            throw new IllegalArgumentException("ENTITY nao permitida neste relay: " + ent
                + ". Permitidas: " + SAVE_RECORD_ENTITIES);
        }
        if (dataset == null || dataset.trim().isEmpty()) {
            throw new IllegalArgumentException("DATASET obrigatorio.");
        }
        final String ds = dataset.trim();
        if (ds.length() > MAX_DATASET_CHARS) {
            throw new IllegalArgumentException("DATASET excede o limite de " + MAX_DATASET_CHARS + " caracteres.");
        }
        final String svc = (service == null || service.trim().isEmpty())
            ? "CRUDServiceProvider.saveRecord" : service.trim();
        if (!"CRUDServiceProvider.saveRecord".equals(svc)) {
            throw new IllegalArgumentException("SERVICE nao permitido neste relay: " + svc);
        }
        final Matcher m = ROOT_ENTITY.matcher(ds);
        if (!m.find()) {
            throw new IllegalArgumentException("DATASET sem rootEntity.");
        }
        final String root = m.group(1);
        if (!ent.equals(root)) {
            throw new IllegalArgumentException("rootEntity do DATASET (" + root + ") diverge de ENTITY (" + ent + ").");
        }

        final MGEFrontFacade facade = (MGEFrontFacade) ServiceContext.getCurrent()
            .getRequestSessionAttribute("MGEFrontFacade");
        if (facade == null) {
            throw new IllegalStateException("Sessao sem MGEFrontFacade; nao foi possivel montar a chamada interna.");
        }

        final String[] success = new String[1];
        final int[] failCode = { Integer.MIN_VALUE };
        final String[] failMessage = new String[1];
        ServiceCaller caller = new ServiceCaller(facade);
        caller.callAsXml(svc, "mge", ds, new ServiceCaller.ServiceResult() {
            @Override public void onSuccess(String responseBody) throws Exception { success[0] = responseBody; }
            @Override public void onFailure(int code, String message) throws Exception { failCode[0] = code; failMessage[0] = message; }
        });

        Map<String, Object> result = new LinkedHashMap<String, Object>();
        result.put("entity", ent);
        result.put("service", svc);
        result.put("via", "ServiceCaller.callAsXml (mobileLogin=false)");
        if (failCode[0] != Integer.MIN_VALUE) {
            // O servico interno recusou. Nao e erro do relay: devolvemos saved=false
            // com o status/mensagem reais para o lado Node renderizar.
            result.put("saved", false);
            result.put("serviceStatus", String.valueOf(failCode[0]));
            result.put("serviceMessage", String.valueOf(failMessage[0]));
            return result;
        }
        result.put("saved", true);
        result.put("responseBody", success[0]);
        return result;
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
