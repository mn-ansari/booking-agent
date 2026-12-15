"use client";
import { useEffect, useState } from "react";
import { api, id, Obj } from "./lib";
export function useHandoffs(enabled = true) {
  const [rows, R] = useState<Obj[] | null>(null);
  const [err, E] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const read = () =>
      api("/admin/handoffs")
        .then((x) => {
          if (live) { R(x); E(""); }
        })
        .catch((e) => {
          if (live) E(e.message);
        });
    read();
    const timer = setInterval(read, 6000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [enabled]);
  return { rows, setRows: R, readError: err };
}
export function StaffInbox({ branches }: { branches: Obj[] }) {
  const [branch, B] = useState(branches[0]?.id || ""),
    [active, A] = useState(false),
    [err, E] = useState("");
  const {rows, setRows: R, readError} = useHandoffs();
  useEffect(() => {
    if (!branch || !active) return;
    const set = (v: boolean) =>
      api("/admin/presence", "POST", { branch, available: v }).catch((e) =>
        E(e.message),
      );
    set(true);
    const t = setInterval(() => set(true), 30000);
    return () => {
      clearInterval(t);
      set(false);
    };
  }, [branch, active]);
  return (
    <section className="panel">
      <h2>Live reception</h2>
      <div className="grid2">
        <label>
          Staffed branch
          <select value={branch} onChange={(e) => B(e.target.value)}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="tick">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => A(e.target.checked)}
          />
          Available for live chat
        </label>
      </div>
      {rows?.length === 0 && <p>No active handoffs.</p>}
      {rows?.map((r) => (
        <details key={r.id}>
          <summary>
            {r.branch} · {r.closed ? "Closed" : "Open"} ·{" "}
            {r.items[0].text.slice(0, 64)}
          </summary>
          {r.items.map((m: Obj, i: number) => (
            <p key={i} dir="auto">
              <b>{m.by}</b> {m.text}
            </p>
          ))}
          {!r.closed && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const f = e.currentTarget;
                try {
                  await api("/admin/handoffs/" + r.id, "POST", {
                    text: new FormData(f).get("text"),
                    key: id(),
                  });
                  f.reset();
                  R(await api("/admin/handoffs"));
                } catch (e: any) {
                  E(e.message);
                }
              }}
            >
              <label>
                Reply
                <input required name="text" maxLength={2000} />
              </label>
              <div className="actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={async () => {
                    try {
                      await api("/admin/handoffs/" + r.id + "/close", "POST");
                      R(await api("/admin/handoffs"));
                    } catch (e: any) {
                      E(e.message);
                    }
                  }}
                >
                  Close handoff
                </button>
                <button className="primary">Send reply</button>
              </div>
            </form>
          )}
        </details>
      ))}
      {(err || readError) && (
        <p role="alert" className="error">
          {err || readError}
        </p>
      )}
    </section>
  );
}
export function HumanChat({ base, branch }: { base: string; branch: string }) {
  const [available, A] = useState(false),
    [session, S] = useState<Obj | null>(null),
    [rows, R] = useState<Obj[]>([]),
    [closed, C] = useState(false),
    [err, E] = useState("");
  useEffect(() => {
    let current = true;
    const read = () =>
      api(base + "/reception/" + branch)
        .then((x) => {
          if (current) A(x.available);
        })
        .catch(() => {
          if (current) A(false);
        });
    read();
    const t = setInterval(read, 15000);
    return () => {
      current = false;
      clearInterval(t);
    };
  }, [base, branch]);
  async function thread(method: string, body?: Obj) {
    if (!session) return;
    const response = await fetch("/api" + base + "/handoff/" + session.id, {
      method,
      headers: {
        "X-Reception-Access": session.access,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const d = await response.json();
    if (!response.ok) throw new Error(d.detail || "Conversation unavailable.");
    R(d.items);
    C(d.closed);
  }
  useEffect(() => {
    if (!session || closed) return;
    const read = () =>
      thread("GET").catch((e) => {
        E(e.message);
        C(true);
      });
    read();
    const t = setInterval(read, 4000);
    return () => clearInterval(t);
  }, [session, closed]);
  if (!available && !session) return null;
  return (
    <section className="panel">
      <h2>Message a receptionist</h2>
      {rows.map((r, i) => (
        <p key={i} dir="auto">
          <b>{r.by}</b> {r.text}
        </p>
      ))}
      {closed ? (
        <p>Reception has closed this chat.</p>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              f = new FormData(form);
            try {
              if (!session)
                S(
                  await api(base + "/handoff", "POST", {
                    branch,
                    text: f.get("text"),
                    consent: f.has("consent"),
                  }),
                );
              else await thread("POST", { text: f.get("text"), key: id() });
              form.reset();
            } catch (e: any) {
              E(e.message);
            }
          }}
        >
          <label>
            Your message
            <input name="text" required maxLength={1000} />
          </label>
          {!session && (
            <label className="tick">
              <input name="consent" type="checkbox" required />
              Share this message with salon reception.
            </label>
          )}
          <button className="primary">
            {session ? "Send message" : "Request live chat"}
          </button>
        </form>
      )}
      {err && <p className="error">{err}</p>}
    </section>
  );
}
