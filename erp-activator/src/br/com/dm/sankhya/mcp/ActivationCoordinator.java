package br.com.dm.sankhya.mcp;

import java.util.*;

/** No ERP dependencies: confirmation of every expected node is mandatory. */
public final class ActivationCoordinator {
    public interface Runtime {
        Set<String> nodes() throws Exception;
        String localNode() throws Exception;
        Map<String,Object> activateLocal() throws Exception;
        void publish() throws Exception;
        Map<String,Map<String,Object>> acknowledgements() throws Exception;
        void updateScheduler() throws Exception;
    }
    public static Map<String,Object> activate(Runtime runtime, Set<String> expected, long timeoutMs) throws Exception {
        if (expected.isEmpty() || !expected.equals(runtime.nodes())) throw new IllegalStateException("Topologia diferente dos nos esperados; nenhuma ativacao iniciada.");
        Map<String,Map<String,Object>> replies = new LinkedHashMap<String,Map<String,Object>>();
        List<String> errors = new ArrayList<String>();
        String local = runtime.localNode();
        try { replies.put(local, runtime.activateLocal()); }
        catch (Exception e) { errors.add("Ativacao local: " + e.getMessage()); }
        if (expected.size() > 1) {
            try { runtime.publish(); } catch (Exception e) { errors.add("Publicacao: " + e.getMessage()); }
        }
        long deadline = System.nanoTime() + timeoutMs * 1000000L;
        do {
            replies.putAll(runtime.acknowledgements());
            if (replies.keySet().containsAll(expected)) break;
            if (System.nanoTime() >= deadline) break;
            Thread.sleep(100);
        } while (true);
        List<String> pending = new ArrayList<String>();
        for (String node : expected) {
            Map<String,Object> reply = replies.get(node);
            if (reply == null || !Boolean.TRUE.equals(reply.get("verified"))) pending.add(node);
        }
        boolean topologyStable = expected.equals(runtime.nodes());
        if (!topologyStable) errors.add("A topologia mudou durante a ativacao.");
        boolean scheduler = false;
        if (pending.isEmpty() && topologyStable && errors.isEmpty()) {
            try { runtime.updateScheduler(); scheduler = true; }
            catch (Exception e) { errors.add("Agendador: " + e.getMessage()); }
        }
        Map<String,Object> result = new LinkedHashMap<String,Object>();
        result.put("expectedNodes", new ArrayList<String>(expected));
        result.put("acknowledgements", replies);
        result.put("pendingNodes", pending);
        result.put("errors", errors);
        result.put("schedulerUpdated", scheduler);
        result.put("completed", pending.isEmpty() && topologyStable && scheduler && errors.isEmpty());
        return result;
    }
    private ActivationCoordinator() { }
}
