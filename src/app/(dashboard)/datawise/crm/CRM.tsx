"use client";
import { useEffect, useState, useRef, type FormEvent } from "react";
import {
  stages,
  regions,
  summary,
  kinds,
  pilotStates,
  topics,
  channels,
  whatsappLink,
  type Lead,
  type Activity,
} from "@/lib/datawiseCRM";
import css from "./crm.module.css";

const api = "/api/datawise/crm";
const money = (v: number) =>
  v.toLocaleString("es-CL", {
    style: "currency",
    currency: "CLP",
    maximumFractionDigits: 0,
  });
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const day = (s: string) => s.split("-").reverse().join("/");
const local = (s: string) =>
  new Date(s).toLocaleString("es-CL", {
    dateStyle: "short",
    timeStyle: "short",
  });
const options = (a: string[]) => a.map((v) => <option key={v}>{v}</option>);
const dateInput = (date = new Date()) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
function calendar(l: Lead, a: Activity) {
  const stamp = (x: Date) =>
    x.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const name = l.contact.name.replace(/[\r\n,;\\]/g, " ");
  const content = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//DataWise//CRM//ES",
    "BEGIN:VEVENT",
    "UID:" + a.id + "@conviveconnect.com",
    "DTSTAMP:" + stamp(new Date()),
    "DTSTART:" + stamp(new Date(a.at)),
    "DTEND:" + stamp(new Date(Date.parse(a.at) + 1800000)),
    "SUMMARY:" + a.kind + " - " + name,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
  const link = document.createElement("a");
  link.download = "Convive-" + a.kind + ".ics";
  link.href = URL.createObjectURL(
    new Blob([content], { type: "text/calendar" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

export default function CRM() {
  const [leads, setLeads] = useState<Lead[]>([]),
    [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<number | null>(null),
    [view, setView] = useState("Cartera");
  const [q, search] = useState(""),
    [reg, region] = useState(""),
    [p, priority] = useState(""),
    [s, stage] = useState(""),
    [type, profile] = useState("");
  const [error, setError] = useState(""),
    [refresh, reload] = useState(0),
    [page, paginate] = useState(0);
  const [clock, tick] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(api, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!controller.signal.aborted) {
          setLeads(data.leads);
          setError("");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLeads([]);
          setError(
            "No se pudo abrir la cartera. Verifica tu acceso y vuelve a intentar.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    const timer = setInterval(() => tick(Date.now()), 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [refresh]);
  const now = clock ? new Date(clock) : new Date();
  const today = dateInput(now).slice(0, 10);
  const filtered = leads
    .filter((l) => {
      const c = l.contact;
      return (
        (!reg || c.g.includes(+reg)) &&
        (!p || p === c.p) &&
        (!s || l.stage === s) &&
        (!type || type === c.tipo) &&
        (!q ||
          norm(
            [l.id, c.name, c.mail, c.phone, c.extra, l.owner].join(" "),
          ).includes(norm(q.trim()))) &&
        (view === "Exclusiones" ? l.blocked : !l.blocked) &&
        (view !== "Pilotos" || l.pilots.length > 0)
      );
    })
    .sort(
      (a, b) =>
        a.contact.p.localeCompare(b.contact.p) ||
        a.contact.name.localeCompare(b.contact.name, "es"),
    );
  const stats = summary(filtered);
  const agenda = filtered
    .flatMap((l) => [
      ...(l.due
        ? [
            {
              l,
              label: l.next_step || "Seguimiento",
              date: l.due,
              when: day(l.due),
              kind: "Tarea",
            },
          ]
        : []),
      ...l.activities
        .filter(
          (a) =>
            !a.canceled &&
            a.at >= now.toISOString() &&
            ["Reunión", "Demo"].includes(a.kind),
        )
        .map((a) => ({
          l,
          label: a.text,
          date: dateInput(new Date(a.at)),
          when: local(a.at),
          kind: a.kind,
        })),
      ...l.pilots
        .filter((x) => ["En curso", "Preparación"].includes(x.state))
        .map((x) => ({
          l,
          label: x.name,
          date: x.end,
          when: day(x.end),
          kind: "Fin de piloto",
        })),
    ])
    .sort((a, b) => a.date.localeCompare(b.date));
  const active = leads.find((l) => l.id === selected);
  const clear = () => {
    search("");
    region("");
    priority("");
    stage("");
    profile("");
    paginate(0);
  };
  const last = Math.max(0, Math.ceil(filtered.length / 25) - 1),
    current = Math.min(page, last);
  return (
    <div className={css.crm}>
      <header>
        <div>
          <small>DATAWISE &nbsp; / &nbsp; VENTAS</small>
          <h1>CRM comercial</h1>
        </div>
        <button
          onClick={() => {
            setLoading(true);
            reload(refresh + 1);
          }}
          disabled={loading}
        >
          Actualizar
        </button>
        <button className={css.primary} onClick={() => setSelected(0)}>
          + Prospecto
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <nav>
        {["Cartera", "Agenda", "Pilotos", "Exclusiones"].map((v) => (
          <button
            key={v}
            aria-pressed={view === v}
            onClick={() => {
              clear();
              setView(v);
            }}
          >
            {v}
          </button>
        ))}
      </nav>
      <div className={css.metrics}>
        {[
          ["Prospectos", filtered.length],
          ["En curso", stats.open],
          ["Pilotos activos", stats.pilots],
          ["Ganados", stats.won],
          ["Conversión", stats.conversion.toFixed(1) + "%"],
          ["Potencial / mes", money(stats.estimated)],
          ["Ganado / mes", money(stats.recurring)],
        ].map(([k, v]) => (
          <div key={k}>
            {k}
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <details>
        <summary>Cómo se calculan las cifras</summary>Se usa la selección
        filtrada. La conversión es la proporción de prospectos ganados. El
        potencial suma los montos mensuales en CLP de oportunidades abiertas sin
        ponderar, sin perdidos, ganados ni excluidos. El ingreso ganado es el
        acordado, no la recaudación. Los importes no registrados cuentan como
        cero. La cartera omite exclusiones.
      </details>
      <div className={css.filters} onChange={() => paginate(0)}>
        <input
          type="search"
          aria-label="Buscar"
          placeholder="Nombre, correo, teléfono o responsable"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Región"
          value={reg}
          onChange={(e) => region(e.target.value)}
        >
          <option value="">Todas las regiones</option>
          {regions.map(
            (v, i) =>
              v && (
                <option key={i} value={i}>
                  {v}
                </option>
              ),
          )}
        </select>
        <select
          aria-label="Prioridad"
          value={p}
          onChange={(e) => priority(e.target.value)}
        >
          <option value="">Prioridad</option>
          {options(["A", "B", "C"])}
        </select>
        <select
          aria-label="Etapa"
          value={s}
          onChange={(e) => stage(e.target.value)}
        >
          <option value="">Etapas</option>
          {options(stages)}
        </select>
        <select
          aria-label="Perfil"
          value={type}
          onChange={(e) => profile(e.target.value)}
        >
          <option value="">Perfiles</option>
          {options(["Empresa", "Profesional"])}
        </select>
        <button onClick={clear}>Limpiar</button>
      </div>
      {loading ? (
        <p role="status">Cargando cartera…</p>
      ) : view === "Agenda" ? (
        <>
          <p>
            {agenda.length} pendientes · Horario del dispositivo · Abre la ficha
            para gestionar cada actividad.
          </p>
          {agenda.map(({ l, label, date, when, kind }, i) => (
            <button
              key={i}
              className={css.row}
              onClick={() => setSelected(l.id)}
            >
              <strong>
                {when} {date < today ? "· Vencida" : ""}
              </strong>
              <span>
                {kind} · {label}
              </span>
              <span>{l.contact.name}</span>
            </button>
          ))}
        </>
      ) : (
        <>
          <div className={css.pager}>
            <span>
              {filtered.length} resultados · Página {current + 1} de {last + 1}
            </span>
            <button disabled={!current} onClick={() => paginate(current - 1)}>
              Anterior
            </button>
            <button
              disabled={current >= last}
              onClick={() => paginate(current + 1)}
            >
              Siguiente
            </button>
          </div>
          {filtered.slice(current * 25, current * 25 + 25).map((l) => (
            <button
              className={css.row}
              key={l.id}
              onClick={() => setSelected(l.id)}
            >
              <span>
                <b>{l.contact.p}</b> {l.contact.name}
                <small>
                  {l.contact.tipo} ·{" "}
                  {l.contact.g.length > 1
                    ? l.contact.g.length + " regiones"
                    : l.contact.reg || "Sin región"}
                </small>
              </span>
              <span>
                {l.blocked ? "No contactar" : l.stage} · {money(l.monthly)}
                <small>{l.owner || "Sin asignar"}</small>
              </span>
              <span>
                {l.blocked
                  ? l.reason
                  : view === "Pilotos"
                    ? l.pilots.map((x) => x.name + " · " + x.state).join(", ")
                    : l.next_step || "Sin tarea"}
                <small>
                  {l.due && day(l.due)}{" "}
                  {l.due && l.due < today ? "· Vencida" : ""}
                </small>
              </span>
            </button>
          ))}
          {!filtered.length && <p>Sin resultados para estos filtros.</p>}
        </>
      )}
      {selected !== null && (
        <Editor
          key={selected}
          lead={active}
          close={() => setSelected(null)}
          update={(l) => {
            setLeads((prev) => [l, ...prev.filter((x) => x.id !== l.id)]);
            if (!active || active.blocked !== l.blocked) {
              clear();
              setView(l.blocked ? "Exclusiones" : "Cartera");
            }
            setSelected(l.id);
          }}
        />
      )}
    </div>
  );
}
function Editor({
  lead: l,
  close,
  update,
}: {
  lead?: Lead;
  close: () => void;
  update: (l: Lead) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState("Oportunidad"),
    [message, msg] = useState(""),
    [busy, setBusy] = useState(false);
  const [topic, choose] = useState(topics[0]),
    [channel, setChannel] = useState(channels[0]),
    [text, edit] = useState(""),
    [index, pick] = useState(-1);
  const [dirty, mark] = useState(false);
  const c = l?.contact,
    pilot = l?.pilots[index];
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  function leave() {
    return (
      !busy && (!dirty || window.confirm("¿Descartar los cambios sin guardar?"))
    );
  }
  async function send(input: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    msg("");
    try {
      const r = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, id: l?.id, version: l?.version }),
      });
      const result = await r.json();
      if (!r.ok) {
        msg(
          result.error || "No se pudo completar. Actualiza e intenta de nuevo.",
        );
        return;
      }
      if (result.draft) {
        edit(result.draft);
        msg(
          result.ai
            ? "Borrador de IA. Revisa el contenido."
            : "Plantilla local. IA no disponible.",
        );
        return;
      }
      update(result.lead);
      mark(false);
      pick(-1);
      edit("");
      msg("Cambios guardados.");
      if (input.action === "exclude") setTab("Oportunidad");
    } catch {
      msg("No se pudo confirmar el cambio. Actualiza antes de repetirlo.");
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    if (!l)
      return send({
        action: "create",
        contact: { ...v, g: [Number(v.region)] },
      });
    if (tab === "Oportunidad")
      return send({
        action: "save",
        fields: { next_step: "", due: null, ...v, monthly: Number(v.monthly) },
      });
    if (tab === "Historial")
      return send({
        action: "activity",
        ...v,
        at: new Date(v.at).toISOString(),
      });
    if (tab === "Pilotos")
      return send({
        action: "pilot",
        pilot: { ...v, units: Number(v.units) },
        index: index < 0 ? l.pilots.length : index,
      });
    if (
      tab === "Exclusión" &&
      window.confirm(
        l.blocked
          ? "¿Hay una nueva autorización documentada para contactar?"
          : "¿Excluir de toda gestión de contacto y cancelar tareas y citas futuras en el CRM?",
      )
    )
      return send({ action: "exclude", blocked: !l.blocked, reason: v.reason });
  }
  const safeLink = (url: string, label: string) =>
    /^https:\/\//i.test(url) && (
      <a href={url} target="_blank" rel="noreferrer">
        {label}
      </a>
    );
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (leave()) close();
      }}
    >
      <header>
        <h2>{c?.name || "Nuevo prospecto"}</h2>
        <button
          onClick={() => {
            if (leave()) close();
          }}
        >
          Cerrar
        </button>
      </header>
      {c && l && (
        <>
          <p>
            {c.tipo} · Prioridad {c.p} · {c.reg || "Sin región"}{" "}
            {c.c && " · " + c.c} {c.canal && " · " + c.canal}
          </p>
          {l.blocked ? (
            <p role="alert">No contactar · {l.reason}</p>
          ) : (
            <p>
              {[c.mail, c.extra, c.phone].filter(Boolean).join(" · ")}
              <br />
              {safeLink(c.src, "Ficha MINVU")} &nbsp;{" "}
              {safeLink(c.web, "Sitio comercial")}
            </p>
          )}
          <nav>
            {[
              "Oportunidad",
              "Historial",
              ...(!l.blocked ? ["Pilotos", "Borrador"] : []),
              "Exclusión",
            ].map((v) => (
              <button
                key={v}
                aria-pressed={tab === v}
                onClick={() => {
                  if (tab !== v && leave()) {
                    setTab(v);
                    mark(false);
                    pick(-1);
                    msg("");
                  }
                }}
              >
                {v}
              </button>
            ))}
          </nav>
        </>
      )}
      <div role="status" className={css.message}>
        {busy ? "Procesando…" : message}
      </div>
      <form
        key={tab + "-" + l?.version + "-" + index}
        onSubmit={submit}
        onChange={() => mark(true)}
      >
        <fieldset disabled={busy}>
          {!l ? (
            <>
              <label>
                Nombre o razón social
                <input required name="name" maxLength={180} />
              </label>
              <label>
                Correo comercial (o teléfono)
                <input type="email" name="mail" />
              </label>
              <label>
                Teléfono
                <input name="phone" placeholder="+56912345678" />
              </label>
              <label>
                Región
                <select name="region" required defaultValue="">
                  <option value="">Selecciona</option>
                  {regions.map(
                    (v, i) =>
                      v && (
                        <option key={v} value={i}>
                          {v}
                        </option>
                      ),
                  )}
                </select>
              </label>
              <label>
                Perfil
                <select name="tipo">
                  {options(["Empresa", "Profesional"])}
                </select>
              </label>
              <label>
                Prioridad<select name="p">{options(["A", "B", "C"])}</select>
              </label>
            </>
          ) : tab === "Oportunidad" ? (
            <>
              <label>
                Etapa
                <select name="stage" defaultValue={l.stage}>
                  {options(l.blocked ? [l.stage] : stages)}
                </select>
              </label>
              <label>
                Responsable
                <input name="owner" defaultValue={l.owner} maxLength={100} />
              </label>
              <label>
                Ingreso mensual estimado o acordado (CLP)
                <input
                  type="number"
                  min="0"
                  required
                  max="1000000000"
                  name="monthly"
                  defaultValue={l.monthly}
                />
              </label>
              {!l.blocked && (
                <>
                  <label>
                    Próxima acción
                    <input
                      name="next_step"
                      defaultValue={l.next_step}
                      maxLength={200}
                    />
                  </label>
                  <label>
                    Fecha de seguimiento
                    <input name="due" type="date" defaultValue={l.due || ""} />
                  </label>
                </>
              )}
              <label>
                Notas internas
                <textarea
                  name="notes"
                  defaultValue={l.notes}
                  maxLength={4000}
                />
              </label>
            </>
          ) : tab === "Historial" ? (
            <>
              <label>
                Actividad
                <select name="kind">
                  {options(l.blocked ? ["Nota"] : kinds)}
                </select>
              </label>
              <label>
                Fecha y hora local
                <input
                  type="datetime-local"
                  name="at"
                  required
                  defaultValue={dateInput()}
                />
              </label>
              <label>
                Resultado o detalles de la cita
                <textarea required name="text" maxLength={1000} />
              </label>
              <small>
                Para agendar, selecciona Demo o Reunión con fecha futura. El
                calendario se descarga aparte y no envía invitaciones.
              </small>
            </>
          ) : tab === "Pilotos" ? (
            <>
              <label>
                Condominio piloto
                <input
                  required
                  name="name"
                  defaultValue={pilot?.name}
                  maxLength={140}
                />
              </label>
              <label>
                Unidades
                <input
                  required
                  type="number"
                  name="units"
                  min="1"
                  defaultValue={pilot?.units}
                />
              </label>
              <label>
                Inicio
                <input
                  required
                  type="date"
                  name="start"
                  defaultValue={pilot?.start}
                />
              </label>
              <label>
                Fin previsto
                <input
                  required
                  type="date"
                  name="end"
                  defaultValue={pilot?.end}
                />
              </label>
              <label>
                Estado
                <select name="state" defaultValue={pilot?.state}>
                  {options(pilotStates)}
                </select>
              </label>
            </>
          ) : tab === "Exclusión" ? (
            <>
              <p>
                {l.blocked
                  ? "Registra la autorización explícita antes de reactivar. Las citas canceladas no se recuperan."
                  : "Se cancelarán tareas y citas futuras internas y se bloquearán los borradores. Elimina por separado eventos ya exportados."}
              </p>
              <label>
                {l.blocked
                  ? "Respaldo de autorización"
                  : "Motivo o solicitud de baja"}
                <textarea name="reason" required maxLength={400} />
              </label>
            </>
          ) : null}
          {tab !== "Borrador" && (
            <button className={css.primary}>
              {tab === "Exclusión"
                ? l?.blocked
                  ? "Reactivar contacto"
                  : "No contactar"
                : tab === "Historial"
                  ? "Registrar actividad"
                  : tab === "Pilotos" && index < 0
                    ? "Agregar piloto"
                    : "Guardar"}
            </button>
          )}
        </fieldset>
      </form>
      {l && tab === "Borrador" && (
        <>
          <label>
            Canal
            <select
              value={channel}
              disabled={busy}
              onChange={(e) => {
                setChannel(e.target.value);
                edit("");
                mark(false);
                msg("");
              }}
            >
              {options(channels)}
            </select>
          </label>
          <label>
            Enfoque
            <select
              value={topic}
              onChange={(e) => {
                choose(e.target.value);
                edit("");
                msg("");
              }}
            >
              {options(topics)}
            </select>
          </label>
          <button
            disabled={busy}
            onClick={() => send({ action: "draft", topic, channel })}
          >
            {channel === "WhatsApp"
              ? "Preparar mensaje con IA"
              : "Preparar correo con IA"}
          </button>
          <textarea
            aria-label={
              channel === "WhatsApp" ? "Mensaje editable" : "Correo editable"
            }
            rows={10}
            value={text}
            onChange={(e) => {
              edit(e.target.value);
              mark(true);
            }}
          />
          <button
            disabled={!text || busy}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                msg("Copiado. No se ha enviado.");
              } catch {
                msg("Selecciona y copia el texto manualmente.");
              }
            }}
          >
            Copiar borrador
          </button>
          {channel === "WhatsApp" &&
            (whatsappLink(l, "Hola") ? (
              <>
                {whatsappLink(l, text) && (
                  <a
                    className={css.whatsapp}
                    href={whatsappLink(l, text)}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() =>
                      msg("Envíalo en WhatsApp y vuelve a registrarlo aquí.")
                    }
                  >
                    Escribir por WhatsApp
                  </a>
                )}
                <button
                  disabled={!text.trim() || busy}
                  onClick={() =>
                    send({
                      action: "activity",
                      kind: "WhatsApp",
                      at: new Date(dateInput()).toISOString(),
                      text: ("Mensaje enviado: " + text.trim()).slice(0, 1000),
                    })
                  }
                >
                  Ya lo envié, registrar
                </button>
                <p>
                  Se abre tu propio WhatsApp con el texto escrito. El CRM no
                  envía nada por ti.
                </p>
              </>
            ) : (
              <p>Esta ficha no tiene un teléfono chileno válido.</p>
            ))}
          <p>
            Solo se prepara texto. Comprueba la autorización comercial y las
            exclusiones antes de usarlo.
          </p>
        </>
      )}
      {l &&
        tab === "Pilotos" &&
        l.pilots.map((x, i) => (
          <article key={i}>
            <strong>
              {x.name} · {x.state}
            </strong>
            <p>
              {x.units} unidades · {day(x.start)} – {day(x.end)}
            </p>
            <button
              onClick={() => {
                if (leave()) {
                  pick(i === index ? -1 : i);
                  mark(false);
                  msg("");
                }
              }}
            >
              {index === i ? "Salir de edición" : "Editar piloto"}
            </button>
          </article>
        ))}
      {l &&
        tab === "Historial" &&
        l.activities.map((a) => (
          <article key={a.id}>
            <strong>
              {a.kind} · {local(a.at)} {a.canceled ? "· Cancelada" : ""}
            </strong>
            <p>{a.text}</p>
            <small>
              {a.actor} · Registro {local(a.created)}
            </small>
            {!l.blocked &&
              !a.canceled &&
              a.at > new Date().toISOString() &&
              ["Demo", "Reunión"].includes(a.kind) && (
                <>
                  <button onClick={() => calendar(l, a)}>
                    Descargar .ics · 30 min
                  </button>{" "}
                  <button
                    disabled={busy || dirty}
                    onClick={() => send({ action: "cancel", event: a.id })}
                  >
                    Cancelar cita
                  </button>
                </>
              )}
          </article>
        ))}
    </dialog>
  );
}
