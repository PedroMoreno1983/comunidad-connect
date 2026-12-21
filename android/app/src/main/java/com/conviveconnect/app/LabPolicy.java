package com.conviveconnect.app;

import java.net.URI;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.TreeMap;

final class LabPolicy {
    static final String ADMIN = "https://conviveconnect.com/admin/laboratorio-lider";
    static final String SHOP = "https://www.lider.cl";
    static final String MILK = "/ip/Leche-Entera-Natural-Caja-1-l-1-L/00780292077754";

    static boolean allowed(String url) {
        try {
            URI uri = URI.create(url);
            String path = uri.normalize().getPath().toLowerCase(Locale.ROOT);
            return "https".equals(uri.getScheme()) && "www.lider.cl".equals(uri.getRawAuthority())
                && !path.matches(".*(checkout|payment|pago|place-order|finalizar).*");
        } catch (RuntimeException e) { return false; }
    }

    static boolean authorized(int status, String contentType, String html) {
        // The protected SSR page redirects non-admins. Never follow its redirects.
        if (status != 200 || contentType == null || !contentType.startsWith("text/html")
                || html == null || html.contains("NEXT_REDIRECT") || html.contains("http-equiv=\"refresh\"")) return false;
        if (html.contains(">Laboratorio Líder</h1>") && html.contains(">Carros asistidos de tu comunidad</h2>"))
            return true;
        // The dashboard initially renders null while the client checks authentication.
        // Only the role-gated server component serializes both headings and the lab props.
        if (!html.contains("self.__next_f.push(")) return false;
        String payload = html.replace("\\\"", "\"");
        return payload.contains("\"children\":\"Laboratorio Líder\"")
            && payload.contains("\"children\":\"Carros asistidos de tu comunidad\"")
            && payload.contains("\"attempts\":") && payload.contains("\"prompts\":");
    }

    static String session(String cookies) {
        if (cookies == null) return null;
        TreeMap<String,String> auth = new TreeMap<>();
        for (String part : cookies.split(";")) {
            String[] pair = part.trim().split("=", 2);
            if (pair.length == 2 && pair[0].matches("sb-[a-z0-9]+-auth-token(\\.\\d+)?") && !pair[1].isEmpty())
                auth.put(pair[0], pair[1]);
        }
        if (auth.isEmpty()) return null;
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(auth.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder key = new StringBuilder("laboratorio-");
            for (byte b : hash) key.append(String.format(Locale.ROOT, "%02x", b & 255));
            return key.toString();
        } catch (Exception e) { return null; }
    }
}
