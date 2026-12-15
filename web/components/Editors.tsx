"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  Trash2,
  Pencil,
  X,
  Save,
} from "lucide-react";
import { Obj, api, id, weekdays, money } from "./lib";
export type Section =
  "branches" | "services" | "staff" | "exceptions" | "knowledge";
type Field = [string, string, string?, string[]?];
const specs: Record<Section, Record<string, Field[]>> = {
  branches: { "Branch details": [
    ["name", "Branch name"],
    ["id", "Branch ID"],
    ["address", "Address"],
    ["map_url", "Map link", "url"],
    ["phone", "Branch phone", "tel"],
  ], "Regional settings": [
    ["timezone", "IANA time zone"],
    ["currency", "Currency code"],
    ["country", "Country code"],
    ["payment", "Payment methods"],
  ], "Policies": [
    ["walk_ins", "Walk-in policy", "textarea"],
    ["terms", "Booking and cancellation terms", "textarea"],
  ] },
  services: { "Service details": [
    ["name", "Service name"],
    ["id", "Service ID"],
    ["urdu", "Urdu name"],
    ["aliases", "Roman Urdu search aliases"],
    ["description", "Description", "textarea"],
  ], "Price and timing": [
    ["price", "Price", "number"],
    ["duration", "Service duration (minutes)", "number"],
    ["prep", "Preparation (minutes)", "number"],
    ["cleanup", "Cleanup (minutes)", "number"],
    ["resource", "Required chair or room ID"],
    ["starting_price", "Starting price", "check"],
  ], "Availability": [
    ["branches", "Available branches", "multi"],
    ["staff", "Qualified stylists", "multi"],
  ] },
  staff: { "Stylist details": [
    ["name", "Display name"],
    ["id", "Stylist ID"],
    ["calendar_id", "Connected Google Calendar ID"],
    ["branches", "Assigned branches", "multi"],
  ] },
  exceptions: { "Schedule exception": [
    ["id", "Exception ID"],
    ["branch", "Branch", "branch"],
    ["staff", "Stylist (blank for whole branch)", "person"],
    ["date", "Date", "date"],
    ["start", "Start time", "time"],
    ["end", "End time", "time"],
    ["kind", "Availability", "select", ["closed", "open"]],
    ["note", "Reason"],
  ] },
  knowledge: { "Entry details": [
    ["id", "Entry ID"],
    ["title", "Question or title"],
    ["kind", "Type", "select", ["FAQ", "Offer", "Policy"]],
    ["branch", "Branch (optional)", "branchOptional"],
    ["answer", "Approved answer", "textarea"],
    ["expires", "Expiry date (optional)", "date"],
  ] },
};
const names = {
  branches: "branch",
  services: "service",
  staff: "stylist",
  exceptions: "exception",
  knowledge: "entry",
};
const heads = {
  branches: "Branches",
  services: "Services",
  staff: "Stylists",
  exceptions: "Calendar exceptions",
  knowledge: "Approved answers",
};
function fresh(kind: Section, cfg: Obj) {
  const branch = cfg.branches[0]?.id || "",
    key = id().slice(0, 8);
  const byKind = {
    branches: {
      name: "",
      address: "",
      map_url: "",
      timezone: "Asia/Karachi",
      country: "PK",
      currency: "PKR",
      hours: [],
    },
    services: {
      name: "",
      price: 0,
      duration: 30,
      prep: 0,
      cleanup: 0,
      branches: branch ? [branch] : [],
      staff: [],
      starting_price: false,
    },
    staff: {
      name: "",
      branches: branch ? [branch] : [],
      shifts: [],
      breaks: [],
    },
    exceptions: {
      branch,
      staff: "",
      date: "",
      start: "09:00",
      end: "18:00",
      kind: "closed",
    },
    knowledge: {
      title: "",
      answer: "",
      kind: "FAQ",
      branch: "",
      expires: null,
    },
  };
  return { id: key, ...byKind[kind] } as Obj;
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
}) {
  return (
    <div className="scrim">
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon" onClick={close} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
function Windows({
  name,
  rows,
  branches,
  update,
}: {
  name: string;
  rows: Obj[];
  branches?: Obj[];
  update: (rows: Obj[]) => void;
}) {
  const set = (i: number, k: string, v: any) =>
    update(rows.map((r, j) => (i === j ? { ...r, [k]: v } : r)));
  return (
    <fieldset>
      <legend>{name}</legend>
      {rows.map((r, i) => (
        <div className="window" key={i}>
          {branches && (
            <select
              aria-label="Window branch"
              value={r.branch}
              onChange={(e) => set(i, "branch", e.target.value)}
            >
              {branches.map((b) => (
                <option value={b.id} key={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Day"
            value={r.day}
            onChange={(e) => set(i, "day", Number(e.target.value))}
          >
            {weekdays.map((d, j) => (
              <option key={d} value={j}>
                {d}
              </option>
            ))}
          </select>
          <input
            aria-label="Start time"
            type="time"
            value={r.start}
            onChange={(e) => set(i, "start", e.target.value)}
            required
          />
          <input
            aria-label="End time"
            type="time"
            value={r.end}
            onChange={(e) => set(i, "end", e.target.value)}
            required
          />
          <button
            type="button"
            className="icon"
            aria-label="Remove window"
            onClick={() => update(rows.filter((_, j) => i !== j))}
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="text-button"
        onClick={() =>
          update([
            ...rows,
            {
              day: rows.length ? (rows[rows.length - 1].day + 1) % 7 : 0,
              start: "09:00",
              end: "18:00",
              ...(branches ? { branch: branches[0]?.id || "" } : {}),
            },
          ])
        }
      >
        <Plus size={15} /> Add working window
      </button>
    </fieldset>
  );
}
type Props = { cfg: Obj; save: (v: Obj) => Promise<void> };
export function Collection({ kind, cfg, save, actionHost, publishedKnowledge = [] }: { kind: Section; publishedKnowledge?: Obj[]; actionHost?: HTMLElement | null } & Props) {
  const [item, I] = useState<Obj | null>(null),
    [original, A] = useState(""),
    [error, E] = useState(""),
    [busy, W] = useState(false),
    [remove, R] = useState(false);
  const rows: Obj[] = cfg[kind] || [];
  function edit(o?: Obj) {
    A(o?.id || "");
    I(o ? structuredClone(o) : fresh(kind, cfg));
    E("");
    R(false);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!item) return;
    W(true);
    E("");
    try {
      await save({
        ...cfg,
        [kind]: remove
          ? rows.filter((v) => v.id !== original)
          : original
            ? rows.map((v) => (v.id === original ? item : v))
            : [...rows, item],
      });
      I(null);
    } catch (e: any) {
      E(e.message);
    } finally {
      W(false);
    }
  }
  const set = (k: string, v: any) => I({ ...item, [k]: v });
  const add = <button className="primary" onClick={() => edit()}><Plus size={15}/> Add {names[kind]}</button>;
  const columns = kind === "services" ? ["Service", "Duration", "Price", "Branch"]
    : kind === "staff" ? ["Stylist", "Branch", "Weekly schedule"]
    : kind === "knowledge" ? ["Question or title", "Type", "Scope", "Status"] : [];
  function cells(row: Obj) {
    const assigned = cfg.branches.filter((b: Obj) => row.branches?.includes(b.id));
    const branchNames = assigned.map((b: Obj) => b.name).join(", ") || "—";
    if (kind === "services") return [row.name, row.duration + " min",
      (row.starting_price ? "From " : "") + money(row.price, assigned[0]?.currency || "PKR"), branchNames];
    if (kind === "staff") return [row.name, branchNames, new Set((row.shifts || []).map((s: Obj) => s.day)).size + " working days"];
    const published = publishedKnowledge.find(entry => entry.id === row.id);
    const current = published && specs.knowledge["Entry details"].every(([key]) => published[key] === row[key]);
    return [row.title, row.kind, cfg.branches.find((b: Obj) => b.id === row.branch)?.name || "All branches",
      <span className="pill">{row.expires && row.expires < new Date().toISOString().slice(0,10) ? "Expired" : current ? "Published" : "Draft"}</span>];
  }
  return (
    <section className="panel collection-panel">
      <div className="section-head">
        <div><h2>{heads[kind]}</h2>
          {kind === "services" && <small>{rows.length} {rows.length === 1 ? "service" : "services"} in your menu.</small>}
        </div>
        {actionHost ? createPortal(add, actionHost) : add}
      </div>
      {!rows.length ? (
        <div className="empty compact">
          No {heads[kind].toLowerCase()} added yet.
        </div>
      ) : columns.length ? (
        <div className="desk-table-wrap"><table className="desk-table">
          <thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}<th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.id}>
            {cells(row).map((cell,i) => <td key={columns[i]} data-label={columns[i]}>{cell}</td>)}
            <td><button className="secondary" aria-label={"Edit " + (row.name || row.title)} onClick={() => edit(row)}>Edit</button></td>
          </tr>)}</tbody>
        </table></div>
      ) : (
        rows.map((r) => (
          <div className="listrow" key={r.id}>
            <div>
              <b>{r.name || r.title || r.note || r.date}</b>
              <small>
                {kind === "exceptions"
                  ? [r.branch, r.kind, r.date, r.start + "–" + r.end].join(" · ")
                  : r.address || r.id}
              </small>
            </div>
            <button
              className="icon"
              aria-label={"Edit " + (r.name || r.title || r.id)}
              onClick={() => edit(r)}
            >
              <Pencil size={16} />
            </button>
          </div>
        ))
      )}
      {item && (
        <Modal
          title={(original ? "Edit " : "Add ") + names[kind]}
          close={() => I(null)}
        >
          <form onSubmit={submit}>
            {Object.entries(specs[kind]).map(([group, fields]) => <fieldset className="editor-group" key={group}>
              <legend>{group}</legend>
              <div className="grid2">{fields.map(([key, label, type, choices]) => {
                const val = item[key] ?? "",
                  data = type === "person" ? cfg.staff : cfg.branches;
                if (type === "multi")
                  return (
                    <fieldset key={key} className="wide">
                      <legend>{label}</legend>
                      <div className="choices">
                        {cfg[key].map((v: Obj) => (
                          <label className="tick" key={v.id}>
                            <input
                              type="checkbox"
                              checked={(item[key] || []).includes(v.id)}
                              onChange={(e) =>
                                set(
                                  key,
                                  e.target.checked
                                    ? [...(item[key] || []), v.id]
                                    : item[key].filter(
                                        (x: string) => x !== v.id,
                                      ),
                                )
                              }
                            />
                            {v.name}
                          </label>
                        ))}
                        {!cfg[key].length && <small>Add {key} first.</small>}
                      </div>
                    </fieldset>
                  );
                if (type === "check")
                  return (
                    <label className="tick" key={key}>
                      <input
                        type="checkbox"
                        checked={!!val}
                        onChange={(e) => set(key, e.target.checked)}
                      />
                      {label}
                    </label>
                  );
                return (
                  <label
                    key={key}
                    className={type === "textarea" ? "wide" : ""}
                  >
                    {label}
                    {type === "textarea" ? (
                      <textarea
                        value={val}
                        onChange={(e) => set(key, e.target.value)}
                      />
                    ) : type === "select" ? (
                      <select
                        value={val}
                        onChange={(e) => set(key, e.target.value)}
                      >
                        {choices!.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    ) : ["person", "branchOptional", "branch"].includes(
                        type || "",
                      ) ? (
                      <select
                        value={val}
                        onChange={(e) => set(key, e.target.value)}
                      >
                        {type !== "branch" && <option value="">All</option>}
                        {data.map((v: Obj) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={type || "text"}
                        value={val}
                        readOnly={key === "id" && !!original}
                        required={[
                          "id",
                          "name",
                          "title",
                          "duration",
                          "price",
                          "date",
                        ].includes(key)}
                        min={type === "number" ? 0 : undefined}
                        step={key === "price" ? "0.001" : undefined}
                        onChange={(e) =>
                          set(
                            key,
                            type === "number"
                              ? Number(e.target.value)
                              : key === "expires" && !e.target.value
                                ? null
                                : e.target.value,
                          )
                        }
                      />
                    )}
                  </label>
                );
              })}</div>
            </fieldset>)}
            {kind === "branches" && (
              <Windows
                name="Weekly opening hours"
                rows={item.hours || []}
                update={(v) => set("hours", v)}
              />
            )}
            {kind === "staff" &&
              (["shifts", "breaks"] as const).map((k) => (
                <Windows
                  key={k}
                  name={k === "shifts" ? "Weekly shifts" : "Weekly breaks"}
                  rows={item[k] || []}
                  branches={cfg.branches.filter((b: Obj) =>
                    item.branches.includes(b.id),
                  )}
                  update={(v) => set(k, v)}
                />
              ))}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {remove && (
              <p className="notice">
                Remove this {names[kind]} from the draft?
              </p>
            )}
            <div className="actions">
              <button type="button" className="secondary" onClick={() => I(null)}>Cancel</button>
              {original && (
                <button
                  type="button"
                  className="text-button danger"
                  onClick={() => R(!remove)}
                >
                  {remove ? "Keep record" : "Remove"}
                </button>
              )}
              <button className="primary" disabled={busy}>
                {remove ? "Confirm removal" : "Save " + names[kind]}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
export function Profile({ cfg, save }: Props) {
  const [data, D] = useState({
      name: cfg.name,
      logo: cfg.logo,
      reception: cfg.reception,
    }),
    [msg, M] = useState("");
  return (
    <section className="panel profile-panel">
      <h2>Salon details</h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await save({ ...cfg, ...data });
            M("Profile saved.");
          } catch (e: any) {
            M(e.message);
          }
        }}
      >
        {Object.entries({
          name: "Business name",
          reception: "Reception contact",
          logo: "Logo URL",
        }).map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              type={key === "logo" ? "url" : "text"}
              required={key === "name"}
              value={data[key as keyof typeof data]}
              onChange={(e) => D({ ...data, [key]: e.target.value })}
            />
          </label>
        ))}
        <button className="primary">
          <Save size={15} /> Save profile
        </button>
        {msg && <p role="status">{msg}</p>}
      </form>
    </section>
  );
}
export function AgentSettings({
  cfg,
  save,
  caps,
  slug,
}: { caps: Obj; slug: string } & Props) {
  const [a, A] = useState<Obj>({ ...cfg.agent }),
    [msg, M] = useState("");
  return (
    <div className="agent-layout">
      <form className="agent-form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await save({ ...cfg, agent: a });
            M(
              "Settings saved. Publish to apply new content and enable connected channels.",
            );
          } catch (e: any) {
            M(e.message);
          }
        }}
      >
        <section className="panel agent-main"><h2>Receptionist settings</h2>
        <h3>Greeting and language</h3>
        <label>
          Greeting
          <textarea
            value={a.greeting}
            onChange={(e) => A({ ...a, greeting: e.target.value })}
            placeholder="Welcome to our salon. How can I help you today?"
          />
        </label>
        <div className="grid2">
          {Object.entries({
            language: ["Default language", "English", "اردو", "Roman Urdu"],
            chat_provider: ["Text provider", "openai", "groq", "gemini"],
            voice: ["Browser voice", "marin", "cedar", "alloy", "coral"],
          }).map(([k, [label, ...options]]) => (
            <label key={k}>
              {label}
              <select
                value={a[k]}
                onChange={(e) => A({ ...a, [k]: e.target.value })}
              >
                {options.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <p className="muted">
          Text provider{" "}
          {caps.chat[a.chat_provider] ? "configured" : "needs a server API key"}
          .
        </p>
        {caps.voice_preview && <a className="text-button" target="_blank" rel="noreferrer" href={"/book/"+encodeURIComponent(slug)+"?preview=true&voice"}>Test Gemini voice call</a>}
        <h3>Booking and retention</h3>
        <div className="grid2">
          {Object.entries({
            lead_minutes: "Minimum booking notice (minutes)",
            horizon_days: "Booking window (days)",
            cancellation_hours: "Cancellation notice (hours)",
            transcripts_days: "Consented chat retention (days)",
          }).map(([k, label]) => (
            <label key={k}>
              {label}
              <input
                type="number"
                required
                min={k === "horizon_days" ? 1 : 0}
                value={a[k]}
                onChange={(e) => A({ ...a, [k]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        <button className="primary">Save settings</button>
        {msg && <p role="status">{msg}</p>}
        </section>
        <section className="panel agent-channels"><h2>Channels</h2>
        {Object.entries({
          chat: "Web chat",
          browser_voice: "Browser voice",
          callbacks: "Staff callbacks",
          whatsapp: "WhatsApp Business",
          phone: "Inbound phone",
        }).map(([k, label]) => {
          const available =
            k === "browser_voice"
              ? caps.voice
              : k === "whatsapp" || k === "phone"
                ? caps[k]
                : true;
          return (
            <label key={k} className="toggle">
              <span>
                {label}
                <small>
                  {available ? "Available" : "Awaiting verified provider setup"}
                </small>
              </span>
              <input
                type="checkbox"
                disabled={!available && !a[k]}
                checked={a[k]}
                onChange={(e) => A({ ...a, [k]: e.target.checked })}
              />
            </label>
          );
        })}
        </section>
      </form>
      <section className="panel agent-share"><h2>Share receptionist</h2>
      <label>
        Booking link
        <input readOnly value={location.origin + "/book/" + slug} />
      </label>
      <label>
        Website widget
        <textarea
          readOnly
          value={
            '<script defer src="' +
            location.origin +
            '/widget.js" data-salon="' +
            slug +
            '"></script>'
          }
        />
      </label>
      </section>
    </div>
  );
}
export function Imports({ cfg, save, revision }: { revision: number } & Props) {
  const [kind, K] = useState("services"),
    [data, D] = useState<Obj | null>(null),
    [msg, M] = useState(""),
    [file, F] = useState<File | null>(null),
    [busy, W] = useState(false),
    [pages, P] = useState<Obj[]>([]);
  async function load(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    W(true);
    M("");
    D(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await api("/admin/import/" + kind, "POST", fd);
      D(r);
      P(
        (r.pages || []).map((answer: string, i: number) => ({
          id: id(),
          title: "",
          answer,
          kind: "FAQ",
          branch: "",
          expires: null,
          include: true,
        })),
      );
      if (r.pages?.length === 0) M("No selectable text found in the PDF.");
    } catch (e: any) {
      M(e.message);
    } finally {
      W(false);
    }
  }
  async function apply() {
    W(true);
    try {
      if (kind === "pdf") {
        await save({
          ...cfg,
          knowledge: [
            ...cfg.knowledge,
            ...pages.filter((x) => x.include).map(({ include, ...r }) => r),
          ],
        });
      } else {
        if (data?.revision !== revision)
          throw new Error("Re-upload to preview against the current draft.");
        await save(data!.draft);
      }
      M("Import saved to your draft.");
      D(null);
    } catch (e: any) {
      M(e.message);
    } finally {
      W(false);
    }
  }
  return (
    <section className="panel">
      <h2>Import business data</h2>
      <form onSubmit={load}>
        <label>
          Import type
          <select
            value={kind}
            onChange={(e) => {
              K(e.target.value);
              D(null);
              F(null);
              M("");
            }}
          >
            {["services", "staff", "schedules", "exceptions", "pdf"].map(
              (v) => (
                <option key={v} value={v}>
                  {v === "pdf" ? "PDF menu or policies" : v}
                </option>
              ),
            )}
          </select>
        </label>
        {kind !== "pdf" && (
          <a
            className="text-button"
            href={"/api/admin/import/" + kind + "/template"}
            download
          >
            Download CSV template
          </a>
        )}
        <label>
          {kind === "pdf" ? "PDF document" : "CSV or Excel workbook"}
          <input
            key={kind}
            type="file"
            accept={kind === "pdf" ? ".pdf" : ".xlsx,.csv"}
            required
            onChange={(e) => F(e.target.files?.[0] || null)}
          />
        </label>
        <button className="secondary" disabled={busy}>
          Preview import
        </button>
      </form>
      {data && (
        <>
          <hr />
          <h3>Review changes</h3>
          {kind === "pdf"
            ? pages.map((p, i) => (
                <fieldset key={p.id}>
                  <legend>Extracted page {i + 1}</legend>
                  <label className="tick">
                    <input
                      type="checkbox"
                      checked={p.include}
                      onChange={(e) =>
                        P(
                          pages.map((r, j) =>
                            j === i ? { ...r, include: e.target.checked } : r,
                          ),
                        )
                      }
                    />{" "}
                    Include in draft
                  </label>
                  <label>
                    Entry title
                    <input
                      value={p.title}
                      onChange={(e) =>
                        P(
                          pages.map((r, j) =>
                            j === i ? { ...r, title: e.target.value } : r,
                          ),
                        )
                      }
                    />
                  </label>
                  <label>
                    Reviewed text
                    <textarea
                      value={p.answer}
                      onChange={(e) =>
                        P(
                          pages.map((r, j) =>
                            j === i ? { ...r, answer: e.target.value } : r,
                          ),
                        )
                      }
                    />
                  </label>
                </fieldset>
              ))
            : data.rows.map((r: Obj) => (
                <div className="listrow" key={r.row}>
                  Row {r.row} · {r.id} <span>{r.error || r.action}</span>
                </div>
              ))}
          <button
            className="primary"
            disabled={
              busy ||
              (kind !== "pdf" &&
                (!data.rows.length || data.rows.some((r: Obj) => r.error)))
            }
            onClick={apply}
          >
            Apply reviewed changes
          </button>
        </>
      )}
      {msg && (
        <p role="status" className="notice">
          {msg}
        </p>
      )}
    </section>
  );
}
