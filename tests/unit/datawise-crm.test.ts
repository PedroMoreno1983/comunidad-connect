import { expect, it, vi, beforeEach } from "vitest";
import {
  change,
  newContact,
  summary,
  draft,
  topics,
  whatsappLink,
  type Lead,
} from "@/lib/datawiseCRM";
import { GET, POST } from "@/app/api/datawise/crm/route";
import { requireCRM } from "@/lib/security/datawise";

const m = vi.hoisted(() => ({
  user: vi.fn(),
  member: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  model: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { getUser: m.user } }),
}));
vi.mock("@/lib/security/rateLimit", () => ({
  enforceDistributedRateLimit: () => null,
}));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: m.model } };
  },
}));
vi.mock("@/lib/supabase/supabaseAdmin", () => ({
  getSupabaseAdmin: () => ({
    from: (t: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        range: m.read,
        update: m.write,
        maybeSingle: t === "datawise_crm_members" ? m.member : m.read,
        single: m.read,
      };
      return q;
    },
  }),
}));
const contact = newContact({
  name: "Empresa ficticia",
  mail: "demo@example.org",
  phone: "",
  tipo: "Empresa",
  p: "A",
  g: [13],
} as Lead["contact"]);
const lead: Lead = {
  id: 1,
  version: 1,
  contact,
  monthly: 50000,
  owner: "",
  notes: "privado",
  stage: "Nuevo",
  activities: [],
  pilots: [],
  reason: "",
  due: null,
  blocked: false,
  updated_at: "",
  next_step: "",
};
const now = "2026-12-21T12:00:00.000Z",
  actor = "test@datawiseconsultoria.com";
const mutate = (input: Record<string, unknown>, l = lead) => ({
  ...l,
  ...change(l, input, actor, now),
});
const req = (action: string, other = {}, origin = "https://example.org") =>
  new Request("https://example.org/api/datawise/crm", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ action, id: 1, version: 1, ...other }),
  });
