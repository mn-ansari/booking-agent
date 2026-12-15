"use client";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Phone, PhoneOff } from "lucide-react";

export type CallPhase = "idle" | "connecting" | "connected";

function CallDuration() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="call-duration" role="timer">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>;
}

export default function ReceptionistCallCard({ name, phase, onStart, onEnd }: {
  name: string; phase: CallPhase; onStart: () => void; onEnd: () => void;
}) {
  const idle = phase === "idle";
  const action = useRef<HTMLButtonElement>(null);
  const previousIdle = useRef(idle);
  useEffect(() => {
    if (previousIdle.current !== idle) action.current?.focus({ preventScroll: true });
    previousIdle.current = idle;
  }, [idle]);
  const portrait = <span className="call-portrait">
    <Image src="/receptionist.webp" alt="Salon receptionist avatar" width={104} height={104} unoptimized />
  </span>;
  if (idle) return <div className="call-invitation">
    {portrait}
    <div><h2>Call the AI receptionist</h2>
      <p>Ask about prices or book an appointment in English or Urdu.</p>
    </div>
    <button type="button" ref={action} className="primary" onClick={onStart}><Phone size={16}/>Start AI call</button>
  </div>;

  return <div className="call-screen" data-phase={phase}>
    <div className="call-status">
      <span role="status">{phase === "connecting" ? "Connecting…" : "Call connected"}</span>
      {phase === "connected" && <CallDuration/>}
    </div>
    {portrait}
    <div className="call-identity"><h2>AI receptionist</h2><p>{name}</p></div>
    <button ref={action} type="button" className="call-end" onClick={onEnd}>
      <span><PhoneOff size={21}/></span>{phase === "connecting" ? "Cancel call" : "End call"}
    </button>
  </div>;
}
