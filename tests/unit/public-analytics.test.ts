import { NextRequest } from "next/server";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { proxy } from "@/proxy";
import {
    isAuthenticatedPanelPath,
    isPublicAnalyticsPath,
    publicGaMeasurementId,
    publicLeadClickListenerSource,
} from "@/lib/analytics/publicSite";

/** Documented measurement ID. It must stay out of src/ and load only from NEXT_PUBLIC_GA_ID. */
const REAL_MEASUREMENT_ID = "G-5XH4FZF3DD";

function filesUnder(dir: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) found.push(...filesUnder(full));
        else found.push(full);
    }
    return found;
}

function clicksFor(href: string | null, options?: { textNode?: boolean; gtag?: boolean }) {
    const events: Array<{ name: string; params?: Record<string, unknown> }> = [];
    let handler: ((event: { target: unknown }) => void) | undefined;
    const element = {
        nodeType: 1,
        closest(selector: string) {
            if (selector !== "a[href]" || href == null) return null;
            return { getAttribute: () => href };
        },
    };
    const target = options?.textNode ? { nodeType: 3, parentElement: element } : element;
    const sandbox = {
        document: {
            addEventListener(_type: string, fn: (event: { target: unknown }) => void) {
                handler = fn;
            },
        },
        window: options?.gtag === false
            ? {}
            : {
                gtag(_command: string, name: string, params?: Record<string, unknown>) {
                    events.push({ name, params });
                },
            },
    };
    runInNewContext(publicLeadClickListenerSource(), sandbox);
    if (!handler) throw new Error("listener was not registered");
    handler({ target });
    return events;
}

describe("public GA4 measurement id", () => {
    it("accepts a real id from the env and rejects the documentation placeholder", () => {
        expect(publicGaMeasurementId(REAL_MEASUREMENT_ID)).toBe(REAL_MEASUREMENT_ID);
        expect(publicGaMeasurementId(`  ${REAL_MEASUREMENT_ID.toLowerCase()}  `)).toBe(REAL_MEASUREMENT_ID);
        expect(publicGaMeasurementId("G-XXXXXXXXXX")).toBeNull();
        expect(publicGaMeasurementId("G-XXXX")).toBeNull();
        expect(publicGaMeasurementId("")).toBeNull();
        expect(publicGaMeasurementId(undefined)).toBeNull();
        expect(publicGaMeasurementId("UA-123456-1")).toBeNull();
        expect(publicGaMeasurementId(`${REAL_MEASUREMENT_ID}';alert(1)`)).toBeNull();
    });

    it("keeps the real id out of application source and documents it in the env example", () => {
        const root = process.cwd();
        const offenders = filesUnder(path.join(root, "src")).filter(file => {
            const text = readFileSync(file, "utf8");
            return text.includes(REAL_MEASUREMENT_ID) || /G-X{4,}/.test(text);
        });
        expect(offenders).toEqual([]);
        const example = readFileSync(path.join(root, ".env.example"), "utf8");
        expect(example).toContain(REAL_MEASUREMENT_ID);
        expect(example).toMatch(/^NEXT_PUBLIC_GA_ID=$/m);
        expect(publicLeadClickListenerSource()).not.toContain(REAL_MEASUREMENT_ID);
        const layout = readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
        expect(layout).toContain("anonymize_ip: true");
        expect(layout).toContain("x-cc-public-analytics");
        expect(layout).toContain("Tu edificio, en una sola conversación");
        expect(layout).not.toContain("más humano que nunca");
        const image = readFileSync(path.join(root, "src/app/opengraph-image.tsx"), "utf8");
        expect(image).toContain("Tu edificio, en una sola conversación.");
        const proxySource = readFileSync(path.join(root, "src/proxy.ts"), "utf8");
        expect(proxySource).toContain("x-cc-public-analytics");
    });
});

