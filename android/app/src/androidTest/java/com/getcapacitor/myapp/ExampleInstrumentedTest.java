package com.getcapacitor.myapp;

import static org.junit.Assert.*;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Instrumented test, which will execute on an Android device.
 *
 * @see <a href="http://d.android.com/tools/testing">Testing documentation</a>
 */
@RunWith(AndroidJUnit4.class)
public class ExampleInstrumentedTest {
    @Test
    public void isolatedShoppingProfile() {
        android.app.Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        instrumentation.runOnMainSync(() -> {
            assertTrue("WebView sin perfiles separados",
                androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.MULTI_PROFILE));
            android.webkit.WebView shop = new android.webkit.WebView(instrumentation.getTargetContext());
            try {
                androidx.webkit.WebViewCompat.setProfile(shop, "test-convive-isolation");
                androidx.webkit.Profile profile = androidx.webkit.WebViewCompat.getProfile(shop);
                String url = "https://lab.example.invalid/";
                profile.getCookieManager().setCookie(url, "trial=isolated; Secure");
                assertEquals("trial=isolated", profile.getCookieManager().getCookie(url));
                assertNull(android.webkit.CookieManager.getInstance().getCookie(url));
                profile.getCookieManager().setCookie(url, "trial=; Max-Age=0; Secure");
            } finally {
                shop.destroy();
            }
        });
    }

    @Test
    public void useAppContext() throws Exception {
        // Context of the app under test.
        Context appContext = InstrumentationRegistry.getInstrumentation().getTargetContext();

        assertEquals("com.conviveconnect.app", appContext.getPackageName());
        try (java.io.InputStream script = appContext.getAssets().open("lider-trial.js")) {
            assertTrue(script.read() != -1);
        }
        try (java.io.InputStream config = appContext.getAssets().open("capacitor.config.json");
             java.util.Scanner reader = new java.util.Scanner(config, "UTF-8")) {
            org.json.JSONObject server = new org.json.JSONObject(reader.useDelimiter("\\A").next()).getJSONObject("server");
            assertEquals("https://conviveconnect.com", server.getString("url"));
            assertFalse(server.getBoolean("cleartext"));
        }
    }
}
