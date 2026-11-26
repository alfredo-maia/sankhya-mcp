package br.com.dm.sankhya.mcp;

import br.com.sankhya.extensions.actionbutton.AcaoRotinaJava;
import br.com.sankhya.extensions.actionbutton.ContextoAcao;
import br.com.sankhya.jape.EntityFacade;
import br.com.sankhya.jape.core.JapeSession;
import br.com.sankhya.jape.dao.JdbcWrapper;
import br.com.sankhya.modelcore.util.EntityFacadeFactory;
import br.com.sankhya.modelcore.dwfdata.EntityListenerDelegator;
import br.com.sankhya.modelcore.custommodule.CustomModuleLoader;
import br.com.sankhya.acaoagendada.ScheduledActionsUtils;
import br.com.sankhya.cluster.*;
import org.json.JSONObject;
import java.io.*;
import java.math.BigDecimal;
import java.net.*;
import java.lang.reflect.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.sql.*;
import java.util.*;
import java.util.jar.*;
import java.util.zip.CRC32;

/** Install in a dedicated stable module. It never writes TSIJAR or runs business actions. */
public final class ModuleActivationAction implements AcaoRotinaJava {
    public static final String PREFIX = "DM_MCP_ACTIVATION_V1:";
    public static final String VERSION = "1.5.0";
    private static final String EVENT = "dmMcpModuleActivationV2";
    private static final String MAP = "dm.mcp.module.activation.v2";
    private static final long MAX_BYTES = 25L * 1024 * 1024;
    private static boolean registered;
    private static final ClusterEventProcessor PROCESSOR = new ClusterEventProcessor() {
        public void process(Event event) {
            JapeSession.SessionHandle handle = null;
            String request = event.getParam("request");
            try {
                if (request == null || !request.matches("[0-9a-f-]{36}")) return;
                String authorized = results().get(request + ":active");
                if (authorized == null) return;
                Map<String,String> payload = eventPayload(event);
                ActivationPolicy.requireGrant(stringMap(new JSONObject(authorized)), payload, System.currentTimeMillis());
                if (!Arrays.asList("ACTIVATE", "RESET_EVENTS").contains(payload.get("operation"))) return;
                if (results().containsKey(request + ":" + node())) return;
                handle = JapeSession.open();
                Map<String,Object> reply;
                try {
                    String additional = System.getProperty("dm.mcp.moduleActivation.allowedUsers");
                    if (additional != null) ActivationPolicy.requireUser(additional, payload.get("caller"));
                    reply = "RESET_EVENTS".equals(event.getParam("operation"))
                        ? resetEventNodes(entityNames(event.getParam("entities")))
                        : activateNode(number(event.getParam("module")), number(event.getParam("jar")), hash(event.getParam("sha256")), classes(event.getParam("classes")));
                }
                catch (Exception e) { reply = failure(e); }
                reply.put("processedAt", System.currentTimeMillis());
                if (results().containsKey(request + ":active")) results().put(request + ":" + node(), new JSONObject(reply).toString());
            } catch (Exception e) { System.err.println("DM MCP: falha ao confirmar ativacao de modulo: " + e.getClass().getSimpleName()); }
            finally { JapeSession.close(handle); }
        }
    };

