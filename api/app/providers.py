import json
import os
from typing import Protocol
import httpx
from openai import OpenAI


class ChatProvider(Protocol):
    def turn(
        self, model: str, instructions: str, history: list, tools: list
    ) -> dict: ...


class VoiceProvider(Protocol):
    def connect(self, sdp: str, session: dict) -> tuple[str, str]: ...


def provision(slug):
    return json.loads(os.getenv("CHANNEL_ROUTES", "{}")).get(slug, {})


def configured(name):
    return bool(
        os.getenv(
            {
                "openai": "OPENAI_API_KEY",
                "groq": "GROQ_API_KEY",
                "gemini": "GEMINI_API_KEY",
            }[name]
        )
    )


def browser_voice_provider():
    return os.getenv("BROWSER_VOICE_PROVIDER") or ("gemini" if configured("gemini") and not configured("openai") else "openai")


def gemini_voice_model():
    return os.getenv("GEMINI_VOICE_MODEL") or "gemini-3.8-live"


def gemini_voice_name(name):
    return {"marin":"Kore", "cedar":"Charon", "alloy":"Puck", "coral":"Aoede"}[name]


def gemini_voice_route(voice):
    return f"gemini/{gemini_voice_model()}/{gemini_voice_name(voice)}"


def model_for(provider):
    return os.getenv(
        provider.upper() + "_CHAT_MODEL",
        {
            "openai": "gpt-4.1-mini",
            "groq": "llama-3.3-70b-versatile",
            "gemini": "gemini-3.5-flash-lite",
        }[provider],
    )


class Responses:
    def turn(self, model, instructions, history, tools):
        client = OpenAI(timeout=25, max_retries=1)
        resp = client.responses.create(
            model=model,
            instructions=instructions,
            input=history,
            tools=tools,
            store=False,
        )
        items = [
            {
                "type": "function_call",
                "name": x.name,
                "call_id": x.call_id,
                "arguments": x.arguments,
            }
            for x in resp.output
            if x.type == "function_call"
        ]
        return {"calls": items, "text": resp.output_text}


class CompatibleChat:
    def __init__(self, name):
        self.client = OpenAI(
            api_key=os.environ[name.upper() + "_API_KEY"],
            timeout=25,
            max_retries=1,
            base_url={
                "gemini": "https://generativelanguage.googleapis.com/v1beta/openai/",
                "groq": "https://api.groq.com/openai/v1",
            }[name],
        )

    def turn(self, model, instructions, history, tools):
        messages = [{"role": "system", "content": instructions}]
        for h in history:
            if h.get("type") == "function_call":
                call = {
                    "id": h["call_id"],
                    "type": "function",
                    "function": {"name": h["name"], "arguments": h["arguments"]},
                }
                if h.get("extra_content"):
                    call["extra_content"] = h["extra_content"]
                if messages[-1].get("tool_calls"):
                    messages[-1]["tool_calls"].append(call)
                else:
                    messages.append(
                        {"role": "assistant", "content": None, "tool_calls": [call]}
                    )
            elif h.get("type") == "function_call_output":
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": h["call_id"],
                        "content": h["output"],
                    }
                )
            else:
                messages.append(h)
        out = (
            self.client.chat.completions.create(
                model=model,
                messages=messages,
                tools=[
                    {
                        "type": "function",
                        "function": {k: v for k, v in t.items() if k != "type"},
                    }
                    for t in tools
                ],
            )
            .choices[0]
            .message
        )
        return {
            "text": out.content or "",
            "calls": [
                {
                    "type": "function_call",
                    "name": x.function.name,
                    "arguments": x.function.arguments,
                    "call_id": x.id,
                    **({"extra_content": x.extra_content} if getattr(x, "extra_content", None) else {}),
                }
                for x in (out.tool_calls or [])
            ],
        }


def chat_adapter(name) -> ChatProvider:
    return Responses() if name == "openai" else CompatibleChat(name)


class OpenAIVoice:
    def connect(self, sdp, session):
        response = httpx.post(
            "https://api.openai.com/v1/realtime/calls",
            headers={"Authorization": "Bearer " + os.environ["OPENAI_API_KEY"]},
            files={"sdp": (None, sdp), "session": (None, json.dumps(session))},
            timeout=18,
        )
        response.raise_for_status()
        return response.text, response.headers["Location"].rstrip("/").split("/")[-1]
