"use client";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  CakeSlice,
  Check,
  Dumbbell,
  Eye,
  EyeOff,
  LayoutGrid,
  Link2,
  LockKeyhole,
  Mail,
  Scissors,
  Sparkles,
  Stethoscope,
  Store,
  Utensils,
} from "lucide-react";
import { ThemeSwitch } from "./WorkspaceTheme";
import Brand, { productName } from "./Brand";
import { api } from "./lib";
import "./auth.css";

const businesses = [
  { id: "salon", label: "Salon", icon: Scissors, example: "Bloom Salon" },
  { id: "gym", label: "Gym", icon: Dumbbell, example: "Peak Fitness" },
  { id: "clinic", label: "Clinic", icon: Stethoscope, example: "Oak Clinic" },
  { id: "bakery", label: "Bakery", icon: CakeSlice, example: "Honey Bakery" },
  {
    id: "restaurant",
    label: "Restaurant",
    icon: Utensils,
    example: "Olive Kitchen",
  },
  { id: "other", label: "Other", icon: LayoutGrid, example: "Your Business" },
];

function bookingAddress(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-|-$/g, "");
}

export default function Auth({ done }: { done: () => void }) {
  const [signup, setSignup] = useState(false);
  const [business, setBusiness] = useState(businesses[0]);
  const [name, setName] = useState("");
  const [customAddress, setCustomAddress] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [show, setShow] = useState(false);
  const [config, setConfig] = useState<{
    mode: string;
    greetings: Record<string, string>;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [cloudSetup, setCloudSetup] = useState(false);

  function loadConfig() {
    setError("");
    api("/auth/config")
      .then(setConfig)
      .catch(() => {
        setError("We couldn’t load the account settings. Please try again.");
      });
  }
  useEffect(loadConfig, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setInfo("");
    const body = Object.fromEntries(new FormData(e.currentTarget));
    const cloud = config?.mode === "supabase";
    try {
      const r = await api(
        "/auth/" + (cloud ? "supabase" : signup ? "register" : "login"),
        "POST",
        cloud ? { ...body, setup: cloudSetup } : body,
      );
      if (r.verification) {
        setSignup(false);
        setShow(false);
        setInfo("Check your email to verify your account, then sign in.");
      } else if (r.setup) {
        setCloudSetup(true);
        setSignup(true);
        setInfo(
          "Confirm your business details to finish setting up your workspace.",
        );
      } else done();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const greeting = config?.greetings?.[business.id];
  const preview = (
    <div className="agent-preview">
      <strong>
        <Sparkles size={16} aria-hidden="true" /> Greeting preview
      </strong>
      <p>
        I’m the AI receptionist for <b>{name.trim() || business.example}</b>.{" "}
        <span aria-live="polite">{greeting}</span>
      </p>
    </div>
  );

  return (
    <main className="auth">
      <section className="agent-scene" aria-label="Booking agent">
        <Brand />
        <div className="agent-intro">
          {signup ? (
            <>
              Meet your AI
              <br />
              <em>booking agent.</em>
            </>
          ) : (
            <>
              Your bookings,
              <br />
              <em>in one place.</em>
            </>
          )}
        </div>
        <div className="agent-art" />
        {signup ? (
          preview
        ) : (
          <p className="agent-description">
            Manage appointments, coordinate your team’s schedule, and let your
            AI receptionist handle booking requests.
          </p>
        )}
      </section>
      <section className="auth-side">
        <header>
          <Brand />
          <ThemeSwitch />
        </header>
        <div className="auth-form">
          <h1>
            {signup
              ? cloudSetup
                ? "Finish your setup"
                : "Create your account"
              : `Sign in to ${productName}`}
          </h1>
          <form onSubmit={submit}>
            {signup && (
              <>
                <fieldset className="business-types" disabled={busy}>
                  <legend>
                    What kind of business is your booking agent for?
                  </legend>
                  <div className="business-options">
                    {businesses.map((option) => (
                      <label key={option.id}>
                        <input
                          type="radio"
                          name="business_type"
                          value={option.id}
                          checked={business === option}
                          onChange={() => setBusiness(option)}
                        />
                        <option.icon size={22} aria-hidden="true" />
                        {option.label}
                        {business === option && (
                          <span>
                            <Check
                              size={11}
                              strokeWidth={3.5}
                              aria-hidden="true"
                            />
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                  <div className="mobile-greeting">
                    <strong>
                      <Sparkles size={15} aria-hidden="true" /> Greeting preview
                    </strong>
                    <p aria-live="polite">{greeting}</p>
                  </div>
                </fieldset>
                <label>
                  Business name
                  <span className="auth-input">
                    <Store aria-hidden="true" />
                    <input
                      name="name"
                      autoComplete="organization"
                      placeholder={business.example}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        if (customAddress === "") setCustomAddress(null);
                      }}
                      required
                      maxLength={160}
                      pattern=".*\S.*"
                    />
                  </span>
                </label>
                <label>
                  Booking page address
                  <span className="auth-input">
                    <Link2 aria-hidden="true" />
                    <span aria-hidden="true">/book/</span>
                    <input
                      name="slug"
                      placeholder={bookingAddress(business.example)}
                      value={customAddress ?? bookingAddress(name)}
                      onChange={(e) =>
                        setCustomAddress(e.target.value.toLowerCase())
                      }
                      required
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={60}
                      pattern="[a-z0-9][a-z0-9\-]{1,58}[a-z0-9]"
                      title="Use 3–60 lowercase letters, numbers or hyphens. Start and end with a letter or number."
                    />
                  </span>
                </label>
              </>
            )}
            <label>
              Email address
              <span className="auth-input">
                <Mail aria-hidden="true" />
                <input
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="username"
                  required
                  placeholder="you@example.com"
                />
              </span>
            </label>
            <div className="auth-password">
              <label htmlFor="account-password">Password</label>
              <div className="auth-input">
                <LockKeyhole aria-hidden="true" />
                <input
                  id="account-password"
                  name="password"
                  type={show ? "text" : "password"}
                  autoComplete={signup ? "new-password" : "current-password"}
                  required
                  minLength={
                    !signup &&
                    config?.mode === "local" &&
                    email.trim().toLowerCase() === "dr.sana@example.org"
                      ? 6
                      : 10
                  }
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
            </div>
            {error && (
              <p role="alert" className="error">
                {error}{" "}
                {!config && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={loadConfig}
                  >
                    Retry
                  </button>
                )}
              </p>
            )}
            {info && (
              <p role="status" className="notice">
                {info}
              </p>
            )}
            <button disabled={busy || !config} className="primary full">
              {busy ? "Please wait…" : signup ? "Create workspace" : "Sign in"}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          </form>
          <p className="auth-alternate">
            {signup ? "Already have an account?" : `New to ${productName}?`}{" "}
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setSignup(!signup);
                setCloudSetup(false);
                setShow(false);
                if (config) setError("");
                setInfo("");
              }}
            >
              {signup ? "Sign in" : "Create account"}
            </button>
          </p>
        </div>
      </section>
    </main>
  );
}
