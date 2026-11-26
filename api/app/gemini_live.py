"""Bridge a browser microphone to Gemini Live. Salon tools run only on the server."""
import asyncio
import base64
import json
import os
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from .admin import capabilities
from .agent import TOOLS, YES, approve, instructions, tool
from .auth import manager, member, rate
from .booking import catalog
from .db import audit, db, deny
from .providers import browser_voice_provider, configured, gemini_voice_model, gemini_voice_name, gemini_voice_route
from .public import preview_access

router = APIRouter(prefix="/api")
ENDPOINT = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"


def setup(cfg, slug):
    declarations = [{"name": t["name"], "description": t["description"], "parametersJsonSchema": t["parameters"]} for t in TOOLS]
    return {"setup": {
        "model": "models/" + gemini_voice_model(),
        "generationConfig": {"responseModalities":["AUDIO"], "speechConfig":{"voiceConfig":{"prebuiltVoiceConfig":{"voiceName":gemini_voice_name(cfg.agent.voice)}}}},
        "systemInstruction":{"parts":[{"text":instructions(cfg,slug,"voice")+" A booking or callback is pending until a server outcome arrives. Ask the caller to confirm after the full recap or press the displayed confirmation button."}]},
        "inputAudioTranscription":{}, "outputAudioTranscription":{},
        "tools":[{"functionDeclarations":declarations}],
    }}


def load_session(ws, slug, preview):
    preview_access(ws, slug, preview)
    rate(ws, "gemini-voice", 12)
    with db() as c:
        _, cfg = catalog(c,slug,preview=preview)
        caps = capabilities(slug, cfg.agent.voice, c)
        if caps["voice_provider"] != "gemini" or not caps["voice_preview"] or (not preview and not (cfg.agent.browser_voice and caps["voice"])):
            deny(403,"Voice is unavailable for this salon.")
        return cfg


def record_pilot(slug, route):
    with db() as c:
        row,_ = catalog(c,slug,preview=True)
        c.execute("""INSERT INTO voice_pilots(salon,route) VALUES(%s,%s)
            ON CONFLICT(salon,route) DO UPDATE SET tested_at=now()""",(row["id"],route))


@router.post("/admin/voice/approve")
def approve_pilot(user=Depends(member)):
    manager(user)
    if browser_voice_provider() != "gemini" or not configured("gemini"):
        deny(409,"Gemini Live is unavailable.")
    with db() as c:
        row,cfg = catalog(c,user["slug"],preview=True,lock=True)
        route = gemini_voice_route(cfg.agent.voice)
        if not c.execute("UPDATE voice_pilots SET approved_at=now() WHERE salon=%s AND route=%s RETURNING salon",(row["id"],route)).fetchone():
            deny(409,"Complete a two-way microphone call in the owner preview first.")
        c.execute("""UPDATE salons SET draft=jsonb_set(draft,'{agent,browser_voice}','true'),
            live=CASE WHEN live->'agent'->>'voice'=%s THEN jsonb_set(live,'{agent,browser_voice}','true') ELSE live END,
            revision=revision+1 WHERE id=%s""",(cfg.agent.voice,row["id"]))
        audit(c,row["id"],user["id"],"approved browser voice",route)
    return {"approved":True}


