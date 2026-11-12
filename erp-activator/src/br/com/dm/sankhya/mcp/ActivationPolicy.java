package br.com.dm.sankhya.mcp;
import java.util.*;

/** JVM configuration, never a caller-supplied action parameter. */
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
    private ActivationPolicy() { }
}
