package com.conviveconnect.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.*;
import java.util.Scanner;
import java.util.function.BooleanSupplier;

final class ShopTrial {
    private static final String[] PATH = {
        LabPolicy.MILK, "/ip/Bebida-Coca-Cola-Original-Botella-Desechable-1-5-L/00780161000162",
        "/ip/Arroz-Grado-1-Grano-Largo-Bolsa-1-kg/00780142025014", "/ip/Avena-Instant-nea-500-g/00780012017027",
        "/ip/Az-car-Rubia-Granulada-Bolsa-1-Kg/00780150500124", "/ip/Harina-todo-uso-1-kg/00780265100001",
        "/ip/Mermelada-Mora-225-g/00780298500127", "/ip/Mayonesa-Deli-Doypack-230-g/00780015908174",
        "/ip/At-n-Medallones-400-g/00040000722696", "/ip/GalletasTriton-Naranja-116-g/00844529171991"
    };
    private static final String[] NAMES = {"Leche Colun 1 L", "Coca-Cola 1,5 L", "Arroz grado 1 kg",
        "Avena 500 g", "Azúcar rubia 1 kg", "Harina 1 kg", "Mermelada 225 g", "Mayonesa 230 g",
        "Atún 400 g", "Galletas 116 g"};
    private static final int[] QTY = {2,1,3,2,1,2,1,1,1,3};
    private final Activity host;
    private final Dialog dialog;
    private final TextView status;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final BooleanSupplier valid;
    private final String key;
    private final Runnable finished;
    private WebView shop;
    private String script;
    private int generation, size, index, count, verified, challenges;
    private boolean running, blocked;
    private final String[] skipped = new String[PATH.length];
    private final StringBuilder differences = new StringBuilder();
    private AlertDialog confirm;

    ShopTrial(Activity host, String key, BooleanSupplier valid, Runnable finished) {
        this.host = host;
        this.valid = valid;
        this.key = key;
        this.finished = finished;
        dialog = new Dialog(host, android.R.style.Theme_Material_Light_NoActionBar);
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        status = new TextView(host);
    }