    public void doAction(ContextoAcao ctx) throws Exception {
        final String caller = ButtonAuthorization.require(ctx);
        String operation = parameter(ctx, "OPERACAO");
        Map<String,Object> out = new LinkedHashMap<String,Object>();
        out.put("protocol", 1); out.put("operation", operation); out.put("node", node());
        out.put("activatorVersion", VERSION); out.put("authorizationMode", "sankhya-button"); out.put("clusterChannel", 2);
        out.put("databaseLockDialects", Arrays.asList("oracle", "sqlserver"));
        out.put("cluster", ClusterFactory.isClusterConfigured());
        if (ClusterFactory.isClusterConfigured()) out.put("serverId", Long.toString(ClusterFactory.getServerInstance().getId()));
        if ("REGISTER".equals(operation)) {
            compatibility(); register(); out.put("javaVersion", System.getProperty("java.version")); out.put("registered", true); out.put("nodes", new ArrayList<String>(nodes())); out.put("capabilities", Arrays.asList("BACKUP", "INSPECT", "ACTIVATE", "RESET_EVENTS", "SQLSERVER_LOCK", "INVALIDATE", "INVALIDATE_CLUSTER"));
        } else if ("RESET_EVENTS".equals(operation)) {
            out.putAll(resetEvents(entityNames(parameter(ctx, "ENTITIES")), csv(parameter(ctx, "EXPECTED_NODES")), caller));
        } else {
            final BigDecimal module = number(parameter(ctx, "CODMODULO"));
            final BigDecimal jar = number(parameter(ctx, "CODJAR"));
            out.put("codModulo", module); out.put("codJar", jar);
            if ("INSPECT".equals(operation) || "BACKUP".equals(operation)) {
                Archive archive = archive(module, jar, false);
                out.put("exists", archive != null);
                if (archive != null) {
                    out.put("sha256", archive.sha256); out.put("bytes", archive.bytes.length); out.put("fileName", archive.name);
                    if ("BACKUP".equals(operation)) out.put("contentBase64", Base64.getEncoder().encodeToString(archive.bytes));
                }
            } else if ("ACTIVATE".equals(operation)) {
                final String sha = hash(parameter(ctx, "SHA256"));
                final String[] expectedClasses = classes(parameter(ctx, "CLASSES"));
                final Set<String> expected = csv(parameter(ctx, "EXPECTED_NODES"));
                final String request = UUID.randomUUID().toString();
                final boolean clustered = ClusterFactory.isClusterConfigured();
                register(); cleanExpiredResults();
                // Same row lock used by the DMEXE writer. Held until native action TX ends.
                JdbcWrapper jdbc = EntityFacadeFactory.getDWFFacade().getJdbcWrapper();
                jdbc.openSession();
                try {
                    try (PreparedStatement ps = jdbc.getConnection().prepareStatement(DatabaseSql.moduleLock(jdbc.getConnection().getMetaData().getDatabaseProductName()))) {
                        ps.setBigDecimal(1, module);
                        try (ResultSet rs = ps.executeQuery()) { if (!rs.next()) throw new IllegalArgumentException("Modulo inexistente."); }
                    }
                    if (clustered) authorizeRequest(payload(request, caller, "ACTIVATE", module.toPlainString(), jar.toPlainString(), sha, join(expectedClasses), ""));
                    try {
                        out.putAll(ActivationCoordinator.activate(new ActivationCoordinator.Runtime() {
                            public Set<String> nodes() throws Exception { return ModuleActivationAction.nodes(); }
                            public String localNode() throws Exception { return node(); }
                            public Map<String,Object> activateLocal() throws Exception { return activateNode(module, jar, sha, expectedClasses); }
                            public void publish() throws Exception {
                                Event.build().setAction(EVENT).putParam("operation", "ACTIVATE").putParam("caller", caller).putParam("request", request).putParam("module", module.toPlainString())
                                    .putParam("jar", jar.toPlainString()).putParam("sha256", sha)
                                    .putParam("classes", join(expectedClasses)).post();
                            }
                            public Map<String,Map<String,Object>> acknowledgements() throws Exception {
                                Map<String,Map<String,Object>> replies = new LinkedHashMap<String,Map<String,Object>>();
                                if (clustered) for (String n : expected) {
                                    String value = results().get(request + ":" + n);
                                    if (value != null) replies.put(n, jsonMap(new JSONObject(value)));
                                }
                                return replies;
                            }
                            public void updateScheduler() throws Exception {
                                Collection<?> actions = ScheduledActionsUtils.moduleHasActions(module);
                                if (actions != null && !actions.isEmpty()) ScheduledActionsUtils.updateScheduledActionsByModule(module, actions);
                                ScheduledActionsUtils.clearCache(module);
                            }
                        }, expected, 8000));
                        out.put("sha256", sha); out.put("requestId", request);
                    } finally {
                        if (clustered) {
                            results().remove(request + ":active");
                            for (String n : expected) results().remove(request + ":" + n);
                        }
                    }
                } finally { JdbcWrapper.closeSession(jdbc); }
            } else if ("INVALIDATE".equals(operation)) {
                // Invalidacao LOCAL e CONFIRMADA do no que atende esta chamada: confere o SHA do BLOB,
                // invalida o cache, recarrega do BLOB compartilhado e verifica que a classe nova carregou.
                // E a primitiva confiavel da solucao definitiva: o chamador externo (MCP) invoca esta
                // operacao no IP DIRETO de CADA no do cluster (mge_modulo_invalidar_cluster), de modo que
                // cada no e invalidado por uma operacao puramente local — sem depender do broadcast
                // best-effort (Hazelcast ITopic) nem de processador registrado por no.
                // BROADCAST=true (opcional) dispara, ADICIONALMENTE, o clearCache nativo (melhor esforco,
                // sem ACK): fica desligado por padrao justamente por ser a parte nao confiavel.
                final String sha = hash(parameter(ctx, "SHA256"));
                final String[] expectedClasses = classes(parameter(ctx, "CLASSES"));
                final boolean broadcast = "true".equalsIgnoreCase(parameter(ctx, "BROADCAST"));
                final boolean clustered = ClusterFactory.isClusterConfigured();
                JdbcWrapper jdbc = EntityFacadeFactory.getDWFFacade().getJdbcWrapper();
                jdbc.openSession();
                try {
                    try (PreparedStatement ps = jdbc.getConnection().prepareStatement(DatabaseSql.moduleLock(jdbc.getConnection().getMetaData().getDatabaseProductName()))) {
                        ps.setBigDecimal(1, module);
                        try (ResultSet rs = ps.executeQuery()) { if (!rs.next()) throw new IllegalArgumentException("Modulo inexistente."); }
                    }
                    Map<String,Object> local = activateNode(module, jar, sha, expectedClasses);
                    out.put("localNode", local);
                    out.put("localVerified", Boolean.TRUE.equals(local.get("verified")));
                    out.put("sha256", sha);
                    if (broadcast && clustered) {
                        register();
                        Collection<?> actions = ScheduledActionsUtils.moduleHasActions(module);
                        if (actions != null && !actions.isEmpty()) ScheduledActionsUtils.updateScheduledActionsByModule(module, actions);
                        try {
                            ScheduledActionsUtils.clearCache(module);
                            out.put("broadcast", "clearCache"); out.put("broadcastSent", true);
                        } catch (Exception e) {
                            out.put("broadcast", "clearCache"); out.put("broadcastSent", false);
                            out.put("broadcastError", e.getClass().getSimpleName() + ": " + e.getMessage());
                        }
                    } else {
                        out.put("broadcast", broadcast ? "single-node" : "disabled");
                        out.put("broadcastSent", false);
                    }
                } finally { JdbcWrapper.closeSession(jdbc); }
                out.put("perNodeAck", false);
                out.put("note", "Invalidacao LOCAL do no atendente, verificada. Para cobrir o cluster de forma confiavel, chame esta operacao no IP direto de cada no (mge_modulo_invalidar_cluster): cada chamada e local e confirmada, sem depender do broadcast.");
            } else if ("INVALIDATE_CLUSTER".equals(operation)) {
                // FAN-OUT INTERNO: no no atendente faz o INVALIDATE local e, para cada OUTRO no do
                // cluster, faz login + INVALIDATE por HTTP na LAN interna. Assim o chamador externo so
                // precisa falar com a URL publica (sem VPN) e ainda assim todos os nos sao cobertos e
                // confirmados. A credencial de SERVICO chega por PARAMETRO (o MCP ja a possui no cofre e
                // a envia na chamada), com fallback para -D (dm.mcp.nodeauth.*). Este codigo NUNCA le nem
                // desofusca senha do armazenamento do ERP; so usa a credencial que recebe ou a de -D.
                // ATENCAO: nenhum parametro desta operacao pode comecar com "MASTER_". O ServerSideAction do
                // Sankhya trata nomes MASTER_* como campos do registro mestre e tenta carrega-lo pela PK antes
                // de chamar doAction ("Elemento de um EntityPrimaryKey nao pode ser nulo"). Por isso a entidade
                // do botao vem em BTN_ENTITY (ou e derivada do proprio botao chamado).
                // Diagnostico: cada passo e registrado; uma falha devolve passo/erro/stack em vez de estourar.
                String step = "parametros";
                Map<String,Object> perNode = new LinkedHashMap<String,Object>();
                List<String> errors = new ArrayList<String>();
                List<String> steps = new ArrayList<String>();
                try {
                    final String sha = hash(parameter(ctx, "SHA256"));
                    final String[] expectedClasses = classes(parameter(ctx, "CLASSES"));
                    out.put("sha256", sha);
                    step = "botao";
                    String[] button = ButtonAuthorization.currentButton();
                    String remoteActionId = parameter(ctx, "ACTION_ID");
                    if (remoteActionId.isEmpty()) remoteActionId = button[0];
                    String remoteEntity = parameter(ctx, "BTN_ENTITY");
                    if (remoteEntity.isEmpty()) remoteEntity = button[1];
                    if (remoteActionId == null || !remoteActionId.matches("[1-9][0-9]{0,14}")) throw new IllegalArgumentException("ACTION_ID do botao invalido.");
                    if (remoteEntity == null || !remoteEntity.matches("[A-Za-z_][A-Za-z0-9_.$]*")) throw new IllegalArgumentException("Entidade do botao invalida.");
                    steps.add("botao:" + remoteActionId + "@" + remoteEntity);
                    step = "credencial";
                    // parametro primeiro; -D como fallback. A senha nao e trimada nem logada.
                    String svcUser = parameter(ctx, "NODEAUTH_USER");
                    if (svcUser.isEmpty()) svcUser = System.getProperty("dm.mcp.nodeauth.user", "");
                    Object rawPass = ctx.getParam("NODEAUTH_PASS");
                    String svcPass = rawPass != null && !rawPass.toString().isEmpty() ? rawPass.toString() : System.getProperty("dm.mcp.nodeauth.pass");
                    final int svcPort = Integer.parseInt(parameter(ctx, "NODEAUTH_PORT").isEmpty()
                        ? System.getProperty("dm.mcp.nodeauth.port", "8180") : parameter(ctx, "NODEAUTH_PORT"));
                    if (svcUser == null || svcUser.trim().isEmpty() || svcPass == null || svcPass.isEmpty())
                        throw new IllegalStateException("Credencial de servico ausente: envie NODEAUTH_USER/NODEAUTH_PASS (o MCP faz isso) ou configure -Ddm.mcp.nodeauth.user/pass nos nos.");
                    steps.add("credencial:ok");
                    final String classesCsv = join(expectedClasses);
                    step = "no-local";
                    final String localNode = node();
                    step = "invalidacao-local";
                    Map<String,Object> localResult;
                    JdbcWrapper jdbc = EntityFacadeFactory.getDWFFacade().getJdbcWrapper();
                    jdbc.openSession();
                    try {
                        try (PreparedStatement ps = jdbc.getConnection().prepareStatement(DatabaseSql.moduleLock(jdbc.getConnection().getMetaData().getDatabaseProductName()))) {
                            ps.setBigDecimal(1, module);
                            try (ResultSet rs = ps.executeQuery()) { if (!rs.next()) throw new IllegalArgumentException("Modulo inexistente."); }
                        }
                        localResult = activateNode(module, jar, sha, expectedClasses);
                    } finally { JdbcWrapper.closeSession(jdbc); }
                    perNode.put(localNode, Boolean.TRUE.equals(localResult.get("verified")));
                    steps.add("invalidacao-local:" + localNode);
                    step = "topologia";
                    Set<String> members = nodes();
                    steps.add("topologia:" + members.size() + " nos");
                    for (String n : members) {
                        if (n.equals(localNode)) continue;
                        step = "remoto:" + n;
                        try {
                            String reason = remoteInvalidate("http://" + n + ":" + svcPort, svcUser, svcPass, remoteActionId, remoteEntity,
                                module.toPlainString(), jar.toPlainString(), sha, classesCsv);
                            perNode.put(n, Boolean.valueOf(reason == null));
                            if (reason != null) errors.add(n + ": " + reason);
                        } catch (Exception e) {
                            perNode.put(n, Boolean.FALSE);
                            errors.add(n + ": " + e.getClass().getSimpleName() + (e.getMessage() != null ? " " + e.getMessage() : ""));
                        }
                    }
                    step = "concluido";
                } catch (Exception e) {
                    out.put("failedStep", step);
                    out.put("error", e.getClass().getSimpleName() + ": " + e.getMessage());
                    out.put("trace", shortTrace(e));
                }
                int confirmados = 0; for (Object v : perNode.values()) if (Boolean.TRUE.equals(v)) confirmados++;
                out.put("strategy", "fan-out-interno");
                out.put("steps", steps);
                out.put("perNode", perNode); out.put("errors", errors);
                out.put("confirmados", confirmados); out.put("total", perNode.size());
                out.put("completo", "concluido".equals(step) && !perNode.isEmpty() && confirmados == perNode.size() && errors.isEmpty());
                out.put("note", "Fan-out interno a partir do no atendente (sem VPN). Credencial de servico recebida por parametro (do MCP) ou via -Ddm.mcp.nodeauth.*. completo=true so com todos os nos confirmados; idempotente, pode repetir. Em falha, veja failedStep/error/trace.");
            } else throw new IllegalArgumentException("OPERACAO deve ser REGISTER, INSPECT, BACKUP, ACTIVATE, RESET_EVENTS, INVALIDATE ou INVALIDATE_CLUSTER.");
        }
        ctx.setMensagemRetorno(PREFIX + new JSONObject(out).toString());
    }

