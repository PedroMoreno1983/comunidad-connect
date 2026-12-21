package com.conviveconnect.app;

import android.app.Activity;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.webkit.WebViewFeature;
import java.io.InputStreamReader;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;

final class MobileLab {
    private final Activity host;
    private final WebView app;
    private final Button open;
    private int epoch;
    private boolean active;
    private String current;
    private ShopTrial trial;

    MobileLab(Activity host, WebView app) {
        this.host = host;
        this.app = app;
        open = new Button(host);
        open.setText("Probar Líder en Android");
        open.setAllCaps(false);
        open.setVisibility(View.GONE);
        FrameLayout.LayoutParams layout = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        layout.bottomMargin = (int)(48 * host.getResources().getDisplayMetrics().density);
        host.addContentView(open, layout);
        open.setOnClickListener(v -> check());
    }

    private String session() {
        return active && LabPolicy.ADMIN.equals(app.getUrl())
            ? LabPolicy.session(CookieManager.getInstance().getCookie(LabPolicy.ADMIN)) : null;
    }

    private final Runnable watch = new Runnable() {
        public void run() {
            if (!active) return;
            String key = session();
            if (!java.util.Objects.equals(current, key)) {
                epoch++;
                current = key;
                if (trial != null) trial.close();
                open.setVisibility(key == null ? View.GONE : View.VISIBLE);
                open.setEnabled(true);
            }
            app.postDelayed(this, 1000);
        }
    };

    void start() {
        active = true;
        app.removeCallbacks(watch);
        watch.run();
    }

    void stop() {
        active = false;
        epoch++;
        current = null;
        app.removeCallbacks(watch);
        open.setVisibility(View.GONE);
        if (trial != null) trial.close();
    }

    private void check() {
        String key = session();
        if (key == null || !key.equals(current) || trial != null) return;
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            Toast.makeText(host, "Actualiza Android System WebView para aislar la sesión.", Toast.LENGTH_LONG).show();
            return;
        }
        open.setEnabled(false);
        int generation = ++epoch;
        String cookies = CookieManager.getInstance().getCookie(LabPolicy.ADMIN);
        new Thread(() -> {
            boolean admin = verify(cookies);
            host.runOnUiThread(() -> {
                if (generation != epoch) return;
                open.setEnabled(true);
                if (!key.equals(session())) return;
                if (!admin) {
                    Toast.makeText(host, "No se confirmó el acceso de administración. Revisa tu sesión y conexión.", Toast.LENGTH_LONG).show();
                    return;
                }
                trial = new ShopTrial(host, key, () -> key.equals(session()), () -> trial = null);
                trial.show();
                if (trial != null) renew(trial, key);
            });
        }, "CheckLabAccess").start();
    }

    // Only the fixed Convive origin sees its own cookies. No redirects or cached HTML.
    static boolean verify(String cookies) {
        if (LabPolicy.session(cookies) == null) return false;
        HttpsURLConnection c = null;
        try {
            c = (HttpsURLConnection)new URL(LabPolicy.ADMIN).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setConnectTimeout(6000);
            c.setReadTimeout(15000);
            c.setRequestProperty("Cookie", cookies);
            c.setRequestProperty("Cache-Control", "no-store");
            c.setRequestProperty("Accept", "text/html");
            if (c.getResponseCode() != 200) return false;
            try (InputStreamReader reader = new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8)) {
                StringBuilder body = new StringBuilder();
                char[] buf = new char[8192];
                int n;
                while ((n = reader.read(buf)) > 0) {
                    body.append(buf, 0, n);
                    if (body.length() > 4000000) return false;
                }
                return LabPolicy.authorized(200, c.getContentType(), body.toString());
            }
        } catch (Exception ignored) { return false; }
        finally { if (c != null) c.disconnect(); }
    }
    private void renew(ShopTrial opened, String key) {
        Runnable expire = () -> {
            if (trial != opened) return;
            opened.close();
            Toast.makeText(host, "Abre el laboratorio de nuevo para validar tu acceso.", Toast.LENGTH_LONG).show();
        };
        app.postDelayed(expire, 300_000L);
        app.postDelayed(() -> {
            if (trial != opened || !key.equals(session())) return;
            String cookies = CookieManager.getInstance().getCookie(LabPolicy.ADMIN);
            new Thread(() -> {
                boolean allowed = verify(cookies);
                host.runOnUiThread(() -> {
                    if (trial != opened) return;
                    app.removeCallbacks(expire);
                    if (allowed && key.equals(session())) renew(opened, key);
                    else expire.run();
                });
            }, "RenewLabAccess").start();
        }, 270_000L);
    }
}
