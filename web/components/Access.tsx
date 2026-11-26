"use client";
import { useState } from "react";
import { api } from "./lib";
export default function Access({ base }: { base: string }) {
  const [msg, M] = useState(""),
    [busy, W] = useState(false);
  return (
    <details>
      <summary>Manage an existing appointment</summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          W(true);
          try {
            const data = Object.fromEntries(new FormData(e.currentTarget));
            const r = await api(base + "/access", "POST", data);
            M(r.message);
          } catch (e: any) {
            M(e.message);
          } finally {
            W(false);
          }
        }}
      >
        <label>
          Booking reference
          <input name="reference" required placeholder="SL-…" />
        </label>
        <label>
          Booking email or international phone number
          <input name="contact" required />
        </label>
        <button className="secondary" disabled={busy}>
          Send private link
        </button>
        {msg && <p role="status">{msg}</p>}
      </form>
    </details>
  );
}