    private static Set<String> entityNames(String value) {
        Set<String> names = csv(value);
        if (names.isEmpty() || names.size() > 50) throw new IllegalArgumentException("Informe de 1 a 50 entidades.");
        for (String name : names) if (!name.matches("[A-Za-z_][A-Za-z0-9_.$]*")) throw new IllegalArgumentException("Nome de instancia invalido.");
        return names;
    }
    private static Map<String,Object> resetEventNodes(Set<String> names) throws Exception {
        EntityFacade facade = EntityFacadeFactory.getDWFFacade();
        for (String name : names) {
            facade.restartEntity(name);
            EntityListenerDelegator.resetListeners(name);
        }
        Map<String,Object> out = new LinkedHashMap<String,Object>();
        out.put("node", node()); out.put("verified", true); out.put("entities", new ArrayList<String>(names));
        if (ClusterFactory.isClusterConfigured()) out.put("serverId", Long.toString(ClusterFactory.getServerInstance().getId()));
        return out;
    }
    private static Map<String,Object> resetEvents(final Set<String> names, final Set<String> expected, final String caller) throws Exception {
        register(); cleanExpiredResults();
        final boolean clustered = ClusterFactory.isClusterConfigured();
        final String request = UUID.randomUUID().toString();
        if (clustered) authorizeRequest(payload(request, caller, "RESET_EVENTS", "", "", "", "", join(names.toArray(new String[names.size()]))));
        try {
            Map<String,Object> report = ActivationCoordinator.activate(new ActivationCoordinator.Runtime() {
                public Set<String> nodes() throws Exception { return ModuleActivationAction.nodes(); }
                public String localNode() throws Exception { return node(); }
                public Map<String,Object> activateLocal() throws Exception { return resetEventNodes(names); }
                public void publish() throws Exception {
                    Event.build().setAction(EVENT).putParam("operation", "RESET_EVENTS").putParam("caller", caller)
                        .putParam("request", request).putParam("entities", join(names.toArray(new String[names.size()]))).post();
                }
                public Map<String,Map<String,Object>> acknowledgements() throws Exception {
                    Map<String,Map<String,Object>> replies = new LinkedHashMap<String,Map<String,Object>>();
                    if (clustered) for (String name : expected) {
                        String json = results().get(request + ":" + name);
                        if (json != null) replies.put(name, jsonMap(new JSONObject(json)));
                    }
                    return replies;
                }
                public void updateScheduler() { /* entity-event cache only; no jobs touched */ }
            }, expected, 8000);
            report.remove("schedulerUpdated"); report.put("requestId", request);
            return report;
        } finally {
            if (clustered) {
                results().remove(request + ":active");
                for (String name : expected) results().remove(request + ":" + name);
            }
        }
    }
    private static void compatibility() throws Exception {
        Method method = CustomModuleLoader.class.getDeclaredMethod("getModule", EntityFacade.class, BigDecimal.class);
        method.setAccessible(true);
        Field field = method.getReturnType().getDeclaredField("classLoader"); field.setAccessible(true);
        if (!ClassLoader.class.isAssignableFrom(field.getType())) throw new IllegalStateException("Classloader da versao instalada nao suportado.");
    }
    private static synchronized void register() throws Exception {
        if (ClusterFactory.isClusterConfigured() && !registered) {
            ClusterFactory.newClient().addEventProcessor(EVENT, PROCESSOR);
            registered = true;
        }
    }
    private static void cleanExpiredResults() {
        if (!ClusterFactory.isClusterConfigured()) return;
        ClusterMap<String,String> map = results();
        long cutoff = System.currentTimeMillis() - 3600000L;
        for (String key : new ArrayList<String>(map.keySet())) {
            try {
                String value = map.get(key); if (value == null) continue;
                long time = new JSONObject(value).getLong(key.endsWith(":active") ? "issuedAt" : "processedAt");
                if (time < cutoff) map.remove(key);
            } catch (Exception ignored) { /* unknown records are never removed */ }
        }
    }
    private static ClusterMap<String,String> results() { return ClusterFactory.<String,String>getDistributedMap(MAP); }
    private static Map<String,String> payload(String request, String caller, String operation, String module, String jar, String sha, String classes, String entities) {
        Map<String,String> out = new LinkedHashMap<String,String>();
        String[] keys = {"request", "caller", "operation", "module", "jar", "sha256", "classes", "entities"};
        String[] values = {request, caller, operation, module, jar, sha, classes, entities};
        for (int i = 0; i < keys.length; i++) out.put(keys[i], values[i]);
        return out;
    }
    private static Map<String,String> eventPayload(Event event) {
        Map<String,String> out = new LinkedHashMap<String,String>();
        for (String key : Arrays.asList("request", "caller", "operation", "module", "jar", "sha256", "classes", "entities")) {
            String value = event.getParam(key); out.put(key, value == null ? "" : value);
        }
        return out;
    }
    private static Map<String,String> stringMap(JSONObject json) {
        Map<String,String> out = new LinkedHashMap<String,String>();
        Iterator<?> keys = json.keys(); while (keys.hasNext()) { String key = keys.next().toString(); out.put(key, json.getString(key)); }
        return out;
    }
    private static void authorizeRequest(Map<String,String> payload) {
        results().put(payload.get("request") + ":active", new JSONObject(ActivationPolicy.grant(payload, System.currentTimeMillis())).toString());
    }
    private static String node() throws Exception {
        if (ClusterFactory.isClusterConfigured()) {
            String node = String.valueOf(ClusterFactory.getServerInstance().getRuntimeInfo().get(ClusterServer.PROP_NODE_ADDRESS));
            if ("null".equals(node) || node.trim().isEmpty()) throw new IllegalStateException("No de cluster nao identificado.");
            return node;
        }
        String configured = System.getProperty("jboss.node.name");
        return configured == null || configured.trim().isEmpty() ? InetAddress.getLocalHost().getHostName() : configured.trim();
    }
    private static Set<String> nodes() throws Exception {
        if (!ClusterFactory.isClusterConfigured()) return new LinkedHashSet<String>(Arrays.asList(node()));
        if (!ClusterFactory.getServerInstance().isServerOnCluster()) throw new IllegalStateException("Cluster configurado, mas desconectado.");
        Object available = ClusterFactory.getServerInstance().getRuntimeInfo().get(ClusterServer.PROP_AVAILABLE_NODES);
        if (!(available instanceof String)) throw new IllegalStateException("Formato de membros do cluster nao suportado.");
        return ActivationPolicy.uniqueNodeHosts((String) available);
    }
    private static Map<String,Object> activateNode(BigDecimal module, BigDecimal jar, String sha, String[] names) throws Exception {
        Archive archive = archive(module, jar, true);
        if (archive == null || !sha.equals(archive.sha256)) throw new IllegalStateException("SHA-256 do BLOB divergente; cache nao alterado.");
        for (String name : names) if (!archive.classes.contains(name)) throw new IllegalArgumentException("Classe esperada ausente do JAR: " + name);
        CustomModuleLoader.invalidateModule(module);
        // Private API is checked explicitly. No fallback claims runtime success.
        // getClass() initializes static blocks in source 4.14; use the real loader passively.
        Method getModule = CustomModuleLoader.class.getDeclaredMethod("getModule", EntityFacade.class, BigDecimal.class);
        getModule.setAccessible(true);
        Object runtime = getModule.invoke(null, EntityFacadeFactory.getDWFFacade(), module);
        Field loaderField = runtime.getClass().getDeclaredField("classLoader"); loaderField.setAccessible(true);
        ClassLoader loader = (ClassLoader) loaderField.get(runtime);
        for (String name : names) {
            Class<?> type;
            try { type = Class.forName(name, false, loader); }
            catch (LinkageError e) { throw new IllegalStateException("Falha de linkage da classe " + name, e); }
            URL location = type.getProtectionDomain().getCodeSource().getLocation();
            if (!"file".equals(location.getProtocol())) throw new IllegalStateException("Origem da classe nao verificavel: " + name);
            try (InputStream in = Files.newInputStream(Paths.get(location.toURI()))) {
                if (!sha.equals(sha256(read(in, MAX_BYTES)))) throw new IllegalStateException("Classe carregada de outro JAR/versao: " + name);
            }
        }
        Map<String,Object> out = new LinkedHashMap<String,Object>();
        out.put("node", node()); out.put("sha256", sha); out.put("verified", true); out.put("classes", Arrays.asList(names));
        if (ClusterFactory.isClusterConfigured()) out.put("serverId", Long.toString(ClusterFactory.getServerInstance().getId()));
        return out;
    }
    private static Archive archive(BigDecimal module, BigDecimal jar, boolean validate) throws Exception {
        JdbcWrapper jdbc = EntityFacadeFactory.getDWFFacade().getJdbcWrapper(); jdbc.openSession();
        try (PreparedStatement ps = jdbc.getConnection().prepareStatement("SELECT DESCRICAO, ARQUIVO FROM TSIJAR WHERE CODMODULO = ? AND CODJAR = ?")) {
            ps.setBigDecimal(1, module); ps.setBigDecimal(2, jar);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) return null;
                byte[] bytes;
                try (InputStream in = rs.getBinaryStream(2)) { bytes = read(in, MAX_BYTES); }
                Archive out = new Archive(); out.name = rs.getString(1); out.bytes = bytes; out.sha256 = sha256(bytes);
                if (validate) out.classes = ArchiveChecks.validateArchive(bytes);
                return out;
            }
        } finally { JdbcWrapper.closeSession(jdbc); }
    }
    static String sha256(byte[] bytes) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(bytes); StringBuilder out = new StringBuilder();
        for (byte b : hash) out.append(String.format("%02x", b & 255)); return out.toString();
    }
    private static byte[] read(InputStream in, long max) throws Exception {
        if (in == null) throw new IOException("BLOB vazio.");
        ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] buffer = new byte[8192]; int n;
        while ((n = in.read(buffer)) != -1) { if ((long) out.size() + n > max) throw new IOException("JAR excedeu 25 MiB."); out.write(buffer, 0, n); }
        return out.toByteArray();
    }
    private static String parameter(ContextoAcao ctx, String name) { Object v = ctx.getParam(name); return v == null ? "" : v.toString().trim(); }
    private static BigDecimal number(String value) { if (!value.matches("[1-9][0-9]{0,14}")) throw new IllegalArgumentException("Codigo invalido."); return new BigDecimal(value); }
    private static String hash(String value) { if (!value.matches("[a-fA-F0-9]{64}")) throw new IllegalArgumentException("SHA-256 invalido."); return value.toLowerCase(Locale.ROOT); }
    private static Set<String> csv(String value) { Set<String> out = new LinkedHashSet<String>(); for (String s : value.split(",")) if (!s.trim().isEmpty()) out.add(s.trim()); return out; }
    private static String[] classes(String value) { Set<String> out = csv(value); if (out.isEmpty() || out.size() > 30) throw new IllegalArgumentException("Informe de 1 a 30 classes esperadas."); for (String s : out) if (!s.matches("[A-Za-z_$][A-Za-z0-9_$]*(\\.[A-Za-z_$][A-Za-z0-9_$]*)*")) throw new IllegalArgumentException("Nome de classe invalido."); return out.toArray(new String[out.size()]); }
    private static String join(String[] values) { StringBuilder out = new StringBuilder(); for (String s : values) { if (out.length() > 0) out.append(','); out.append(s); } return out.toString(); }
    // Chamada HTTP interna (LAN do cluster) para rodar INVALIDATE no botao de um outro no.
    // A senha de servico so trafega aqui, para login; nunca e logada.
    // Devolve null quando o no confirmou; senao, o motivo (mensagem do proprio no, sem segredos).
    private static String remoteInvalidate(String base, String user, String pass, String actionId, String entity,
            String module, String jar, String sha, String classesCsv) throws Exception {
        JSONObject loginBody = new JSONObject().put("serviceName", "MobileLoginSP.login")
            .put("requestBody", new JSONObject().put("NOMUSU", new JSONObject().put("$", user)).put("INTERNO", new JSONObject().put("$", pass)));
        JSONObject loginResp = httpPostJson(base + "/mge/service.sbr?serviceName=MobileLoginSP.login&outputType=json", loginBody.toString(), null);
        JSONObject body = loginResp.optJSONObject("responseBody");
        JSONObject jsess = body == null ? null : body.optJSONObject("jsessionid");
        String session = jsess == null ? null : jsess.optString("$", null);
        if (session == null || session.isEmpty()) return "login recusado (status " + loginResp.opt("status") + "): " + serviceMessage(loginResp);
        try {
            org.json.JSONArray params = new org.json.JSONArray();
            params.put(param("OPERACAO", "INVALIDATE")).put(param("CODMODULO", module)).put(param("CODJAR", jar))
                .put(param("SHA256", sha)).put(param("CLASSES", classesCsv)).put(param("BROADCAST", "false"));
            JSONObject javaCall = new JSONObject().put("actionID", actionId).put("masterEntityName", entity)
                .put("rows", new JSONObject().put("row", new org.json.JSONArray())).put("params", new JSONObject().put("param", params));
            JSONObject req = new JSONObject().put("serviceName", "ActionButtonsSP.executeJava")
                .put("requestBody", new JSONObject().put("javaCall", javaCall));
            JSONObject resp = httpPostJson(base + "/mge/service.sbr?serviceName=ActionButtonsSP.executeJava&outputType=json&mgeSession=" + enc(session), req.toString(), session);
            String status = resp.has("status") ? String.valueOf(resp.get("status")) : "";
            String msg = serviceMessage(resp);
            if (!"1".equals(status) && !"2".equals(status)) return "INVALIDATE recusado (status " + status + "): " + msg;
            if (!msg.startsWith(PREFIX)) return "resposta sem protocolo do ativador (versao antiga no no?): " + msg;
            JSONObject payload = new JSONObject(msg.substring(PREFIX.length()));
            if (!Boolean.TRUE.equals(payload.opt("localVerified"))) return "no nao verificou a classe: " + payload.optString("error", "sem detalhe");
            if (!sha.equals(payload.optString("sha256", ""))) return "SHA divergente no no";
            return null;
        } finally {
            try { httpPostJson(base + "/mge/service.sbr?serviceName=MobileLoginSP.logout&outputType=json&mgeSession=" + enc(session),
                new JSONObject().put("serviceName", "MobileLoginSP.logout").put("requestBody", new JSONObject()).toString(), session); }
            catch (Exception ignore) { /* logout e melhor-esforco */ }
        }
    }
    private static JSONObject param(String name, String value) { return new JSONObject().put("paramName", name).put("type", "S").put("$", value); }
    // Mensagem de status de um servico Sankhya (texto ou base64), sem HTML, limitada.
    private static String serviceMessage(JSONObject resp) {
        Object smObj = resp.opt("statusMessage");
        String msg = smObj instanceof JSONObject ? ((JSONObject) smObj).optString("$", "") : (smObj == null ? "" : String.valueOf(smObj));
        msg = msg.trim();
        if (!msg.startsWith(PREFIX) && msg.matches("[A-Za-z0-9+/=\\s]+") && msg.length() % 4 == 0) {
            try { String decoded = new String(java.util.Base64.getDecoder().decode(msg.replaceAll("\\s", "")), "UTF-8"); if (!decoded.contains("�")) msg = decoded.trim(); } catch (Exception ignore) { /* nao e base64 */ }
        }
        if (msg.startsWith(PREFIX)) return msg;
        msg = msg.replaceAll("<[^>]+>", " ").replaceAll("\\s+", " ").trim();
        return msg.length() > 300 ? msg.substring(0, 300) : msg;
    }
    // Primeiras linhas do stack (para diagnostico), sem mensagens de excecoes aninhadas com dados.
    private static List<String> shortTrace(Throwable t) {
        List<String> lines = new ArrayList<String>();
        for (Throwable c = t; c != null && lines.size() < 12; c = c.getCause()) {
            if (c != t) lines.add("causa: " + c.getClass().getName() + ": " + c.getMessage());
            StackTraceElement[] st = c.getStackTrace();
            for (int i = 0; i < st.length && i < 6 && lines.size() < 12; i++) lines.add("  at " + st[i].toString());
            if (c.getCause() == c) break;
        }
        return lines;
    }
    private static String enc(String s) throws Exception { return URLEncoder.encode(s, "UTF-8"); }
    private static JSONObject httpPostJson(String url, String jsonBody, String session) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000); c.setReadTimeout(30000);
        c.setRequestMethod("POST"); c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json;charset=UTF-8");
        c.setRequestProperty("Accept", "application/json");
        if (session != null) c.setRequestProperty("Cookie", "JSESSIONID=" + session);
        byte[] bytes = jsonBody.getBytes("UTF-8");
        try (OutputStream os = c.getOutputStream()) { os.write(bytes); }
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        if (in != null) { byte[] buf = new byte[8192]; int r; while ((r = in.read(buf)) != -1) bos.write(buf, 0, r); }
        c.disconnect();
        String text = new String(bos.toByteArray(), "UTF-8").trim();
        if (text.isEmpty()) throw new IllegalStateException("resposta vazia (HTTP " + code + ")");
        return new JSONObject(text);
    }
    private static Map<String,Object> failure(Exception e) { Map<String,Object> out = new LinkedHashMap<String,Object>(); out.put("verified", false); out.put("error", e.getClass().getSimpleName() + ": " + e.getMessage()); return out; }
    private static Map<String,Object> jsonMap(JSONObject json) { Map<String,Object> out = new LinkedHashMap<String,Object>(); Iterator<?> keys = json.keys(); while (keys.hasNext()) { String k = keys.next().toString(); out.put(k, json.get(k)); } return out; }
    private static final class Archive { String name, sha256; byte[] bytes; Set<String> classes; }
}
