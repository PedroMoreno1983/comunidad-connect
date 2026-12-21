export const stages = [
  "Nuevo",
  "Contactado",
  "Reunión",
  "Demo",
  "Piloto",
  "Propuesta",
  "Ganado",
  "Perdido",
];
export const regions = [
  "",
  "Tarapacá",
  "Antofagasta",
  "Atacama",
  "Coquimbo",
  "Valparaíso",
  "O’Higgins",
  "Maule",
  "Biobío",
  "La Araucanía",
  "Los Lagos",
  "Aysén",
  "Magallanes",
  "Metropolitana",
  "Los Ríos",
  "Arica y Parinacota",
  "Ñuble",
];
export const pilotStates = [
  "Preparación",
  "En curso",
  "Convertido",
  "Cancelado",
];
export const kinds = ["Llamada", "Reunión", "Demo", "Correo", "Nota"];
export const topics = [
  "Cierre mensual",
  "Consultas de residentes",
  "Rendición al comité",
  "Migración de cartera",
];
export type Contact = {
  name: string;
  mail: string;
  phone: string;
  extra: string;
  web: string;
  tipo: string;
  p: string;
  g: number[];
  reg: string;
  src: string;
  fecha?: string;
  canal?: string;
  c?: string;
};
export type Activity = {
  id: string;
  kind: string;
  at: string;
  text: string;
  actor: string;
  created: string;
  canceled?: boolean;
};
export type Pilot = {
  name: string;
  start: string;
  end: string;
  units: number;
  state: string;
};
export type Lead = {
  id: number;
  contact: Contact;
  stage: string;
  owner: string;
  next_step: string;
  due: string | null;
  monthly: number;
  notes: string;
  blocked: boolean;
  reason: string;
  activities: Activity[];
  pilots: Pilot[];
  version: number;
  updated_at: string;
};
export function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("invalid");
}
function str(x: unknown, limit: number, required = false) {
  check(
    typeof x === "string" &&
      x.length <= limit &&
      (!required || x.trim()) &&
      !x.includes("\0"),
  );
  return x.trim();
}
function amount(x: unknown) {
  check(
    typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 1000000000,
  );
  return x;
}
function day(x: unknown) {
  check(
    typeof x === "string" &&
      /^20\d\d-\d\d-\d\d$/.test(x) &&
      new Date(x).toISOString().slice(0, 10) === x,
  );
  return x;
}
export function newContact(c: Contact) {
  const mail = str(c.mail, 254, true).toLowerCase(),
    phone = str(c.phone, 20).replace(/[ ()-]/g, "");
  check(
    /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(mail) &&
      (!phone || /^\+56[2-9]\d{8}$/.test(phone)),
  );
  check(
    ["Empresa", "Profesional"].includes(c.tipo) &&
      ["A", "B", "C"].includes(c.p),
  );
  check(
    Array.isArray(c.g) &&
      c.g.length &&
      c.g.length <= 16 &&
      c.g.every((n) => Number.isInteger(n) && regions[n]),
  );
  return {
    name: str(c.name, 180, true),
    mail,
    phone,
    tipo: c.tipo,
    p: c.p,
    g: c.g,
    reg: c.g.map((n) => regions[n]).join(" · "),
    extra: "",
    src: "",
    web: "",
    canal: "Manual",
  };
}
export function change(
  old: Lead,
  input: Record<string, unknown>,
  actor: string,
  now: string,
) {
  const h = [...old.activities];
  function log(kind: string, text: string, at = now) {
    h.unshift({ kind, text, at, actor, created: now, id: crypto.randomUUID() });
  }
  const patch: Partial<Lead> = {
    version: old.version + 1,
    updated_at: now,
    activities: h,
  };
  switch (input.action) {
    case "save": {
      const x = input.fields as Lead;
      check(stages.includes(x.stage));
      if (old.blocked) check(x.stage === old.stage && !x.next_step && !x.due);
      Object.assign(patch, {
        stage: x.stage,
        monthly: amount(x.monthly),
        notes: str(x.notes, 4000),
        owner: str(x.owner, 100),
        due: x.due ? day(x.due) : null,
        next_step: str(x.next_step, 200),
      });
      if (old.stage !== x.stage) log("Etapa", old.stage + " → " + x.stage);
      break;
    }
    case "activity": {
      const k = str(input.kind, 30);
      check(kinds.includes(k) && (!old.blocked || k === "Nota"));
      const at = new Date(str(input.at, 32, true)).toISOString();
      check(k === "Demo" || k === "Reunión" || at <= now);
      log(k, str(input.text, 1000, true), at);
      break;
    }
    case "cancel": {
      const i = h.findIndex(
        (a) =>
          a.id === input.event &&
          !a.canceled &&
          a.at > now &&
          ["Demo", "Reunión"].includes(a.kind),
      );
      check(i >= 0);
      h[i] = { ...h[i], canceled: true };
      log("Cancelación", h[i].kind + " · " + h[i].text);
      break;
    }
    case "exclude": {
      const reason = str(input.reason, 400, true);
      check(input.blocked === !old.blocked);
      Object.assign(patch, {
        blocked: input.blocked,
        reason: input.blocked ? reason : "",
        next_step: "",
        due: null,
      });
      if (input.blocked)
        h.forEach((a, i) => {
          if (a.at > now) h[i] = { ...a, canceled: true };
        });
      log(input.blocked ? "Exclusión" : "Reactivación", reason);
      break;
    }
    case "pilot": {
      const x = input.pilot as Pilot;
      const p = {
        name: str(x.name, 140, true),
        units: amount(x.units),
        start: day(x.start),
        end: day(x.end),
        state: str(x.state, 24),
      };
      check(
        !old.blocked &&
          p.units > 0 &&
          p.end >= p.start &&
          pilotStates.includes(p.state),
      );
      const pilots = [...old.pilots],
        i = Number(input.index);
      check(Number.isInteger(i) && i >= 0 && i <= pilots.length && i < 200);
      check(
        !pilots.some(
          (q, j) => j !== i && q.name.toLowerCase() === p.name.toLowerCase(),
        ),
      );
      pilots[i] = p;
      patch.pilots = pilots;
      log("Piloto", p.name + " · " + p.state + " · " + p.units + " unidades");
      break;
    }
    default:
      throw new Error("invalid");
  }
  return patch;
}
export function summary(rows: Lead[]) {
  const won = rows.filter((x) => x.stage === "Ganado");
  const live = rows.filter(
    (x) => !x.blocked && !["Ganado", "Perdido"].includes(x.stage),
  );
  const total = (a: Lead[]) => a.reduce((s, l) => s + l.monthly, 0);
  return {
    won: won.length,
    conversion: rows.length ? (100 * won.length) / rows.length : 0,
    open: live.length,
    estimated: total(live),
    recurring: total(won),
    pilots: rows.flatMap((x) => x.pilots).filter((p) => p.state === "En curso")
      .length,
  };
}
export function fallback(topic: string) {
  return (
    "¿Podemos coordinar una demostración de 20 minutos de Convive Connect sobre " +
    topic.toLowerCase() +
    "? Podemos revisar el proceso con una comunidad ficticia y comparar los pasos con su forma de trabajo actual, sin trasladar datos reales."
  );
}
export function draft(lead: Lead, topic: string, body: string) {
  check(!lead.blocked && topics.includes(topic));
  return (
    "Asunto: " +
    topic +
    " con Convive Connect\n\nHola, " +
    lead.contact.name +
    ":\n\n" +
    body +
    "\n\nEquipo DataWise SpA · Convive Connect\nSi prefieren no recibir nuevos mensajes, respondan a este correo para solicitar la baja."
  );
}
