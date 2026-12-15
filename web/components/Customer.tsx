"use client";
import { useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  MessageCircle,
  Mic,
  PhoneCall,
  Send,
  Store,
  Layers3,
  Scissors,
  MapPin,
  Clock3,
} from "lucide-react";
import Booking, { Summary } from "./Booking";
import { HumanChat } from "./Reception";
import Access from "./Access";
import GeminiCall from "./GeminiCall";
import ReceptionistCallCard, { type CallPhase } from "./ReceptionistCallCard";
import { ThemeSwitch } from "./WorkspaceTheme";
import { api, id, money, Obj, weekdays } from "./lib";
function Talk({
  slug,
  cfg,
  fallback,
}: {
  slug: string;
  cfg: Obj;
  fallback: (m: string) => void;
}) {
  const peer = useRef<RTCPeerConnection | null>(null),
    media = useRef<MediaStream | null>(null),
    sound = useRef<HTMLAudioElement | null>(null),
    attempt = useRef(0),
    [status, S] = useState<CallPhase>("idle");
  function close() {
    attempt.current++;
    const p = peer.current;
    peer.current = null;
    if (p) {
      p.onconnectionstatechange = null;
      p.close();
    }
    media.current?.getTracks().forEach((t) => t.stop());
    media.current = null;
    if (sound.current) sound.current.srcObject = null;
    S("idle");
  }
  useEffect(
    () => () => {
      attempt.current++;
      if (peer.current) {
        peer.current.onconnectionstatechange = null;
        peer.current.close();
      }
      media.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );
  async function start() {
    const current = ++attempt.current;
    S("connecting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (current !== attempt.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      media.current = stream;
      const pc = new RTCPeerConnection();
      peer.current = pc;
      pc.ontrack = (e) => {
        if (sound.current) {
          sound.current.srcObject = e.streams[0];
          void sound.current
            .play()
            .catch(() => { if (current === attempt.current) fallback("Allow audio playback or switch to chat."); });
        }
      };
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      pc.createDataChannel("oai-events");
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") S("connected");
        if (["closed", "disconnected", "failed"].includes(pc.connectionState)) {
          close();
          fallback(
            "Voice disconnected. Continue in chat or contact reception.",
          );
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (current !== attempt.current) return;
      const r = await api("/book/" + slug + "/voice", "POST", {
        sdp: offer.sdp,
      });
      if (current === attempt.current) await pc.setRemoteDescription({ type: "answer", sdp: r.sdp });
    } catch {
      if (current !== attempt.current) return;
      close();
      fallback(
        "Voice could not connect. Continue in chat or contact reception.",
      );
    }
  }
  return (
    <section className="panel voice-panel">
      <ReceptionistCallCard phase={status} name={cfg.name} onStart={start} onEnd={close}/>
      <audio autoPlay ref={sound} />
    </section>
  );
}
function Chat({
  cfg,
  base,
  preview,
}: {
  cfg: Obj;
  base: string;
  preview: boolean;
}) {
  const [rows, A] = useState<Obj[]>([
    {
      role: "assistant",
      text:
        (cfg.agent.language === "اردو"
          ? "میں " + cfg.name + " کا اے آئی ریسپشنسٹ ہوں۔"
          : cfg.agent.language === "Roman Urdu"
            ? "Main " + cfg.name + " ka AI receptionist hoon."
            : "I’m the AI receptionist for " + cfg.name + ".") +
        " " +
        (cfg.agent.greeting || ""),
    },
  ]);
  const [session, U] = useState(""),
    [msg, M] = useState(""),
    [busy, W] = useState(false),
    [err, E] = useState(""),
    [review, R] = useState<Obj | null>(null),
    [consent, C] = useState(false);
  const retry = useRef<{ text: string; action: string; key: string } | null>(
    null,
  );
  const storageKey = `salon-chat:${base}:${preview ? "preview" : "public"}`;
  const [restoring, setRestoring] = useState(true);
  const chatLog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chatLog.current) chatLog.current.scrollTop = chatLog.current.scrollHeight;
  }, [rows]);
  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        const saved = sessionStorage.getItem(storageKey);
        if (!saved) return;
        const data = await api(base + "/chat/resume", "POST", { session: saved, preview });
        if (!active) return;
        U(saved);
        R(data.review);
        A(prev => [prev[0], ...data.messages.map((m: Obj) => ({ role: m.role, text: m.content }))]);
      } catch (e: any) {
        if (!active) return;
        if (e.status === 410) sessionStorage.removeItem(storageKey);
        else if (!(e instanceof DOMException)) E(e.message);
      } finally {
        if (active) setRestoring(false);
      }
    }
    void restore();
    return () => { active = false; };
  }, [base, preview, storageKey]);
  async function send(text: string, action = "message") {
    if (!text.trim() || busy || restoring) return;
    W(true);
    E("");
    const key =
      retry.current?.text === text && retry.current.action === action
        ? retry.current.key
        : id();
    retry.current = { text, action, key };
    try {
      const out = await api(base + "/chat", "POST", {
        session: session || null,
        text,
        consent,
        action,
        preview,
        request_id: key,
        approval_id: review?.approval_id || null,
      });
      U(out.session);
      try { sessionStorage.setItem(storageKey, out.session); } catch { /* Storage may be disabled. */ }
      R(out.review || null);
      A((prev) => [
        ...prev,
        { role: "user", text },
        {
          role: "assistant",
          text:
            out.reply ||
            (out.outcome?.reference
              ? "Appointment " +
                out.outcome.status +
                " · " +
                out.outcome.reference
              : out.outcome?.status === "preview"
                ? "Preview complete."
                : "Reception has received your callback request."),
        },
      ]);
      M("");
      retry.current = null;
    } catch (e: any) {
      E(e.message);
      if (e.status === 410) {
        try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be disabled. */ }
        U("");
        R(null);
      }
    } finally {
      W(false);
    }
  }
  return (
    <section className="panel">
      <h2>{preview ? "Test chat with reception" : "Chat with reception"}</h2>
      {preview && <p className="muted">
        Preview confirmations are simulated.{" "}
        {cfg.published
          ? <a href={base}>Open live booking page</a>
          : "Publish the salon page to accept live bookings."}
      </p>}
      <div ref={chatLog} className="chatlog" aria-live="polite">
        {rows.map((r, i) => (
          <p key={i} className={"bubble " + r.role} dir="auto">
            {r.text}
          </p>
        ))}
      </div>
      {review && (
        <div className="notice">
          {review.summary ? (
            <>
              <Summary s={review.summary} />
              <p>{review.customer}</p>
            </>
          ) : (
            <p>
              Allow reception to call {review.request.contact} about{" "}
              {review.request.summary}?
            </p>
          )}
          <button
            className="primary"
            disabled={busy}
            onClick={() => send("Confirm", "confirm")}
          >
            {preview ? "Confirm in preview" : "Confirm " + review.type}
          </button>
        </div>
      )}
      {!!cfg.agent.transcripts_days && !session && (
        <label className="tick">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => C(e.target.checked)}
          />
          Allow staff to review this chat for {cfg.agent.transcripts_days} days.
        </label>
      )}
      <form
        className="chatinput"
        onSubmit={(e) => {
          e.preventDefault();
          send(msg);
        }}
      >
        <input
          aria-label="Message"
          dir="auto"
          placeholder="Write in English, Urdu or Roman Urdu"
          value={msg}
          maxLength={2000}
          onChange={(e) => M(e.target.value)}
        />
        <button
          className="primary"
          aria-label="Send message"
          disabled={busy || restoring || !msg.trim()}
        >
          <Send size={17} />
        </button>
      </form>
      {err && (
        <p role="alert" className="error">
          {err}
        </p>
      )}
    </section>
  );
}
export default function Customer({ slug }: { slug: string }) {
  const [cfg, F] = useState<Obj | null>(null),
    [err, E] = useState(""),
    [tab, T] = useState("Book"),
    [preview, P] = useState(false),
    [token, K] = useState(""),
    [old, A] = useState<Obj | null>(null),
    [moving, V] = useState(false),
    [cancel, Y] = useState(false),
    [branch, B] = useState(""),
    [note, N] = useState(""),
    [busy, W] = useState(false);
  const base = "/book/" + encodeURIComponent(slug);
  useEffect(() => {
    const p = new URLSearchParams(location.search).has("preview");
    P(p);
    const t = new URLSearchParams(location.hash.slice(1)).get("manage") || "";
    K(t);
    if (t) history.replaceState(null, "", location.pathname + location.search);
    api(base + (p ? "?preview=true" : ""))
      .then((c) => {
        F(c);
        B(c.branches[0]?.id || "");
        const query = new URLSearchParams(location.search);
        if (!t && query.has("voice") && c.agent.browser_voice) T("Talk to us");
        else if (!t && !query.has("book") && c.agent.chat) T("Chat");
      })
      .catch((e) => E(e.message));
    if (t)
      api(base + "/manage", "GET", undefined, t)
        .then(A)
        .catch((e) => E(e.message));
  }, [base]);
  if (!cfg)
    return (
      <main className="reception-page loading">
        <Store />
        <h2>{err || "Opening booking page…"}</h2>
      </main>
    );
  const b = cfg.branches.find((b: Obj) => b.id === branch);
  async function callback(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    W(true);
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (!preview)
        await api(base + "/callback", "POST", {
          ...f,
          branch,
          consent: f.consent === "on",
        });
      N(
        preview
          ? "Callback preview complete."
          : "Reception has received your callback request.",
      );
      T("Book");
    } catch (e: any) {
      E(e.message);
    } finally {
      W(false);
    }
  }
  return (
    <main className="reception-page">
      <div className="customer">
        {preview && (
          <div className="preview">
            Owner preview · bookings and callbacks are simulated here only
          </div>
        )}
        <header className="customer-top">
          <h1 className="brand">
            {cfg.logo ? (
              <img src={cfg.logo} alt="" className="logo" />
            ) : (
              <span className="mark">
                <Layers3 size={21} />
              </span>
            )}
            {cfg.name}
          </h1>
          <div className="reception-tools"><span>Booking &amp; reception</span><ThemeSwitch/></div>
        </header>
        <div className="customer-layout">
          <aside aria-label="Studio information">
            {b && (
              <>
                <section className="studio-identity">
                  <div className="studio-title">
                    <Store size={21} />
                    <h2>{b.name}</h2>
                  </div>
                  {b.address && (
                    <p>
                      <MapPin size={16} />
                      {b.address}
                    </p>
                  )}
                  {b.map_url && (
                    <a href={b.map_url} rel="noreferrer" target="_blank">
                      View map
                    </a>
                  )}
                  {cfg.branches.length > 1 && (
                    <label>
                      Explore a branch
                      <select
                        value={branch}
                        onChange={(e) => B(e.target.value)}
                      >
                        {cfg.branches.map((x: Obj) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </section>
                <section className="studio-card">
                  <h2>
                    <Clock3 size={17} />
                    Opening hours
                  </h2>
                  <dl className="studio-hours">
                    {b.hours.map((w: Obj, i: number) => (
                      <div key={i}>
                        <dt>{weekdays[w.day]}</dt>
                        <dd>
                          {w.start}–{w.end}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section className="studio-card">
                  <h2>
                    <Scissors size={17} />
                    Service menu
                  </h2>
                  {cfg.services
                    .filter((s: Obj) => s.branches.includes(branch))
                    .map((s: Obj) => (
                      <div className="menurow" key={s.id}>
                        <div>
                          <b>{s.name}</b>
                          {s.urdu && <small dir="rtl">{s.urdu}</small>}
                          <small>
                            {s.description} {s.duration} min
                          </small>
                        </div>
                        <strong>
                          {s.starting_price ? "From " : ""}
                          {money(s.price, b.currency)}
                        </strong>
                      </div>
                    ))}
                </section>
                {[b.payment, b.walk_ins, b.terms, b.phone, cfg.reception].some(
                  Boolean,
                ) && (
                  <section className="studio-card studio-notes">
                    <h2>
                      <PhoneCall size={17} />
                      Reception details
                    </h2>
                    {[b.payment, b.walk_ins, b.terms, b.phone, cfg.reception]
                      .filter(Boolean)
                      .map((v, i) => (
                        <p key={i}>{v}</p>
                      ))}
                  </section>
                )}
              </>
            )}
          </aside>
          <div>
            {old && (
              <section className="panel">
                <h2>Manage your appointment</h2>
                <b>
                  {old.reference} · {old.status}
                </b>
                <Summary s={old.summary} />
                {old.status === "confirmed" && (
                  <div className="actions">
                    <button
                      className="secondary"
                      onClick={() => {
                        V(true);
                        T("Book");
                      }}
                    >
                      Reschedule
                    </button>
                    <button
                      className="text-button danger"
                      onClick={async () => {
                        if (!cancel) {
                          Y(true);
                          return;
                        }
                        try {
                          const r = await api(
                            base + "/cancel",
                            "POST",
                            {},
                            token,
                          );
                          A({ ...old, ...r });
                          V(false);
                        } catch (e: any) {
                          E(e.message);
                        }
                      }}
                    >
                      {cancel ? "Confirm cancellation" : "Cancel appointment"}
                    </button>
                  </div>
                )}
              </section>
            )}
            <div className="tabs" role="group" aria-label="Reception options">
              {[
                ["Chat", MessageCircle, cfg.agent.chat],
                ["Talk to us", Mic, cfg.agent.browser_voice],
                ["Book", CalendarDays, true],
                ["Reception", PhoneCall, cfg.agent.callbacks],
              ].map(
                ([name, Icon, enabled]: any) =>
                  enabled && (
                    <button
                      key={name}
                      aria-pressed={tab === name}
                      className={tab === name ? "active" : ""}
                      onClick={() => {
                        T(name);
                        N("");
                        E("");
                      }}
                    >
                      <Icon size={16} />
                      {name === "Chat"
                        ? "AI chat"
                        : name === "Talk to us"
                          ? "AI voice call"
                          : name}
                    </button>
                  ),
              )}
            </div>
            {note && (
              <p className="notice" role="status">
                {note}
              </p>
            )}
            {err && (
              <p className="error" role="alert">
                {err}
              </p>
            )}
            {tab === "Book" && (!old || moving) && (
              <Booking
                key={moving ? "manage" : branch}
                cfg={{
                  ...cfg,
                  branches: [
                    b,
                    ...cfg.branches.filter((x: Obj) => x !== b),
                  ].filter(Boolean),
                }}
                base={base}
                token={moving ? token : ""}
                old={moving ? old : null}
                preview={preview}
                onDone={() => {
                  if (moving)
                    api(base + "/manage", "GET", undefined, token).then(A);
                }}
              />
            )}
            <div hidden={tab !== "Chat"}>
              {cfg.agent.chat && (
                <Chat cfg={cfg} base={base} preview={preview} />
              )}
            </div>
            {tab === "Talk to us" && cfg.agent.voice_provider === "gemini" && (
              <GeminiCall
                slug={slug}
                name={cfg.name}
                preview={preview}
                tested={!!cfg.agent.voice_tested}
                approved={!!cfg.agent.voice_approved}
                fallback={(m) => {
                  N(m);
                  T(
                    cfg.agent.chat
                      ? "Chat"
                      : cfg.agent.callbacks
                        ? "Reception"
                        : "Book",
                  );
                }}
              />
            )}
            {tab === "Talk to us" && cfg.agent.voice_provider !== "gemini" && (
              <Talk
                cfg={cfg}
                slug={slug}
                fallback={(m) => {
                  N(m);
                  T(
                    cfg.agent.chat
                      ? "Chat"
                      : cfg.agent.callbacks
                        ? "Reception"
                        : "Book",
                  );
                }}
              />
            )}
            {tab === "Reception" && !preview && (
              <HumanChat key={branch} base={base} branch={branch} />
            )}{" "}
            {tab === "Reception" && (
              <section className="panel">
                <h2>Request a callback</h2>
                <form onSubmit={callback}>
                  <label>
                    Phone number
                    <input required name="contact" type="tel" />
                  </label>
                  <label>
                    How can reception help?
                    <textarea required name="summary" maxLength={1000} />
                  </label>
                  <label className="tick">
                    <input name="consent" type="checkbox" required />I agree to
                    be contacted by {cfg.name} about this request.
                  </label>
                  <button className="primary" disabled={busy}>
                    Request callback
                  </button>
                </form>
              </section>
            )}
            {!preview && !old && <Access base={base} />}{" "}
            {cfg.knowledge
              .filter((k: Obj) => !k.branch || k.branch === branch)
              .map((k: Obj) => (
                <details key={k.id}>
                  <summary>{k.title}</summary>
                  <p dir="auto">{k.answer}</p>
                </details>
              ))}
          </div>
        </div>
      </div>
    </main>
  );
}
