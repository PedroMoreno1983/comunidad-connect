package com.conviveconnect.app;
import static org.junit.Assert.*;
import org.junit.Test;

public class LabPolicyTest {
    static final String LAB = "<main><h1 class=\"title\">Laboratorio Líder</h1>\n<h2>Carros asistidos de tu comunidad</h2></main>";
    @Test public void adminOnly() {
        assertTrue(LabPolicy.authorized(200, "text/html; charset=utf-8", LAB));
        for (int code : new int[]{301,302,303,307,308,401,403,500})
            assertFalse(LabPolicy.authorized(code, "text/html", LAB));
        assertFalse(LabPolicy.authorized(200, "text/html", LAB+"NEXT_REDIRECT"));
        assertFalse(LabPolicy.authorized(200, "text/html", "<h1>Inicio residente</h1>"));
        assertFalse(LabPolicy.authorized(200, "application/json", LAB));
    }
    @Test public void protectedFlightPayload() {
        String data = "self.__next_f.push([1,\"{\\\"children\\\":\\\"Laboratorio Líder\\\"}," +
            "{\\\"children\\\":\\\"Carros asistidos de tu comunidad\\\"}," +
            "{\\\"attempts\\\":[]},{\\\"prompts\\\":[]}\"])";
        assertTrue(LabPolicy.authorized(200,"text/html",data));
        assertFalse(LabPolicy.authorized(200,"text/html",data.replace("attempts","other")));
        assertFalse(LabPolicy.authorized(200,"text/html",data+"NEXT_REDIRECT"));
        assertFalse(LabPolicy.authorized(403,"text/html",data));
    }
    @Test public void noSharedProfiles() {
        assertNull(LabPolicy.session("other=abc"));
        assertNull(LabPolicy.session(null));
        String a = LabPolicy.session("sb-abc-auth-token.0=xyz; sb-abc-auth-token.1=def");
        assertNotNull(a);
        assertEquals(a, LabPolicy.session("other=1; sb-abc-auth-token.1=def; sb-abc-auth-token.0=xyz"));
        assertNotEquals(a, LabPolicy.session("sb-abc-auth-token.0=xyz; sb-abc-auth-token.1=xyz"));
        assertFalse(a.contains("xyz"));
    }
    @Test public void restrictNavigation() {
        assertTrue(LabPolicy.allowed(LabPolicy.SHOP + LabPolicy.MILK));
        assertTrue(LabPolicy.allowed(LabPolicy.SHOP + "/cart"));
        for (String bad : new String[]{null, "file:///data", "javascript:alert(1)", "http://www.lider.cl/",
            "https://www.lider.cl.example.org/", "https://www.lider.cl@other.test/",
            "https://www.lider.cl:8000/cart", "https://www.lider.cl/%63heckout", "https://www.lider.cl/payment"})
            assertFalse(LabPolicy.allowed(bad));
    }
}
