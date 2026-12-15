"use client";
import { useState, useEffect } from "react";
import { Eye, EyeOff } from "lucide-react";
import { ThemeSwitch } from "./WorkspaceTheme";
import Brand, { productName } from "./Brand";
import { api } from "./lib";
export default function Auth({ done }: { done: () => void }) {
  const [signup, setSignup] = useState(false),
    [email, setEmail] = useState(""),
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
        setInfo("Enter your business name and choose a booking page address.");
      } else done();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <section className="auth-photo" aria-label={productName}>
        <div className="photo-content">
          <Brand />
          <div>
            <h1>
              Your bookings,
              <br />
              in one place.
            </h1>
            <p>Manage appointments, coordinate your team’s schedule, and let your AI receptionist handle booking requests.</p>
          </div>
        </div>
      </section>
      <section className="auth-side">
        <ThemeSwitch/>
        <div className="auth-form">
          <div className="mobilebrand">
            <Brand />
          </div>
          <h1>{signup ? "Create your booking workspace" : `Sign in to ${productName}`}</h1>
          {signup && <p className="muted">Choose the name and web address people will use to book with you.</p>}
          <form onSubmit={submit}>
            {signup && (
              <>
                <label>
                  Business name
                  <input
                    name="name"
                    placeholder="Your business name"
                    required
                    maxLength={160}
                  />
                </label>
                <label>
                  Booking page address
                  <input
                    name="slug"
                    placeholder="your-business"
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
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                required
                placeholder="you@example.com"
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
                  minLength={!signup && mode === "local" && email.trim().toLowerCase() === "dr.sana@example.org" ? 6 : 10}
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
                  : "Sign in"}{" "}
            </button>
          </form>
          <p className="auth-alternate">{signup ? "Already have an account?" : `New to ${productName}?`}{" "}
            <button className="text-button" onClick={() => { setSignup(!signup); setError(""); setInfo(""); }}>
              {signup ? "Sign in" : "Create account"}
            </button>
          </p>
        </div>
      </section>
    </main>
  );
}