    void show() {
        try (Scanner reader = new Scanner(host.getAssets().open("lider-trial.js"), "UTF-8")) {
            script = reader.useDelimiter("\\A").next();
            shop = new WebView(host);
            WebViewCompat.setProfile(shop, key);
        } catch (Exception error) {
            if (shop != null) shop.destroy();
            finished.run();
            Toast.makeText(host, "No se pudo aislar la sesión de prueba.", Toast.LENGTH_LONG).show();
            return;
        }
        WebSettings settings = shop.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(false);
        shop.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                if (!req.isForMainFrame()) return false;
                if (!LabPolicy.allowed(req.getUrl().toString())) {
                    halt("Destino fuera del ensayo. No se abre el pago.");
                    return true;
                }
                return false;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (!LabPolicy.allowed(url)) {
                    view.stopLoading();
                    halt("Navegación detenida por seguridad.");
                }
            }
        });
        LinearLayout panel = new LinearLayout(host);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setFitsSystemWindows(true);
        panel.setBackgroundColor(Color.WHITE);
        status.setTextColor(Color.WHITE);
        status.setBackgroundColor(Color.rgb(17,75,65));
        status.setPadding(28,20,28,20);
        status.setTextSize(15);
        panel.addView(status, -1, -2);
        HorizontalScrollView scroll = new HorizontalScrollView(host);
        LinearLayout buttons = new LinearLayout(host);
        scroll.addView(buttons);
        button(buttons, "Cerrar", this::close);
        button(buttons, "Detener", () -> halt("Ensayo detenido. Revisa lo agregado."));
        button(buttons, "Sesión", () -> manual("/lists"));
        button(buttons, "Ficha", () -> manual(PATH[0]));
        button(buttons, "1 producto", () -> ask(1));
        button(buttons, "10 productos", () -> ask(10));
        button(buttons, "Revisar carro", () -> { if (size == 0) manual("/cart"); else review(); });
        button(buttons, "Borrar sesión", this::clear);
        panel.addView(scroll, -1, -2);
        panel.addView(shop, new LinearLayout.LayoutParams(-1,0,1));
        dialog.setContentView(panel);
        dialog.setOnDismissListener(d -> {
            cancel();
            if (confirm != null) confirm.dismiss();
            panel.removeView(shop);
            shop.destroy();
            finished.run();
        });
        dialog.show();
        manual("/lists");
    }

    private void button(LinearLayout bar, String name, Runnable action) {
        Button button = new Button(host);
        button.setText(name);
        button.setAllCaps(false);
        button.setOnClickListener(v -> { if (valid.getAsBoolean()) action.run(); else close(); });
        bar.addView(button);
    }

    private void clear() {
        cancel();
        shop.stopLoading();
        shop.setVisibility(android.view.View.GONE);
        Profile profile = WebViewCompat.getProfile(shop);
        profile.getWebStorage().deleteAllData();
        profile.getCookieManager().removeAllCookies(done -> {
            if (dialog.isShowing()) close();
        });
    }

    void close() {
        cancel();
        if (confirm != null) confirm.dismiss();
        dialog.dismiss();
    }
    private void cancel() { generation++; timer.removeCallbacksAndMessages(null); running = false; }
    private void halt(String message) { cancel(); report(message); }
    private void report(String message) {
        status.setText("Líder · Laboratorio Android   |   " + verified + "/" + size +
            " comprobados · " + challenges + " bloqueos\n" + message);
    }
    private void manual(String path) {
        cancel();
        report("Usa una cuenta de prueba. Desliza las opciones para ver más. No pagues.");
        shop.loadUrl(LabPolicy.SHOP + path);
    }
    private void ask(int length) {
        if (running || blocked) { report("Carga en curso o bloqueada. Revisa el carro."); return; }
        StringBuilder lines = new StringBuilder("Solo con carro vacío y cuenta de prueba. Se intentará agregar:\n\n");
        for (int i=0; i<length; i++) lines.append(QTY[i]).append(" × ").append(NAMES[i]).append('\n');
        confirm = new AlertDialog.Builder(host).setTitle("Probar carga en Líder")
            .setMessage(lines.toString()).setNegativeButton("Cancelar", null)
            .setPositiveButton("Carro vacío, iniciar", (d,w) -> {
                if (!valid.getAsBoolean() || !dialog.isShowing()) return;
                cancel();
                size = length;
                java.util.Arrays.fill(skipped, null);
                index = verified = 0;
                running = true;
                product();
            }).show();
    }
    private void product() {
        count = 0;
        report("Probando " + NAMES[index] + " × " + QTY[index]);
        navigate(PATH[index], () -> inspect("add"));
    }
    private void navigate(String path, Runnable next) {
        shop.loadUrl(LabPolicy.SHOP + path);
        waitPage(path, next, 50);
    }
    private void waitPage(String path, Runnable next, int remaining) {
        timer.postDelayed(() -> {
            if (!running || !valid.getAsBoolean()) { close(); return; }
            String url = shop.getUrl();
            if (url != null && url.startsWith(LabPolicy.SHOP + "/blocked")) { challenge(); return; }
            if (url != null && url.split("[?#]",2)[0].equals(LabPolicy.SHOP + path) && shop.getProgress() == 100)
                timer.postDelayed(next, 5200);
            else if (remaining > 0) waitPage(path, next, remaining-1);
            else halt("Líder no abrió la página prevista. Revisa el carro.");
        }, 500);
    }
    private void challenge() {
        challenges++;
        blocked = true;
        halt("Líder pidió verificación. Carga detenida sin reintentos.");
    }
    private void review() {
        cancel();
        differences.setLength(0);
        verified = index = 0;
        running = true;
        report("Comprobando cantidades en el carro…");
        navigate("/cart", () -> inspect("cart"));
    }
    private void inspect(String step) {
        inspect(step, 0);
    }
    private void inspect(String step, int attempt) {
        if (!running || !valid.getAsBoolean() || !LabPolicy.allowed(shop.getUrl())) { close(); return; }
        String sku = PATH[index].substring(PATH[index].lastIndexOf('/')+1);
        int run = generation;
        shop.evaluateJavascript(script + "('" + sku + "','" + step + "'," + count + ")", value -> {
            if (run != generation || !running) return;
            if (!valid.getAsBoolean()) { close(); return; }
            if ("\"challenge\"".equals(value)) { challenge(); return; }
            boolean pending = "\"pending\"".equals(value);
            if (attempt < (step.equals("read") ? 7 : 4) && ((step.equals("add") && pending && count == 0)
                    || (step.equals("read") && ("\"unknown\"".equals(value) || ("\"" + count + "\"").equals(value)))
                    || (step.equals("cart") && index == 0 && "\"unknown\"".equals(value)))) {
                timer.postDelayed(() -> inspect(step, attempt+1), 800);
                return;
            }
            if (step.equals("cart")) {
                if (("\"" + QTY[index] + "\"").equals(value)) verified++;
                else {
                    String observed = value != null && value.matches("\"[0-9]+\"") ? value.replace("\"","") :
                        (skipped[index] != null ? skipped[index] : "sin confirmar");
                    differences.append("\n").append(NAMES[index]).append(" · ").append(observed).append(" · pedido: ").append(QTY[index]);
                }
                if (++index < size) inspect("cart");
                else halt(verified == size ? "Cantidades comprobadas. No pagues." : "Revisa en Líder:" + differences);
            } else if (step.equals("add") && count == 0 && (pending || "\"unavailable\"".equals(value))) {
                skipped[index] = pending ? "sin botón" : "agotado";
                if (++index < size) product();
                else review();
            } else if (step.equals("add") && "\"clicked\"".equals(value)) {
                timer.postDelayed(() -> inspect("read"), 1500);
            } else if (step.equals("read") && ("\"" + (count+1) + "\"").equals(value)) {
                if (++count < QTY[index]) inspect("add");
                else if (++index < size) product();
                else review();
            } else if (step.equals("read")) review();
            else halt("No se confirmó " + NAMES[index] + ". Sin reintentos. Revisa el carro.");
        });
    }
}
