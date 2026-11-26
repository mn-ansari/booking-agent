"use client";
import { useEffect, useState } from "react";
import { CalendarCheck, Check, Clock3 } from "lucide-react";
import { api, dayIn, id, localTime, money, Obj } from "./lib";
export function Summary({ s }: { s: Obj }) {
  return (
    <div className="summary">
      <strong>{s.service}</strong>
      <span>
        {s.branch} · {s.stylist}
      </span>
      <span>
        {new Date(s.local).toLocaleString("en-PK", {
          timeZone: s.timezone,
          dateStyle: "full",
          timeStyle: "short",
        })}{" "}
        · {s.timezone}
      </span>
      <span>
        {s.starting_price ? "From " : ""}
        {money(s.price, s.currency)} · {s.minutes} min
      </span>
      {s.terms && <span>{s.terms}</span>}
      <small>
        {s.cancellation_hours
          ? "Changes close " +
            s.cancellation_hours +
            " hours before the appointment."
          : "Changes are available until the appointment starts."}
      </small>
    </div>
  );
}
export default function Booking({
  cfg,
  base,
  token,
  old,
  preview = false,
  onDone,
}: {
  cfg: Obj;
  base: string;
  token?: string;
  old?: Obj | null;
  preview?: boolean;
  onDone?: () => void;
}) {
  const [branch, B] = useState(old?.branch || cfg.branches[0]?.id || ""),
    [service, S] = useState(old?.service || ""),
    [staff, P] = useState(""),
    [day, D] = useState(""),
    [options, O] = useState<Obj[]>([]),
    [slot, T] = useState<Obj | null>(null),
    [q, Q] = useState<Obj | null>(null),
    [result, R] = useState<Obj | null>(null),
    [error, E] = useState(""),
    [busy, W] = useState(false),
    [scan, L] = useState(false),
    [reload, refresh] = useState(0);
  const b = cfg.branches.find((a: Obj) => a.id === branch),
    sv = cfg.services.filter((s: Obj) => s.branches.includes(branch)),
    svc = sv.find((s: Obj) => s.id === service);
  const ap = base === "/admin" && old ? "appointment=" + old.id : "";
  useEffect(() => {
    if (!b) return;
    D(dayIn(b.timezone));
  }, [branch, b?.timezone]);
  useEffect(() => {
    O([]);
    T(null);
    Q(null);
    E("");
    if (!day || !service || !branch) return;
    let current = true;
    L(true);
    const query = new URLSearchParams({ branch, service, staff, day });
    if (ap) query.set("appointment", old!.id);
    if (preview) query.set("preview", "true");
    api(base + "/slots?" + query, "GET", undefined, token)
      .then((x) => {
        if (current) O(x);
      })
      .catch((e) => {
        if (current) E(e.message);
      })
      .finally(() => {
        if (current) L(false);
      });
    return () => {
      current = false;
    };
  }, [branch, service, staff, day, base, token, reload, preview, ap]);
  async function review(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!slot) return;
    W(true);
    E("");
    const f = new FormData(e.currentTarget);
    try {
      const data = {
        branch,
        service,
        starts: slot.starts,
        staff: slot.staff,
        name: f.get("name"),
        phone: f.get("phone"),
        email: f.get("email") || null,
        whatsapp_opt_in: f.has("whatsapp_opt_in"),
      };
      const params = new URLSearchParams(ap);
      if (preview) params.set("preview", "true");
      Q({
        ...(await api(base + "/quote?" + params, "POST", data, token)),
        key: id(),
      });
    } catch (e: any) {
      E(e.message);
    } finally {
      W(false);
    }
  }
  async function confirm() {
    if (!q) return;
    W(true);
    E("");
    try {
      if (preview) {
        R({ status: "preview", summary: q.summary });
        return;
      }
      R(
        await api(
          base + "/confirm?" + ap,
          "POST",
          { quote: q.quote, key: q.key, approved: true },
          token,
        ),
      );
      onDone?.();
    } catch (e: any) {
      E(e.message);
      if (e.status === 409) {
        Q(null);
        refresh((i) => i + 1);
      }
    } finally {
      W(false);
    }
  }
  if (result)
    return (
      <section className="panel">
        <CalendarCheck size={28} />
        <h2>
          {result.status === "preview"
            ? "Preview complete"
            : "Appointment confirmed"}
        </h2>
        {result.reference && (
          <p>
            Booking reference <strong>{result.reference}</strong>
          </p>
        )}
        <Summary s={result.summary} />
        {!preview && (
          <p className="muted">
            Keep your reference. Use the private link sent through your enabled
            contact channel to make changes, or contact reception.
          </p>
        )}
      </section>
    );
  return (
    <section className="panel">
      <h2>
        {q
          ? "Review your appointment"
          : old
            ? "Reschedule appointment"
            : "Book an appointment"}
      </h2>
      {q ? (
        <>
          <Summary s={q.summary} />
          <p>
            Booked for <b>{q.customer}</b>
          </p>
          <div className="actions">
            <button className="secondary" onClick={() => Q(null)}>
              Edit details
            </button>
            <button className="primary" onClick={confirm} disabled={busy}>
              <Check size={16} />
              {preview ? "Complete preview" : "Confirm appointment"}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={review}>
          <div className="grid2">
            <label>
              Branch
              <select
                value={branch}
                onChange={(e) => {
                  B(e.target.value);
                  S("");
                  P("");
                }}
              >
                {cfg.branches.map((v: Obj) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Service
              <select
                required
                aria-label="Service"
                value={service}
                onChange={(e) => {
                  S(e.target.value);
                  P("");
                }}
              >
                <option value="">Choose a service</option>
                {sv.map((v: Obj) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {money(v.price, b.currency)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Stylist
              <select value={staff} onChange={(e) => P(e.target.value)}>
                <option value="">Any qualified stylist</option>
                {cfg.staff
                  .filter(
                    (v: Obj) =>
                      svc?.staff.includes(v.id) && v.branches.includes(branch),
                  )
                  .map((v: Obj) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Date
              <input
                type="date"
                required
                min={b ? dayIn(b.timezone) : undefined}
                value={day}
                onChange={(e) => D(e.target.value)}
              />
            </label>
          </div>
          {service && (
            <div className="slotbox">
              <strong>
                <Clock3 size={16} /> Available times
              </strong>
              <small>{b.timezone}</small>
              {scan ? (
                <p>Checking availability…</p>
              ) : (
                <div className="slots">
                  {options.length ? (
                    options.map((o) => (
                      <button
                        type="button"
                        className={
                          slot?.starts === o.starts && slot?.staff === o.staff
                            ? "selected"
                            : ""
                        }
                        key={o.starts + o.staff}
                        onClick={() => T(o)}
                      >
                        {localTime(o.starts, b.timezone)} · {o.stylist}
                      </button>
                    ))
                  ) : (
                    <p>No slots available for this selection.</p>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="grid2">
            <label>
              Customer name
              <input
                name="name"
                defaultValue={old?.name}
                readOnly={!!token}
                required
                autoComplete="name"
              />
            </label>
            <label>
              Phone number
              <input
                name="phone"
                type="tel"
                defaultValue={old?.phone}
                readOnly={!!token}
                placeholder="+92"
                required
                autoComplete="tel"
              />
            </label>
          </div>
          <label>
            Email for your private booking link
            {cfg.email_enabled ? "" : " (optional)"}
            <input
              name="email"
              type="email"
              defaultValue={old?.email}
              readOnly={!!token}
              required={!!cfg.email_enabled}
              autoComplete="email"
            />
          </label>
          {cfg.agent.whatsapp && (
            <label className="tick">
              <input
                name="whatsapp_opt_in"
                type="checkbox"
                defaultChecked={!!old?.summary?.whatsapp_opt_in}
              />
              Send my booking updates and reminders through WhatsApp.
            </label>
          )}
          <button className="primary" disabled={!slot || busy}>
            Review appointment
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