describe("public analytics paths", () => {
    it("measures the public site and skips authenticated panels, token portals and the API", () => {
        for (const pathname of ["/", "/login", "/signup", "/privacy", "/terms", "/support", "/soporte", "/recorrido", "/developers", "/onboarding", "/admin-onboarding", "/forgot-password"]) {
            expect(isPublicAnalyticsPath(pathname), pathname).toBe(true);
        }
        for (const pathname of ["/home", "/home/", "/admin", "/admin/finanzas", "/chat", "/resident/servicios", "/expenses", "/superadmin", "/proveedor/secret", "/fiscalizador/secret", "/api", "/api/health"]) {
            expect(isPublicAnalyticsPath(pathname), pathname).toBe(false);
        }
        expect(isAuthenticatedPanelPath("/homepage")).toBe(false);
        expect(isAuthenticatedPanelPath("/administration")).toBe(false);
    });
});

describe("public lead click listener", () => {
    it("records generate_lead for mailto and whatsapp, and click_linkedin", () => {
        expect(clicksFor("mailto:soporte@conviveconnect.com")).toEqual([
            { name: "generate_lead", params: { method: "mailto", transport_type: "beacon" } },
        ]);
        expect(clicksFor("  mailto:soporte@conviveconnect.com")).toEqual([
            { name: "generate_lead", params: { method: "mailto", transport_type: "beacon" } },
        ]);
        expect(clicksFor("https://wa.me/56999474056")).toEqual([
            { name: "generate_lead", params: { method: "whatsapp", transport_type: "beacon" } },
        ]);
        expect(clicksFor("https://api.whatsapp.com/send?phone=56999474056")).toEqual([
            { name: "generate_lead", params: { method: "whatsapp", transport_type: "beacon" } },
        ]);
        expect(clicksFor("whatsapp:+56999474056")).toEqual([
            { name: "generate_lead", params: { method: "whatsapp", transport_type: "beacon" } },
        ]);
        expect(clicksFor("https://www.linkedin.com/company/convive")).toEqual([
            { name: "click_linkedin", params: { transport_type: "beacon" } },
        ]);
        expect(clicksFor("https://lnkd.in/example")).toEqual([
            { name: "click_linkedin", params: { transport_type: "beacon" } },
        ]);
    });

    it("ignores ordinary links and lookalike hosts, and does not send the address", () => {
        expect(clicksFor("/privacy")).toEqual([]);
        expect(clicksFor("https://example.com/?next=https://wa.me/569")).toEqual([]);
        expect(clicksFor("https://notlinkedin.com/in/a")).toEqual([]);
        expect(clicksFor("https://wa.me.evil.com/1")).toEqual([]);
        expect(clicksFor("mailto:secreto@conviveconnect.com?subject=hola", { textNode: true })).toEqual([
            { name: "generate_lead", params: { method: "mailto", transport_type: "beacon" } },
        ]);
        expect(JSON.stringify(clicksFor("mailto:secreto@conviveconnect.com"))).not.toContain("secreto@");
        expect(clicksFor("mailto:a@b.c", { gtag: false })).toEqual([]);
    });
});

describe("GA4 content security policy", () => {
    it("keeps the existing Google hosts and adds the missing GA4 domains", async () => {
        const response = await proxy(new NextRequest("http://localhost/"));
        const csp = response.headers.get("content-security-policy") ?? "";
        for (const host of [
            "https://www.googletagmanager.com",
            "https://*.googletagmanager.com",
            "https://www.google-analytics.com",
            "https://*.google-analytics.com",
            "https://region1.google-analytics.com",
            "https://*.analytics.google.com",
        ]) {
            expect(csp, host).toContain(host);
        }
        const scriptSrc = csp.split(";").find(part => part.trim().startsWith("script-src")) ?? "";
        expect(scriptSrc).toContain("strict-dynamic");
        expect(scriptSrc).toContain("nonce-");
        expect(scriptSrc).not.toContain("unsafe-inline");
    });
});
