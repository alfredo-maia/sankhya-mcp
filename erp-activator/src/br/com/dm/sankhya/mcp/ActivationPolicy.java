package br.com.dm.sankhya.mcp;
import java.util.*;

/** Native access decisions and bounded delegation to cluster peers. */
public final class ActivationPolicy {
    public static Set<String> uniqueNodeHosts(String members) {
        if (members == null || members.trim().isEmpty()) throw new IllegalStateException("Cluster sem membros identificados.");
        Set<String> result = new LinkedHashSet<String>();
        for (String part : members.split(",")) {
            String node = part.trim();
            if (node.isEmpty() || !result.add(node)) throw new IllegalStateException("Topologia nao suportada: membros sem identidade unica por host.");
        }
        return result;
    }
    public static void requireUser(String configuredUsers, String caller) {
        if (caller != null && caller.matches("[0-9]+") && configuredUsers != null) {
            for (String allowed : configuredUsers.split(",")) if (caller.equals(allowed.trim())) return;
        }
        throw new SecurityException("Usuario nao autorizado no ativador. Configure dm.mcp.moduleActivation.allowedUsers nos nos do ERP.");
    }
    public static void requireNativeAccess(String caller, boolean boundButton, boolean controlsAccess, boolean administrator, boolean buttonPermission) {
        if (caller == null || !caller.matches("[0-9]+") || !boundButton || !controlsAccess || !(administrator || buttonPermission)) {
            throw new SecurityException("Usuario sem permissao para o botao do ativador. Exige sessao ERP, botao vinculado e Controla Acesso=Sim; libere o operador no controle nativo do Sankhya.");
        }
    }
    public static Map<String,String> grant(Map<String,String> payload, long now) {
        Map<String,String> record = new LinkedHashMap<String,String>(payload);
        record.put("issuedAt", Long.toString(now));
        return record;
    }
    public static void requireGrant(Map<String,String> record, Map<String,String> payload, long now) {
        if (record == null || payload == null || !record.keySet().equals(grant(payload, now).keySet())) throw new SecurityException("Delegacao de cluster ausente ou divergente.");
        long issued;
        try { issued = Long.parseLong(record.get("issuedAt")); }
        catch (Exception e) { throw new SecurityException("Delegacao de cluster invalida."); }
        if (issued > now || issued < now - 60000L) throw new SecurityException("Delegacao de cluster expirada.");
        for (Map.Entry<String,String> item : payload.entrySet()) {
            if (item.getValue() == null || !item.getValue().equals(record.get(item.getKey()))) throw new SecurityException("Payload de cluster diverge da operacao autorizada.");
        }
    }
    private ActivationPolicy() { }
}
