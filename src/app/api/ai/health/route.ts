import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getAiHealthSnapshot } from "@/lib/ai/telemetry";

function tokenMatches(provided: string | null, expected: string) {
    if (!provided) return false;
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Telemetría de proveedores de IA. Exige AI_HEALTH_TOKEN en todo entorno:
 * los previews de Vercel corren con NODE_ENV=production pero otros despliegues
 * (staging, un servidor propio con `next dev`) no, y quedaban abiertos.
 */
export async function GET(req: NextRequest) {
    const token = process.env.AI_HEALTH_TOKEN?.trim();
    // Header only -- a query-string token ends up in access logs and proxies.
    const provided = req.headers.get("x-ai-health-token");

    if (!token) {
        return NextResponse.json({ error: "AI_HEALTH_TOKEN no configurado" }, { status: 503 });
    }

    if (!tokenMatches(provided, token)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    return NextResponse.json(getAiHealthSnapshot(), { status: 200, headers: { "Cache-Control": "no-store" } });
}