class LiveCall:
    def __init__(self, ws, upstream, slug, cfg, preview):
        self.ws, self.upstream, self.slug, self.preview = ws, upstream, slug, preview
        self.route = gemini_voice_route(cfg.agent.voice)
        self.pending = None
        self.offers = []
        self.review_id = None
        self.heard = False
        self.spoken = ""
        self.got_audio = False
        self.got_speech = False
        self.pilot_recorded = False
        self.lock = asyncio.Lock()

    async def send(self, data):
        await self.upstream.send(json.dumps(data,default=str))

    def operation(self, function=None, pending=None):
        with db() as c:
            row,cfg = catalog(c,self.slug,preview=self.preview,lock=pending is not None)
            if not self.preview and not cfg.agent.browser_voice:
                deny(403,"The salon paused voice calls.")
            if pending is not None:
                return {"status":"preview"} if self.preview else approve(c,row,cfg,pending,"voice")
            return tool(c,row,cfg,function["name"],function.get("args",{}),"voice",self.offers,self.preview)

    async def clear(self):
        self.pending = self.review_id = None
        self.heard = False
        await self.ws.send_json({"type":"clear_review"})

    async def confirm(self, review_id):
        if self.pending is None or self.review_id != review_id:
            return
        try:
            result = await asyncio.to_thread(self.operation, pending=self.pending)
        except HTTPException as e:
            result = {"error":e.detail}
        await self.clear()
        await self.ws.send_json({"type":"outcome","result":result})
        await self.send({"realtimeInput":{"text":"Booking service result: "+json.dumps(result,default=str)+". Tell the caller the actual outcome."}})

    async def client_audio(self):
        while True:
            event = await self.ws.receive()
            if event["type"] == "websocket.disconnect":
                return
            audio = event.get("bytes")
            if audio is not None:
                if not 0 < len(audio) <= 8192 or len(audio)%2:
                    raise ValueError("Invalid PCM audio")
                await self.send({"realtimeInput":{"audio":{"mimeType":"audio/pcm;rate=16000","data":base64.b64encode(audio).decode()}}})
            else:
                raw = event.get("text","")
                if len(raw)>256:
                    raise ValueError("Invalid voice control")
                control = json.loads(raw)
                async with self.lock:
                    if self.pending and control.get("id")==self.review_id:
                        if control.get("type")=="heard":
                            self.heard = True
                        elif control.get("type")=="confirm":
                            await self.confirm(self.review_id)

    async def finish_input(self):
        transcript = self.spoken.strip()
        self.spoken = ""
        if not transcript:
            return
        self.got_speech = True
        if self.pending:
            if self.heard and transcript.casefold().strip(".!۔ ") in YES:
                await self.confirm(self.review_id)
            else:
                await self.clear()

    async def provider_audio(self):
        async for raw in self.upstream:
            packet=json.loads(raw)
            async with self.lock:
                body=packet.get("serverContent",{})
                if body.get("interrupted"):
                    self.spoken=""
                    await self.clear()
                    await self.ws.send_json({"type":"interrupt"})
                incoming=body.get("inputTranscription",{})
                self.spoken=(self.spoken+incoming.get("text",""))[-2000:]
                for source, caption in (("caller", incoming), ("reception", body.get("outputTranscription", {}))):
                    if caption.get("text"):
                        await self.ws.send_json({"type": "caption", "source": source, "text": caption["text"]})
                if incoming.get("finished"):
                    await self.finish_input()
                if packet.get("toolCallCancellation"):
                    await self.clear()
                calls=packet.get("toolCall",{}).get("functionCalls",[])
                if calls:
                    await self.finish_input()
                    replies=[]
                    for f in calls:
                        try:
                            value,pending=await asyncio.to_thread(self.operation,f)
                        except (HTTPException,ValidationError,ValueError) as e:
                            value,pending={"error":str(e)[:350]},None
                        if pending:
                            self.pending,self.review_id,self.heard=pending,str(uuid4()),False
                            await self.ws.send_json({"type":"review","id":self.review_id,"review":value})
                        replies.append({"name":f["name"],**({"id":f["id"]} if "id" in f else {}),"response":{"result":value}})
                    await self.send({"toolResponse":{"functionResponses":replies}})
                for part in body.get("modelTurn",{}).get("parts",[]):
                    inline=part.get("inlineData",{})
                    if inline.get("mimeType","").startswith("audio/pcm") and inline.get("data"):
                        self.got_audio=True
                        await self.ws.send_bytes(base64.b64decode(inline["data"]))
                if body.get("turnComplete"):
                    await self.finish_input()
                    if self.pending:
                        await self.ws.send_json({"type":"turn_end","id":self.review_id})
                if self.preview and self.got_audio and self.got_speech and not self.pilot_recorded:
                    await asyncio.to_thread(record_pilot,self.slug,self.route)
                    self.pilot_recorded = True
                    await self.ws.send_json({"type":"pilot_tested"})


@router.websocket("/book/{slug}/voice/live")
async def live(ws:WebSocket,slug:str,preview:bool=False):
    if ws.headers.get("origin","").rstrip("/") != os.getenv("PUBLIC_ORIGIN","http://localhost:3000").rstrip("/"):
        await ws.close(code=1008)
        return
    try:
        cfg=await asyncio.to_thread(load_session,ws,slug,preview)
    except HTTPException:
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        async with connect(ENDPOINT,additional_headers={"x-goog-api-key":os.environ["GEMINI_API_KEY"]},open_timeout=12,max_size=4*1024*1024) as upstream:
            call=LiveCall(ws,upstream,slug,cfg,preview)
            await call.send(setup(cfg,slug))
            if "setupComplete" not in json.loads(await asyncio.wait_for(upstream.recv(),15)):
                raise ValueError("Voice setup failed")
            await ws.send_json({"type":"ready"})
            await call.send({"realtimeInput":{"text":"Greet the caller briefly as the salon's AI receptionist."}})
            tasks=[asyncio.create_task(call.client_audio()),asyncio.create_task(call.provider_audio())]
            try:
                done,_=await asyncio.wait(tasks,timeout=900,return_when=asyncio.FIRST_COMPLETED)
                for task in done: task.result()
            finally:
                for task in tasks: task.cancel()
                await asyncio.gather(*tasks,return_exceptions=True)
    except (WebSocketDisconnect,ConnectionClosed,TimeoutError,OSError,ValueError):
        pass
    finally:
        try: await ws.close()
        except (WebSocketDisconnect,RuntimeError): pass