beforeEach(() => {
  vi.resetAllMocks();
  m.user.mockResolvedValue({
    data: { user: { id: "user", email: actor, email_confirmed_at: now } },
  });
  m.member.mockResolvedValue({ data: { user_id: "user" } });
});
it("deniega visitantes, otras cuentas y miembros sin verificación", async () => {
  for (const user of [
    null,
    { email: actor },
    { email: "other@example.org", email_confirmed_at: now },
  ]) {
    m.user.mockResolvedValue({ data: { user } });
    expect((await GET()).status).toBe(403);
    expect((await POST(req("draft"))).status).toBe(403);
  }
  expect(m.read).not.toHaveBeenCalled();
});
it("exige membresía específica además del dominio", async () => {
  m.member.mockResolvedValue({ data: null });
  expect((await requireCRM()).error?.status).toBe(403);
  expect((await POST(req("save"))).status).toBe(403);
});
it("pagina todos los resultados sin caché", async () => {
  m.read
    .mockResolvedValueOnce({ data: [lead] })
    .mockResolvedValueOnce({ data: [] });
  const res = await GET();
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect((await res.json()).leads).toHaveLength(1);
});
it("rechaza solicitudes de otro origen y fichas desactualizadas", async () => {
  expect((await POST(req("save", {}, "https://other.example"))).status).toBe(
    403,
  );
  m.read.mockResolvedValue({ data: lead });
  expect((await POST(req("save", { version: 0 }))).status).toBe(409);
  expect(m.write).not.toHaveBeenCalled();
});
it("la baja cancela la agenda y bloquea correos y llamadas", async () => {
  const event = {
    action: "activity",
    kind: "Demo",
    text: "Prueba",
    at: "2027-01-02T15:00:00Z",
  };
  const scheduled = mutate(event);
  const excluded = mutate(
    { action: "exclude", blocked: true, reason: "Solicitud" },
    scheduled,
  );
  expect(excluded.activities[1].canceled).toBe(true);
  expect(() =>
    mutate({ ...event, kind: "Llamada", at: now }, excluded),
  ).toThrow();
  expect(() => draft(excluded, topics[0], "hola")).toThrow();
  expect(() =>
    mutate({ action: "exclude", blocked: false, reason: "" }, excluded),
  ).toThrow();
  m.read.mockResolvedValue({ data: { ...excluded, version: 1 } });
  expect((await POST(req("draft", { topic: topics[0] }))).status).toBe(403);
  expect(m.model).not.toHaveBeenCalled();
});
it("no envía datos de contacto al modelo", async () => {
  vi.stubEnv("OPENAI_API_KEY", "test");
  try {
    m.read.mockResolvedValue({ data: lead });
    m.model.mockResolvedValue({
      choices: [{ message: { content: "Texto de prueba" } }],
    });
    const r = await (await POST(req("draft", { topic: topics[1] }))).json();
    expect(r.ai).toBe(true);
    expect(r.draft).toContain(contact.name);
    for (const text of [contact.name, contact.mail, lead.notes])
      expect(JSON.stringify(m.model.mock.calls)).not.toContain(text);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("comprueba fechas de pilotos e importes", () => {
  const pilot = {
    name: "Edificio",
    units: 15,
    start: "2027-01-01",
    end: "2027-03-01",
    state: "En curso",
  };
  const active = mutate({ action: "pilot", index: 0, pilot });
  expect(summary([active]).pilots).toBe(1);
  expect(() =>
    mutate({
      action: "pilot",
      index: 0,
      pilot: { ...pilot, end: "2026-12-01" },
    }),
  ).toThrow();
  expect(() =>
    mutate({ action: "save", fields: { ...lead, monthly: -1 } }),
  ).toThrow();
});
it("distingue ingresos potenciales, ganados y perdidos", () => {
  expect(
    summary([
      lead,
      { ...lead, stage: "Ganado" },
      { ...lead, stage: "Perdido" },
      { ...lead, blocked: true },
    ]),
  ).toMatchObject({ estimated: 50000, recurring: 50000, conversion: 25 });
  expect(summary([]).conversion).toBe(0);
});
it("conserva la trazabilidad sin permitir modificar el contacto por save", () => {
  const next = mutate({
    action: "save",
    fields: { ...lead, stage: "Contactado", contact: null },
  });
  expect(next.contact).toEqual(contact);
  expect(next.activities[0].actor).toBe(actor);
  expect(next.version).toBe(2);
});
it("abre WhatsApp solo con un teléfono válido y sin exclusión", () => {
  const to = (phone: string, blocked = false) =>
    whatsappLink(
      { ...lead, blocked, contact: { ...contact, phone } },
      "Hola & adiós\n¿Sí?",
    );
  const link = "https://wa.me/56912345678?text=Hola%20%26%20adi%C3%B3s%0A%C2%BFS%C3%AD%3F";
  expect(to("+56912345678")).toBe(link);
  expect(to("9 1234 5678")).toBe(link);
  for (const phone of ["", "123", "+5491112345678", "912345678 / 987654321"])
    expect(to(phone)).toBe("");
  expect(to("+56912345678", true)).toBe("");
});
it("prepara un mensaje de WhatsApp sin formato de correo", async () => {
  vi.stubEnv("OPENAI_API_KEY", "test");
  try {
    m.read.mockResolvedValue({ data: lead });
    m.model.mockResolvedValue({
      choices: [{ message: { content: "Texto de prueba" } }],
    });
    const r = await (
      await POST(req("draft", { topic: topics[0], channel: "WhatsApp" }))
    ).json();
    expect(r.draft).toContain("Texto de prueba");
    expect(r.draft).toContain("no recibir más mensajes");
    expect(r.draft).not.toContain("Asunto:");
    expect(JSON.stringify(m.model.mock.calls)).toContain("mensaje de WhatsApp");
    expect(
      (await POST(req("draft", { topic: topics[0], channel: "SMS" }))).status,
    ).toBe(403);
  } finally {
    vi.unstubAllEnvs();
  }
  const unnamed = { ...contact, name: "Sin nombre +56912345678" };
  expect(
    draft({ ...lead, contact: unnamed }, topics[0], "x", "WhatsApp"),
  ).not.toContain("Sin nombre");
});
