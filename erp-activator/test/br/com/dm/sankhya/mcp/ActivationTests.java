package br.com.dm.sankhya.mcp;
import java.util.*;
import java.io.*;
import java.util.jar.*;
import java.util.zip.*;

public class ActivationTests {
    static class Fake implements ActivationCoordinator.Runtime {
        Set<String> members = set("A");
        Map<String,Map<String,Object>> replies = new LinkedHashMap<String,Map<String,Object>>();
        boolean failLocal, failScheduler, changed, refreshed, published;
        int snapshots;
        public Set<String> nodes() { snapshots++; return changed && snapshots > 1 ? set("A","NEW") : members; }
        public String localNode() { return "A"; }
        public Map<String,Object> activateLocal() throws Exception { if(failLocal) throw new IOException("checksum"); return reply(true); }
        public void publish() { published = true; }
        public Map<String,Map<String,Object>> acknowledgements() { return replies; }
        public void updateScheduler() throws Exception { if(failScheduler) throw new IOException("scheduler"); refreshed = true; }
    }
    static Set<String> set(String... s) { return new LinkedHashSet<String>(Arrays.asList(s)); }
    static Map<String,Object> reply(boolean ok) { Map<String,Object> r = new HashMap<String,Object>(); r.put("verified",ok); return r; }
    static void check(boolean ok, String msg) { if(!ok) throw new AssertionError(msg); }
    static byte[] jar(String name, byte[] content) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try(JarOutputStream out = new JarOutputStream(bytes)) {
            JarEntry entry = new JarEntry(name); entry.setMethod(ZipEntry.STORED); entry.setSize(content.length);
            CRC32 crc = new CRC32(); crc.update(content); entry.setCrc(crc.getValue());
            out.putNextEntry(entry); out.write(content); out.closeEntry();
        }
        return bytes.toByteArray();
    }
    public static void main(String[] args) throws Exception {
        ActivationPolicy.requireUser("0, 12", "0");
        ActivationPolicy.requireUser("0, 12", "12");
        check(ActivationPolicy.uniqueNodeHosts("A, B").equals(set("A","B")),"node identities");
        try { ActivationPolicy.uniqueNodeHosts("A,A,B"); throw new AssertionError("ambiguous node identities accepted"); }
        catch(IllegalStateException expected) { }
        for (String allowed : new String[]{null, "", "1,2"}) {
            try { ActivationPolicy.requireUser(allowed, "0"); throw new AssertionError("authorization bypass"); }
            catch(SecurityException expected) { }
        }
        Fake f = new Fake(); check(Boolean.TRUE.equals(ActivationCoordinator.activate(f,set("A"),0).get("completed")),"single node");
        check(f.refreshed && !f.published,"single node scheduler");
        f = new Fake(); f.members=set("A","B"); f.replies.put("B",reply(true));
        check(Boolean.TRUE.equals(ActivationCoordinator.activate(f,set("A","B"),0).get("completed")),"cluster all ACKs");
        f = new Fake(); f.members=set("A","B");
        check(!Boolean.TRUE.equals(ActivationCoordinator.activate(f,set("A","B"),0).get("completed")) && !f.refreshed,"missing ACK must fail");
        f = new Fake(); f.members=set("A","B"); f.replies.put("B",reply(false));
        check(!Boolean.TRUE.equals(ActivationCoordinator.activate(f,set("A","B"),0).get("completed")),"negative ACK");
        f = new Fake(); f.failLocal=true;
        check(!Boolean.TRUE.equals(ActivationCoordinator.activate(f,set("A"),0).get("completed")),"local failure");
        f = new Fake(); f.changed=true;
        check(!Boolean.TRUE.equals(ActivationCoordinator.activate(f,set("A"),0).get("completed")),"topology change");
        f = new Fake(); f.failScheduler=true;
        check(!Boolean.TRUE.equals(ActivationCoordinator.activate(f,set("A"),0).get("completed")),"scheduler failure");
        try { ActivationCoordinator.activate(new Fake(),set("A","B"),0); throw new AssertionError("topology mismatch accepted"); }
        catch(IllegalStateException expected) { }
        byte[] archive = jar("example/Test.class",new byte[]{1,2,3,4});
        check(ArchiveChecks.validateArchive(archive).contains("example.Test"),"archive parsing");
        byte[] broken = archive.clone();
        for(int i=0;i<broken.length-3;i++) if(broken[i]==1 && broken[i+1]==2 && broken[i+2]==3 && broken[i+3]==4) { broken[i]=9; break; }
        try { ArchiveChecks.validateArchive(broken); throw new AssertionError("CRC not checked"); } catch(IOException expected) { }
        try { ArchiveChecks.validateArchive(Arrays.copyOf(archive,archive.length/2)); throw new AssertionError("truncation accepted"); } catch(IOException expected) { }
        try { ArchiveChecks.validateArchive(jar("br/com/dm/sankhya/mcp/ModuleActivationAction.class",new byte[]{1})); throw new AssertionError("self update accepted"); } catch(IllegalArgumentException expected) { }
        System.out.println("JAVA TESTS OK: single/cluster ACKs, missing node, checksum failure, scheduler, topology, ZIP/CRC and self-update guard.");
    }
}
