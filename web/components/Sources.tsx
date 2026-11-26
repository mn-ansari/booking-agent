"use client";
import { useState } from "react";
import { api, Obj } from "./lib";
export default function Sources() {
  const [rows, R] = useState<Obj[]>([]),
    [read, S] = useState(false),
    [err, E] = useState("");
  return (
    <section className="panel">
      <div className="section-head">
        <h2>Private source files</h2>
        <button
          className="secondary"
          onClick={async () => {
            try {
              R(await api("/admin/uploads"));
              S(true);
            } catch (e: any) {
              E(e.message);
            }
          }}
        >
          View uploads
        </button>
      </div>
      {rows.map((r) => (
        <div className="listrow" key={r.id}>
          <a href={"/api/admin/uploads/" + r.id} download>
            {r.name}
          </a>
          <small>{new Date(r.created_at).toLocaleDateString()}</small>
        </div>
      ))}
      {read && !rows.length && <p>No files uploaded.</p>}
      {err && <p role="alert">{err}</p>}
    </section>
  );
}
