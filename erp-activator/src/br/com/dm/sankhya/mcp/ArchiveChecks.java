package br.com.dm.sankhya.mcp;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.jar.*;
import java.util.zip.CRC32;
/** Passive ZIP/CRC verification: never executes classes from the candidate. */
public final class ArchiveChecks {
    public static Set<String> validateArchive(byte[] bytes) throws Exception {
        Path temp = Files.createTempFile("dm-mcp-verify-", ".jar");
        try {
            Files.write(temp, bytes); Set<String> classes = new LinkedHashSet<String>(); long total = 0;
            try (JarFile jar = new JarFile(temp.toFile(), true)) {
                Enumeration<JarEntry> entries = jar.entries();
                while (entries.hasMoreElements()) {
                    JarEntry entry = entries.nextElement(); if (entry.isDirectory()) continue;
                    CRC32 crc = new CRC32();
                    try (InputStream in = jar.getInputStream(entry)) {
                        byte[] buffer = new byte[8192]; int n;
                        while ((n = in.read(buffer)) != -1) { total += n; if (total > 128L * 1024 * 1024) throw new IOException("JAR expandido excedeu 128 MiB."); crc.update(buffer, 0, n); }
                    }
                    if (entry.getCrc() != crc.getValue()) throw new IOException("CRC divergente: " + entry.getName());
                    if (entry.getName().endsWith(".class")) classes.add(entry.getName().replace('/', '.').replaceAll("\\.class$", ""));
                }
            }
            if (classes.contains("br.com.dm.sankhya.mcp.ModuleActivationAction")) throw new IllegalArgumentException("O ativador nao pode atualizar seu proprio modulo.");
            return classes;
        } finally { Files.deleteIfExists(temp); }
    }
    public static void main(String[] args) throws Exception {
        if (args.length < 1 || args.length > 2) throw new IllegalArgumentException("Informe o arquivo JAR.");
        Path file = Paths.get(args[0]);
        if (Files.size(file) > 25L * 1024 * 1024) throw new IOException("JAR excedeu 25 MiB.");
        Set<String> classes = validateArchive(Files.readAllBytes(file));
        if (classes.isEmpty()) throw new IOException("JAR nao contem classes.");
        if (args.length == 2) for (String name : args[1].split(",")) if (!classes.contains(name)) throw new IOException("Classe esperada ausente do candidato: " + name);
        System.out.println("OK: ZIP, CRC e limites validados; nenhuma classe executada.");
    }
}
