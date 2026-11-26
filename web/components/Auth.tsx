"use client";
import { useState, useEffect } from "react";
import { ArrowUpRight, Eye, EyeOff, LockKeyhole } from "lucide-react";
import Brand from "./Brand";
import { api } from "./lib";
export default function Auth({ done }: { done: () => void }) {
  const [signup, setSignup] = useState(false),
    [show, setShow] = useState(false),
    [mode, setMode] = useState("local"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [info, setInfo] = useState(""),
    [cloudSetup, Z] = useState(false);
  useEffect(() => {
    api("/auth/config")
      .then((x) => setMode(x.mode))
      .catch((e) => setError(e.message));
  }, []);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setInfo("");
    const body = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const r = await api(
        "/auth/" +
          (mode === "supabase" ? "supabase" : signup ? "register" : "login"),
        "POST",
        mode === "supabase" ? { ...body, setup: cloudSetup } : body,
      );
      if (r.verification)
        setInfo("Check your email to verify your account, then sign in.");
      else if (r.setup) {
        Z(true);
        setSignup(true);
        setInfo("Complete your salon name and booking address.");
      } else done();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <section className="auth-photo" aria-label="Salon studio interior">
        <div className="photo-content">
          <Brand />
          <div>
            <span className="eyebrow">SALON MANAGEMENT</span>
            <h1>
              Your reception,
              <br />
              <em>in one place.</em>
            </h1>
          </div>
        </div>
      </section>
      <section className="auth-side">
        <div className="auth-form">
          <div className="mobilebrand">
            <Brand />
          </div>
          <span className="eyebrow">PRIVATE WORKSPACE</span>
          <h1>{signup ? "Create your salon" : "Welcome back."}</h1>
          <p className="muted">
            {signup
              ? "Set up your salon’s private reception workspace."
              : "Sign in to manage your salon and AI receptionist."}
          </p>
          <div className="switch">
            <button
              className={!signup ? "active" : ""}
              onClick={() => {
                setSignup(false);
                setError("");
                setInfo("");
              }}
            >
              Sign in
            </button>
            <button
              className={signup ? "active" : ""}
              onClick={() => {
                setSignup(true);
                setError("");
                setInfo("");
              }}
            >
              Create account
            </button>
          </div>
          <form onSubmit={submit}>
            {signup && (
              <>
                <label>
                  Business name
                  <input
                    name="name"
                    placeholder="Your salon name"
                    required
                    maxLength={160}
                  />
                </label>
                <label>
                  Booking page address
                  <input
                    name="slug"
                    placeholder="your-salon"
                    required
                    pattern="[a-z0-9][a-z0-9\-]{1,58}[a-z0-9]"
                    title="3–60 lowercase letters, numbers or hyphens"
                  />
                </label>
              </>
            )}
            <label>
              Email address
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
                placeholder="you@salon.com"
              />
            </label>
            <label>
              Password
              <div className="input-icon">
                <input
                  name="password"
                  type={show ? "text" : "password"}
                  autoComplete={signup ? "new-password" : "current-password"}
                  required
                  minLength={10}
                  maxLength={200}
                  placeholder={
                    signup ? "At least 10 characters" : "Enter your password"
                  }
                />
                <button
                  aria-label={show ? "Hide password" : "Show password"}
                  type="button"
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {info && (
              <p role="status" className="notice">
                {info}
              </p>
            )}
            <button disabled={busy} className="primary full">
              {busy
                ? "Please wait…"
                : signup
                  ? "Create workspace"
                  : "Sign in to workspace"}{" "}
              <ArrowUpRight size={17} />
            </button>
          </form>
          <small className="secure">
            <LockKeyhole size={14} /> Private salon workspace
          </small>
        </div>
      </section>
    </main>
  );
}
