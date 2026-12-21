import { NextResponse } from "next/server";
import OpenAI from "openai";
import { requireCRM } from "@/lib/security/datawise";
import { getSupabaseAdmin } from "@/lib/supabase/supabaseAdmin";
import { enforceDistributedRateLimit } from "@/lib/security/rateLimit";
import {
  change,
  newContact,
  topics,
  fallback,
  draft,
  type Lead,
} from "@/lib/datawiseCRM";

const headers = { "Cache-Control": "private, no-store, max-age=0" };
const reply = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers });
const fail = (error: string, status = 400) => reply({ error }, status);
const conflict = () =>
  fail("La ficha cambió. Actualiza la lista y repite la operación.", 409);
const table = () => getSupabaseAdmin().from("datawise_crm");

export async function GET() {
  const auth = await requireCRM();
  if (auth.error) return auth.error;
  const leads: Lead[] = [];
  for (;;) {
    const { data, error } = await table()
      .select("*")
      .order("id")
      .range(leads.length, leads.length + 499);
    if (error || !data) return fail("No se pudo cargar el CRM.", 503);
    if (!data.length) break;
    leads.push(...(data as Lead[]));
  }
  return reply({ leads });
}

export async function POST(req: Request) {
  const auth = await requireCRM();
  if (auth.error) return auth.error;
  if (
    !req.headers.get("content-type")?.startsWith("application/json") ||
    (req.headers.get("origin") &&
      req.headers.get("origin") !== new URL(req.url).origin)
  )
    return fail("Origen no autorizado.", 403);
  const raw = await req.text();
  if (raw.length > 24000) return fail("Contenido demasiado largo.", 413);
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return fail("Formato inválido.");
  }
  if (!input || typeof input !== "object") return fail("Faltan datos.");
  if (input.action === "create") {
    let contact;
    try {
      contact = newContact(input.contact);
    } catch {
      return fail("Revisa nombre, región, correo y teléfono chileno.");
    }
    const { data: other, error: lookup } = await table()
      .select("id")
      .eq("contact->>extra", contact.mail)
      .limit(1);
    if (lookup) return fail("No se pudo verificar el correo.", 503);
    if (other?.length) return fail("Este correo figura en otra ficha.", 409);
    if (contact.phone) {
      const phone = await table()
        .select("id")
        .eq("contact->>phone", contact.phone)
        .limit(1);
      if (phone.error) return fail("No se pudo verificar el teléfono.", 503);
      if (phone.data?.length)
        return fail("Este teléfono figura en otra ficha.", 409);
    }
    const { data, error } = await table().insert({ contact }).select().single();
    if (error?.code === "23505")
      return fail("Ya existe una ficha con este correo.", 409);
    return error
      ? fail("No se pudo crear la ficha.", 503)
      : reply({ lead: data }, 201);
  }
  if (!Number.isSafeInteger(input.id) || !Number.isSafeInteger(input.version))
    return fail("Ficha inválida.");
  const { data, error } = await table()
    .select("*")
    .eq("id", input.id)
    .maybeSingle();
  if (error) return fail("No se pudo comprobar la ficha.", 503);
  if (!data) return fail("Ficha no encontrada.", 404);
  const old = data as Lead;
  if (input.version !== old.version) return conflict();
  if (input.action === "draft") {
    if (old.blocked || !topics.includes(input.topic))
      return fail("Borrador no permitido.", 403);
    const limited = await enforceDistributedRateLimit(req, "datawise.draft", {
      limit: 10,
      windowMs: 60000,
    });
    if (limited) return limited;
    let body = "";
    if (process.env.OPENAI_API_KEY)
      try {
        const client = new OpenAI({ timeout: 15000, maxRetries: 0 });
        const result = await client.chat.completions.create({
          model: "gpt-4.1-mini",
          store: false,
          max_tokens: 220,
          messages: [
            {
              role: "system",
              content:
                "Redacta solo el cuerpo de un correo B2B en español de Chile, 60 a 90 palabras. Ofrece una demo de 20 minutos con una comunidad ficticia de Convive Connect, software de administración de condominios. Incluye una pregunta concreta sobre su proceso. Sin saludo, asunto, firma, marcadores, cifras de ahorro, precios, enlaces, promesas ni afirmaciones de cumplimiento.",
            },
            {
              role: "user",
              content: JSON.stringify({
                tema: input.topic,
                perfil: old.contact.tipo,
                etapa: old.stage,
                cobertura:
                  old.contact.g.length === 1 ? "local" : "varias regiones",
              }),
            },
          ],
        });
        body = result.choices[0]?.message.content?.trim() || "";
      } catch {
        /* Use a labeled, editable template when the model is unavailable. */
      }
    const latest = await table()
      .select("blocked,version")
      .eq("id", old.id)
      .single();
    if (
      !latest.data ||
      latest.data.blocked ||
      latest.data.version !== old.version
    )
      return conflict();
    return reply({
      draft: draft(old, input.topic, body || fallback(input.topic)),
      ai: !!body,
    });
  }
  let patch;
  try {
    patch = change(old, input, auth.user.email!, new Date().toISOString());
  } catch {
    return fail(
      "Acción no permitida o datos inválidos. Revisa fechas, montos y exclusiones.",
    );
  }
  const updated = await table()
    .update(patch)
    .eq("id", old.id)
    .eq("version", old.version)
    .select()
    .maybeSingle();
  if (updated.error) return fail("No se pudieron guardar los cambios.", 503);
  return updated.data ? reply({ lead: updated.data }) : conflict();
}
