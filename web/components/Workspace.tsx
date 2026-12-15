"use client";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  LayoutDashboard,
  CalendarDays,
  Scissors,
  UsersRound,
  Store,
  BookOpen,
  AudioLines,
  Inbox,
  Upload,
  ChevronRight,
  ExternalLink,
  LogOut,
  Plus,
  Check,
  ChevronLeft,
  RefreshCw,
  ShieldCheck,
  Radio,
  Activity,
  X,
} from "lucide-react";
import { api, Obj, localTime, dayIn } from "./lib";
import Brand, { productName } from "./Brand";
import { StaffInbox } from "./Reception";
import Sources from "./Sources";
import Auth from "./Auth";
import { Collection, Profile, AgentSettings, Imports, Modal } from "./Editors";
import Booking from "./Booking";
import DashboardOverview from "./DashboardOverview";
import { Header, Sidebar } from "./DashboardChrome";
import "./dashboard.css";
const nav = [
  ["Overview", LayoutDashboard],
  ["Appointments", CalendarDays],
  ["Inbox", Inbox],
  ["Business profile", Store],
  ["Service menu", Scissors],
  ["Staff & hours", UsersRound],
  ["Knowledge", BookOpen],
  ["Agent & channels", AudioLines],
  ["Imports", Upload],
  ["Access & activity", ShieldCheck],
] as const;
const desc: Record<string, string> = {
  Overview: "Your appointments, reception activity and setup at a glance.",
  Appointments: "Manage the salon calendar, walk-ins and appointment changes.",
  Inbox: "Review customer callbacks and delivery issues.",
  "Business profile": "Manage your salon identity, branches and opening hours.",
  "Service menu": "Set your services, pricing and qualified stylists.",
  "Staff & hours": "Set working hours, breaks and calendar exceptions.",
  Knowledge: "Review the answers and offers your receptionist can share.",
  "Agent & channels":
    "Customize the receptionist and manage published channels.",
  Imports: "Review uploaded menus, schedules and business information.",
  "Access & activity": "Manage staff access and review workspace changes.",
};
function Calendar({
  data,
  onEdit,
}: {
  data: Obj;
  onEdit: (r: Obj) => void;
}) {
  const [branch, B] = useState(data.draft.branches[0]?.id || ""),
    zone =
      data.draft.branches.find((b: Obj) => b.id === branch)?.timezone ||
      "Asia/Karachi";
  const [day, D] = useState(dayIn(zone)),
    [filter, F] = useState("all");
  const noon = new Date(day + "T12:00:00Z"),
    offset = (noon.getUTCDay() + 6) % 7;
  const dateOffset = (n: number) =>
    new Date(noon.getTime() + 86400000 * n).toISOString().slice(0, 10);
  const records = data.bookings
    .filter(
      (r: Obj) =>
        r.branch === branch &&
        dayIn(zone, new Date(r.starts)) === day &&
        (filter === "all" || r.status === filter),
    )
    .sort((a: Obj, b: Obj) => a.starts.localeCompare(b.starts));
  return (
    <section className="panel">
      <div className="section-head">
        <h2>Appointment calendar</h2>
      </div>
      <div className="grid2">
        <label>
          Branch
          <select value={branch} onChange={(e) => B(e.target.value)}>
            {data.draft.branches.map((b: Obj) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Calendar date
          <input
            type="date"
            value={day}
            onChange={(e) => e.target.value && D(e.target.value)}
          />
        </label>
      </div>
      <div className="week">
        <button aria-label="Previous week" onClick={() => D(dateOffset(-7))}>
          <ChevronLeft size={16} />
        </button>
        {Array.from({ length: 7 }, (_, i) => {
          const s = dateOffset(i - offset);
          return (
            <button
              key={s}
              className={s === day ? "active" : ""}
              onClick={() => D(s)}
            >
              <small>
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i]}
              </small>
              <b>{Number(s.slice(-2))}</b>
            </button>
          );
        })}
        <button aria-label="Next week" onClick={() => D(dateOffset(7))}>
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="section-head">
        <h3>
          {noon.toLocaleDateString("en-GB", {
            day: "numeric",
            month: "long",
            timeZone: "UTC",
          })}
        </h3>
        <select
          aria-label="Status filter"
          className="short"
          value={filter}
          onChange={(e) => F(e.target.value)}
        >
          {["all", "confirmed", "cancelled"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </div>
      {records.length ? (
        records.map((r: Obj) => (
          <button key={r.id} className="record" onClick={() => onEdit(r)}>
            <strong>{localTime(r.starts, zone)}</strong>
            <div>
              <b>{r.name}</b>
              <small>
                {r.snapshot.service} · {r.snapshot.stylist}
              </small>
            </div>
            <span className="pill">{r.status}</span>
          </button>
        ))
      ) : (
        <div className="empty">
          <CalendarDays />
          <b>No appointments for this date</b>
          <span>Confirmed bookings will appear on the calendar.</span>
        </div>
      )}
    </section>
  );
}
function Team({ data, refresh, actionHost }: { data: Obj; refresh: () => Promise<void>; actionHost: HTMLElement | null }) {
  const [err, E] = useState(""),
    [add, A] = useState(false),
    [selected, S] = useState(""),
    [revoke, V] = useState(""),
    [logs, L] = useState<Obj[] | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api("/admin/team", "POST", {
        email: f.get("email"),
        password: f.get("password"),
        role: f.get("role"),
        branches: f.getAll("branch"),
      });
      await refresh();
      A(false);
    } catch (e: any) {
      E(e.message);
    }
  }
  return (
    <>
      <section className="panel">
        <div className="section-head">
          <h2>Workspace access</h2>
          {data.user.role === "owner" && actionHost && createPortal(
            <button className="primary" onClick={() => A(true)}>
              <Plus size={15} /> Add member
            </button>, actionHost
          )}
        </div>
        <div className="desk-table-wrap"><table className="desk-table"><thead><tr>
          {["Workspace member","Role","Branches","Access"].map(label => <th scope="col" key={label}>{label}</th>)}
        </tr></thead><tbody>{data.team.map((m: Obj) => (
          <tr key={m.id}><td>{m.email}</td><td>{m.role}</td><td>{m.branches.join(", ") || "All branches"}</td><td>
            <span className="pill">Active</span>
            {data.user.role === "owner" && m.role !== "owner" && (
              <button
                className="text-button danger"
                onClick={async () => {
                  if (revoke !== m.id) {
                    V(m.id);
                    return;
                  }
                  try {
                    await api("/admin/team/" + m.id, "DELETE");
                    await refresh();
                  } catch (e: any) {
                    E(e.message);
                  }
                }}
              >
                {revoke === m.id ? "Confirm removal" : "Revoke"}
              </button>
            )}
          </td></tr>
        ))}</tbody></table></div>
      </section>
      {add && (
        <Modal title="Add team member" close={() => A(false)}>
          <form onSubmit={submit}>
            <label>
              Email
              <input type="email" name="email" required />
            </label>
            <label>
              Initial password (local accounts)
              <input name="password" type="password" minLength={10} />
            </label>
            <label>
              Role
              <select name="role">
                <option>reception</option>
                <option>staff</option>
                <option>manager</option>
              </select>
            </label>
            <fieldset>
              <legend>Assigned branches</legend>
              {data.draft.branches.map((b: Obj) => (
                <label key={b.id} className="tick">
                  <input type="checkbox" name="branch" value={b.id} />
                  {b.name}
                </label>
              ))}
            </fieldset>
            <button className="primary">Add member</button>
            {err && <p className="error">{err}</p>}
          </form>
        </Modal>
      )}
      <div className="desk-columns">
      <section className="panel">
        <h2>Activity log</h2>
        {data.audit.map((a: Obj, i: number) => (
          <div className="listrow" key={i}>
            <div>
              <b>{a.action}</b>
              <small>{a.item}</small>
            </div>
            <small>{new Date(a.created_at).toLocaleString()}</small>
          </div>
        ))}
      </section>
      <section className="panel">
        <div className="section-head">
          <h2>Consented conversations</h2>
          <button
            className="secondary"
            onClick={async () => {
              try {
                L(await api("/admin/transcripts"));
              } catch (e: any) {
                E(e.message);
              }
            }}
          >
            View records
          </button>
        </div>
        {logs?.length === 0 && <p>No retained conversations.</p>}
        {logs?.map((x) => (
          <details key={x.id}>
            <summary>
              {x.route} · expires {new Date(x.expires).toLocaleDateString()}
            </summary>
            {x.messages.map((m: Obj, i: number) => (
              <p key={i} dir="auto">
                <b>{m.role}</b> {m.content}
              </p>
            ))}
            <button
              className="text-button danger"
              onClick={async () => {
                if (selected !== x.id) {
                  S(x.id);
                  return;
                }
                try {
                  await api("/admin/transcripts/" + x.id, "DELETE");
                  L(logs.filter((v) => v.id !== x.id));
                } catch (e: any) {
                  E(e.message);
                }
              }}
            >
              {selected === x.id ? "Confirm deletion" : "Delete transcript"}
            </button>
          </details>
        ))}
      </section></div>
      {err && (
        <p role="alert" className="error">
          {err}
        </p>
      )}
    </>
  );
}
export default function Workspace() {
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null);
  const [data, D] = useState<Obj | null>(null),
    [state, U] = useState("load"),
    [page, P] = useState("Overview"),
    [notice, N] = useState(""),
    [error, E] = useState(""),
    [side, H] = useState(false),
    [modal, M] = useState(""),
    [record, R] = useState<Obj | null>(null),
    [busy, W] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const d = await api("/admin");
      D(d);
      U("ready");
    } catch (e: any) {
      if (e.status === 401) {
        D(null);
        U("auth");
      } else {
        E(e.message);
        U("error");
      }
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (state !== "ready" || modal || (page !== "Overview" && page !== "Appointments")) return;
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [state, page, modal, refresh]);
  const go = (p: string) => {
    P(p);
    H(false);
    E("");
    N("");
    M("");
  };
  if (state === "load")
    return (
      <main className="loading">
        <Brand />
        <p>Opening workspace…</p>
      </main>
    );
  if (state === "auth") return <Auth done={refresh} />;
  if (!data)
    return (
      <main className="loading">
        <Brand />
        <h2>Workspace unavailable</h2>
        <p>{error}</p>
        <button className="secondary" onClick={refresh}>
          Reconnect
        </button>
      </main>
    );
  const cfg = data.draft,
    priv = ["manager", "owner"].includes(data.user.role),
    inbox = data.inbox.filter((x: Obj) => x.status === "open"),
    zone = cfg.branches[0]?.timezone || "Asia/Karachi",
    link = "/book/" + data.user.slug;
  const steps = [
    {
      label: "Add your branch and opening hours",
      ok: cfg.branches.some((b: Obj) => b.hours?.length),
      page: "Business profile",
    },
    {
      label: "Set up stylists and shifts",
      ok: cfg.staff.some((s: Obj) => s.shifts?.length),
      page: "Staff & hours",
    },
    {
      label: "Build your service menu",
      ok: cfg.services.length > 0,
      page: "Service menu",
    },
    {
      label: "Publish your booking page",
      ok: !!data.published_at,
      page: "Agent & channels",
    },
  ];
  const save = async (draft: Obj) => {
    await api("/admin/catalog", "PUT", { draft, revision: data.revision });
    await refresh();
    N("Changes saved.");
  };
  async function publish() {
    W(true);
    try {
      await api("/admin/publish/" + data!.revision, "POST", {});
      await refresh();
      N("Your booking page is published.");
      M("");
    } catch (e: any) {
      E(e.message);
    } finally {
      W(false);
    }
  }
  const newBooking = () => {
      R(null);
      M("booking");
    },
    edit = (r: Obj) => {
      R(r);
      M("details");
    };
  const items = nav.filter((_, i) => priv || i < 3);
  const openPublish = () => { M("publish"); E(""); };
  const searchItems = [
    ...items.map(([name]) => ({ label: name, detail: "Workspace page", select: () => go(name) })),
    ...data.bookings.map((r: Obj) => ({ label: r.name, detail: r.snapshot.service + " · " + r.reference, select: () => edit(r) })),
    ...(priv ? cfg.services.map((s: Obj) => ({ label: s.name, detail: "Service menu", select: () => go("Service menu") })) : []),
    ...(priv ? cfg.staff.map((s: Obj) => ({ label: s.name, detail: "Staff & hours", select: () => go("Staff & hours") })) : []),
  ];
  async function logout() {
    try { await api("/auth/logout", "POST"); D(null); U("auth"); }
    catch (e: any) { E(e.message); }
  }
  return (
    <div className="shell ds-shell">
      <Sidebar items={items} page={page} go={go} open={side} close={() => H(false)} badges={{Inbox:inbox.length + data.failures.length}}/>
      <div className="ds-main">
        <Header brand={productName} section={page} user={data.user.email.split("@")[0]} role={data.user.role}
          notifications={inbox.length + data.failures.length} openNav={() => H(true)} goInbox={() => go("Inbox")} searchItems={searchItems}>
          {data.published_at && <a href={link} target="_blank" rel="noreferrer"><ExternalLink size={15}/>Live booking page</a>}
          {priv && <a href={link + "?preview=true"} target="_blank" rel="noreferrer"><ExternalLink size={15}/>Preview page</a>}
          {priv && <button onClick={() => M("setup")}><Check size={15}/>Workspace setup</button>}
          {priv && <button onClick={openPublish}><Radio size={15}/>Publish page</button>}
          <button onClick={refresh}><RefreshCw size={15}/>Refresh workspace</button>
          <button onClick={logout}><LogOut size={15}/>Sign out</button>
        </Header>
        <main className="workspace ds-workspace">
          {page !== "Overview" && <div className="pagehead">
            <div><h1>{page}</h1><p>{desc[page]}</p></div>
            <div ref={setActionHost}>{page === "Appointments" && <button className="primary" onClick={newBooking}><Plus size={16}/>New appointment</button>}</div>
          </div>}
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button
                className="icon"
                onClick={() => N("")}
                aria-label="Dismiss"
              >
                <X size={15} />
              </button>
            </div>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {page === "Overview" && <DashboardOverview data={data} go={go} edit={edit} book={newBooking}/>}
          {page === "Appointments" && (
            <>
              <Calendar data={data} onEdit={edit} />
              {!priv && <BranchBlock data={data} refresh={refresh} />}
            </>
          )}
          {page === "Inbox" && (
            <div className="desk-columns inbox-columns">
              <div className="inbox-reception"><StaffInbox branches={cfg.branches} /></div>
              <div className="inbox-records">
              <section className="panel">
                <h2>Staff callbacks</h2>
                {!data.inbox.length && (
                  <div className="empty">
                    <Inbox />
                    <b>No callback requests</b>
                  </div>
                )}
                {data.inbox.map((r: Obj) => (
                  <div className="listrow" key={r.id}>
                    <div>
                      <b dir="auto">{r.summary}</b>
                      <small>
                        {r.contact} · {r.branch} · {r.status}
                      </small>
                    </div>
                    {r.status === "open" && (
                      <button
                        className="secondary"
                        onClick={async () => {
                          try {
                            await api(
                              "/admin/inbox/" + r.id + "/resolve",
                              "POST",
                            );
                            await refresh();
                          } catch (e: any) {
                            E(e.message);
                          }
                        }}
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                ))}
              </section>
              <section className="panel">
                <h2>Delivery issues</h2>
                {data.failures.length ? (
                  data.failures.map((r: Obj, i: number) => (
                    <div key={i} className="listrow">
                      <b>{r.reference}</b>
                      <span>
                        {r.kind} · {r.error}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="muted">No reported delivery failures.</p>
                )}
              </section>
              </div>
            </div>
          )}
          {page === "Business profile" && (
            <>
              <Profile cfg={cfg} save={save} />
              <Collection kind="branches" cfg={cfg} save={save} />
            </>
          )}
          {page === "Service menu" && (
            <Collection kind="services" cfg={cfg} save={save} actionHost={actionHost}/>
          )}
          {page === "Staff & hours" && (
            <>
              <Collection kind="staff" cfg={cfg} save={save} actionHost={actionHost}/>
              <Collection kind="exceptions" cfg={cfg} save={save} />
            </>
          )}
          {page === "Knowledge" && (
            <Collection kind="knowledge" cfg={cfg} save={save} actionHost={actionHost} publishedKnowledge={data.live?.knowledge}/>
          )}
          {page === "Agent & channels" && (
            <AgentSettings
              cfg={cfg}
              save={save}
              caps={data.capabilities}
              slug={data.user.slug}
            />
          )}
          {page === "Imports" && (
            <div className="desk-columns">
              <Imports cfg={cfg} save={save} revision={data.revision} />
              <Sources />
            </div>
          )}
          {page === "Access & activity" && (
            <Team data={data} refresh={refresh} actionHost={actionHost}/>
          )}
        </main>
      </div>
      {modal && (
        <Modal
          title={
            modal === "setup" ? "Workspace setup" : modal === "publish"
              ? "Publish booking page"
              : modal === "details"
                ? "Appointment details"
                : record
                  ? "Move appointment"
                  : "New appointment"
          }
          close={() => M("")}
        >
          {modal === "setup" && steps.map((step, index) => (
            <button key={step.label} className="setup" onClick={() => index === 3 ? openPublish() : go(step.page)}>
              <span className={"stepcheck " + (step.ok ? "done" : "")}>{step.ok && <Check size={14}/>}</span>
              {step.label}
            </button>
          ))}
          {modal === "publish" && (
            <>
              <p>
                Publish the saved business profile, service menu, policies and
                agent settings to your customer booking page.
              </p>
              <div className="summary">
                <b>{cfg.name}</b>
                <span>
                  {cfg.branches.length} branches · {cfg.services.length}{" "}
                  services · {cfg.staff.length} stylists
                </span>
                <a
                  target="_blank"
                  href={link + "?preview=true"}
                  rel="noreferrer"
                >
                  Preview booking page
                </a>
              </div>
              {error && <p className="error">{error}</p>}
              <button className="primary" disabled={busy} onClick={publish}>
                Publish changes
              </button>
            </>
          )}
          {modal === "booking" &&
            (!data.published_at ? (
              <p>
                Publish your salon’s booking page before creating live
                appointments.
              </p>
            ) : (
              <Booking
                cfg={data.live || cfg}
                base="/admin"
                old={record}
                onDone={refresh}
              />
            ))}
          {modal === "details" && record && (
            <>
              <h3>{record.name}</h3>
              <p>
                {record.reference} · {record.status}
              </p>
              <p>
                {record.snapshot.service} · {record.snapshot.branch} ·{" "}
                {record.snapshot.stylist}
              </p>
              <p>
                {record.snapshot.local} · {record.phone} · {record.email}
              </p>
              {record.status === "confirmed" && (
                <div className="actions">
                  <button className="secondary" onClick={() => M("booking")}>
                    Reschedule
                  </button>
                  <button
                    className="text-button danger"
                    onClick={() => M("cancel")}
                  >
                    Cancel appointment
                  </button>
                </div>
              )}
            </>
          )}
          {modal === "cancel" && record && (
            <>
              <p>
                Cancel appointment {record.reference} for {record.name}?
              </p>
              <button
                className="primary"
                disabled={busy}
                onClick={async () => {
                  W(true);
                  try {
                    await api(
                      "/admin/appointments/" + record.id + "/cancel",
                      "POST",
                    );
                    await refresh();
                    M("");
                    N("Appointment cancelled.");
                  } catch (e: any) {
                    E(e.message);
                    M("");
                  } finally {
                    W(false);
                  }
                }}
              >
                Confirm cancellation
              </button>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
function BranchBlock({
  data,
  refresh,
}: {
  data: Obj;
  refresh: () => Promise<void>;
}) {
  const [msg, M] = useState("");
  return (
    <section className="panel">
      <h2>Block time</h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          try {
            await api("/admin/block", "POST", {
              ...f,
              id: crypto.randomUUID(),
              kind: "closed",
            });
            await refresh();
            M("Calendar block applied.");
          } catch (e: any) {
            M(e.message);
          }
        }}
      >
        <div className="grid2">
          <label>
            Branch
            <select name="branch">
              {data.draft.branches.map((b: Obj) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Stylist
            <select name="staff">
              <option value="">All</option>
              {data.draft.staff.map((s: Obj) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <input type="date" name="date" required />
          </label>
          <label>
            Reason
            <input name="note" />
          </label>
          <label>
            Start
            <input type="time" name="start" required />
          </label>
          <label>
            End
            <input type="time" name="end" required />
          </label>
        </div>
        <button className="secondary">Block time</button>
        {msg && <p role="status">{msg}</p>}
      </form>
    </section>
  );
}
