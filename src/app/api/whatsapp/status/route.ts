import { NextRequest, NextResponse } from "next/server";
import { getWhatsAppConfigStatus } from "@/lib/whatsapp";
import { getAuthenticatedAgentProfile } from "@/lib/server/agentIdentity";
import { enforceDistributedRateLimit } from "@/lib/security/rateLimit";
import { isPlatformCreatorEmail } from "@/lib/platformAccess";
import { ensureAllTemplates } from "@/lib/server/twilioContentTemplate";
import type { WhatsAppStatus } from "@/lib/types";

async function requirePlatformCreator(request: NextRequest, rateLimitKey: string) {
    const limited = await enforceDistributedRateLimit(request, rateLimitKey, { limit: 10, windowMs: 60_000 });
    if (limited) return { response: limited, profile: null };

    const profile = await getAuthenticatedAgentProfile();
    if (!profile) return { response: NextResponse.json({ error: "No autorizado" }, { status: 401 }), profile: null };
    if (profile.role !== "admin" || !isPlatformCreatorEmail(profile.email)) {
        return { response: NextResponse.json({ error: "Esta configuracion es solo para el equipo de la plataforma." }, { status: 403 }), profile: null };
    }
    return { response: null, profile };
}

export async function GET(request: NextRequest) {
    const auth = await requirePlatformCreator(request, "whatsapp.status");
    // Sin el administrador de la plataforma no hay SID, número ni nombres de variables.
    // El 429 se conserva: es un límite, no un diagnóstico.
    if (auth.response) {
        if (auth.response.status === 429) return auth.response;
        return NextResponse.json({ ok: true });
    }

    const payload: WhatsAppStatus = {
        ...getWhatsAppConfigStatus(),
        setup: {
            provider: "Twilio WhatsApp",
            inboundMethod: "POST",
            inboundContentType: "application/x-www-form-urlencoded",
            inboundPath: "/api/coco/whatsapp",
            outboundPath: "/api/whatsapp-notify",
            paymentTemplateSetupPath: "/api/whatsapp/status",
        },
    };
    return NextResponse.json(payload);
}

export async function POST(request: NextRequest) {
    const auth = await requirePlatformCreator(request, "whatsapp.template.setup");
    if (auth.response) return auth.response;

    try {
        // Registra y manda a aprobacion todas las plantillas del modulo, no solo
        // la de cobranza: sin la de avisos, las notificaciones generales fallan
        // fuera de la ventana de 24 horas.
        const templates = await ensureAllTemplates();
        return NextResponse.json({ ok: true, templates });
    } catch (error) {
        const message = error instanceof Error ? error.message : "No se pudo configurar la plantilla.";
        return NextResponse.json({ error: message }, { status: 502 });
    }
}
