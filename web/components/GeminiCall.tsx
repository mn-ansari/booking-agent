"use client";
import { useEffect, useRef, useState } from "react";
import { Mic, PhoneOff } from "lucide-react";
import { api, Obj } from "./lib";
import { Summary } from "./Booking";

type Call = {
  audio: AudioContext;
  stream?: MediaStream;
  ws?: WebSocket;
  mic?: AudioWorkletNode;
  playing: Set<AudioBufferSourceNode>;
  next: number;
  timer?: ReturnType<typeof setTimeout>;
};

function release(call: Call) {
  clearTimeout(call.timer);
  call.ws?.close();
  call.stream?.getTracks().forEach(track => track.stop());
  call.mic?.disconnect();
  for (const node of call.playing) node.stop();
  call.playing.clear();
  void call.audio.close().catch(() => {});
}

export default function GeminiCall({ slug, name, preview, tested, approved: initialApproval, fallback }: {
  slug: string; name: string; preview: boolean; tested: boolean; approved: boolean; fallback: (message: string) => void;
}) {
  const ref = useRef<Call | null>(null);
  const [phase, setPhase] = useState("idle");
  const [review, setReview] = useState<Obj | null>(null);
  const [message, setMessage] = useState("");
  const [attested, setAttested] = useState(false);
  const [approved, setApproved] = useState(initialApproval);
  const [twoWay, setTwoWay] = useState(tested);
  const [caption, setCaption] = useState({ source: "", text: "" });
  useEffect(() => () => {
    const call = ref.current; ref.current = null;
    if (call) release(call);
  }, []);
  function end() {
    const call = ref.current; ref.current = null;
    if (call) release(call);
    setPhase("idle"); setReview(null);
  }
  async function start() {
    if (ref.current) return;
    setMessage(""); setReview(null); setCaption({ source: "", text: "" }); setPhase("connecting");
    let call: Call | undefined;
    try {
      const audio = new AudioContext({ sampleRate: 16000 });
      call = { audio, next: 0, playing: new Set() }; ref.current = call;
      const active = call;
      await audio.resume();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (ref.current !== active) { stream.getTracks().forEach(t => t.stop()); return; }
      active.stream = stream;
      await audio.audioWorklet.addModule("/reception-mic.js");
      if (ref.current !== active) return;
      const socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/book/" + encodeURIComponent(slug) + "/voice/live" + (preview ? "?preview=true" : ""));
      socket.binaryType = "arraybuffer"; active.ws = socket;
      const mic = new AudioWorkletNode(audio, "reception-microphone"); active.mic = mic;
      const source = audio.createMediaStreamSource(stream);
      const silence = audio.createGain(); silence.gain.value = 0;
      let ready = false;
      const fail = () => { if (ref.current === active) { end(); fallback("The AI call disconnected. Continue in chat or try the call again."); } };
      active.timer = setTimeout(fail, 20000);
      socket.onerror = fail; socket.onclose = fail;
      mic.port.onmessage = e => {
        if (ready && socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 65536) socket.send(e.data);
      };
      socket.onmessage = e => {
        if (ref.current !== active) return;
        if (e.data instanceof ArrayBuffer) {
          const pcm = new Int16Array(e.data);
          const buffer = audio.createBuffer(1, pcm.length, 24000);
          const channel = buffer.getChannelData(0);
          for (let i=0;i<pcm.length;i++) channel[i] = pcm[i]/32768;
          const out = audio.createBufferSource(); out.buffer = buffer; out.connect(audio.destination);
          active.next = Math.max(audio.currentTime, active.next);
          active.playing.add(out); out.onended = () => { active.playing.delete(out); out.disconnect(); };
          out.start(active.next); active.next += buffer.duration; return;
        }
        const packet = JSON.parse(e.data);
        if (packet.type === "ready") {
          ready = true; clearTimeout(active.timer);
          source.connect(mic); mic.connect(silence); silence.connect(audio.destination); setPhase("connected");
        } else if (packet.type === "caption") {
          setCaption(last => ({
            source: packet.source,
            text: ((last.source === packet.source ? last.text : "") + packet.text).slice(-1200),
          }));
        } else if (packet.type === "pilot_tested") {
          setTwoWay(true);
        } else if (packet.type === "interrupt") {
          clearTimeout(active.timer); for(const out of active.playing) out.stop();
          active.playing.clear(); active.next = audio.currentTime; setReview(null);
        } else if (packet.type === "review") {
          setReview({ ...packet.review, id: packet.id });
        } else if (packet.type === "clear_review") {
          clearTimeout(active.timer); setReview(null);
        } else if (packet.type === "turn_end") {
          clearTimeout(active.timer);
          active.timer = setTimeout(() => {
            if (socket.readyState === WebSocket.OPEN && ref.current === active) socket.send(JSON.stringify({type:"heard", id:packet.id}));
          }, Math.max(0,(active.next-audio.currentTime)*1000));
        } else if (packet.type === "outcome") {
          const r = packet.result;
          setMessage(r.reference ? "Booking reference " + r.reference : r.status === "preview" ? "Preview confirmation received." : r.error ? "Reception could not complete this request." : "Reception received your request.");
        }
      };
    } catch {
      if (!call || ref.current === call) { end(); fallback("Could not start the AI call. Allow microphone access on localhost or HTTPS, or continue in chat."); }
    }
  }
  return <section className="panel">
    <Mic size={26}/><h2>Call the AI receptionist</h2>
    <p>{phase==="connected" ? "Connected. Speak naturally or interrupt a reply." : "Ask "+name+" about prices, available appointments, or a booking in English or Urdu."}</p>
    {phase==="idle" ? <button className="primary" onClick={start}><Mic size={16}/>Start AI call</button> :
      <button className="secondary" onClick={end}><PhoneOff size={16}/>{phase==="connecting"?"Cancel connection":"End call"}</button>}
    {phase==="connected" && caption.text && <p dir="auto"><b>{caption.source === "caller" ? "You" : "Reception"}</b> {caption.text}</p>}
    {review && <div className="notice">
      {review.summary ? <><Summary s={review.summary}/><p>{review.customer}</p></> : <p>Allow reception to call {review.request?.contact} about {review.request?.summary}?</p>}
      <button className="primary" onClick={()=>ref.current?.ws?.send(JSON.stringify({type:"confirm",id:review.id}))}>Confirm details</button>
    </div>}
    {message && <p role="status">{message}</p>}
    {preview && phase==="idle" && <fieldset><legend>Customer voice calls</legend>
      {!twoWay && <p>Start a call, speak to the receptionist, and wait for a spoken reply to unlock approval.</p>}
      <label className="tick"><input type="checkbox" checked={attested || approved} disabled={!twoWay || approved} onChange={e=>setAttested(e.target.checked)}/>I tested English, Urdu, interruptions and booking confirmations on this voice.</label>
      <button className="secondary" disabled={!twoWay || !attested || approved} onClick={async()=>{
        try {await api("/admin/voice/approve","POST");setApproved(true);setMessage("Voice approved. The published page can use this tested voice.");}
        catch(e:any){setMessage(e.message);}
      }}>{approved?"Voice approved":"Approve voice for customers"}</button>
    </fieldset>}
  </section>;
}
