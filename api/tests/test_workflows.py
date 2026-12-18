"""Integration checks run only against a dedicated PostgreSQL database ending in _test."""

import os
import unittest
import json
import hmac
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from urllib.parse import urlsplit
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo
from fastapi.testclient import TestClient

if not urlsplit(os.environ.get("TEST_DATABASE_URL", "")).path.endswith("_test"):
    raise unittest.SkipTest(
        "Set TEST_DATABASE_URL to an isolated database ending in _test."
    )
os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
os.environ["APP_SECRET"] = os.urandom(32).hex()
os.environ["COOKIE_SECURE"] = "false"
os.environ["AUTH_MODE"] = "local"
from app.main import app
from app.db import db
from app.delivery import notify


class SalonWorkflows(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.client.__enter__()
        cls.slug = "test-" + uuid4().hex[:12]
        cls.password = "test-password-" + uuid4().hex
        cls.day = (datetime.now(ZoneInfo("Asia/Karachi")) + timedelta(days=4)).date()
        cls.base = "/api/book/" + cls.slug
        r = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Integration salon",
                "business_type": "salon",
                "slug": cls.slug,
                "email": cls.slug + "@example.org",
                "password": cls.password,
            },
        )
        assert r.status_code == 200, r.text
        home = cls.client.get("/api/admin").json()
        cls.tenant = home["user"]["salon"]
        cfg = home["draft"]
        greetings = cls.client.get("/api/auth/config").json()["greetings"]
        assert cfg["business_type"] == "salon"
        assert cfg["agent"]["greeting"] == greetings["salon"]
        hours = [{"day": i, "start": "09:00", "end": "18:00"} for i in range(7)]
        cfg["branches"][0]["hours"] = hours
        cfg["staff"] = [
            {
                "id": k,
                "name": k,
                "branches": ["main"],
                "shifts": [{**h, "branch": "main"} for h in hours],
                "breaks": [
                    {
                        "day": cls.day.weekday(),
                        "branch": "main",
                        "start": "12:00",
                        "end": "13:00",
                    }
                ],
            }
            for k in ("a", "b")
        ]
        cfg["services"] = [
            {
                "id": "cut",
                "name": "Haircut",
                "urdu": "بال کٹوانا",
                "price": 1500,
                "duration": 45,
                "cleanup": 15,
                "branches": ["main"],
                "staff": ["a", "b"],
                "resource": "chair-one",
            }
        ]
        cls.assert_result(
            cls.client.put(
                "/api/admin/catalog", json={"revision": home["revision"], "draft": cfg}
            )
        )
        assert cls.client.get(cls.base).status_code == 404
        assert (
            cls.client.get(cls.base + "?preview=true").json()["services"][0]["urdu"]
            == "بال کٹوانا"
        )
        cls.assert_result(cls.client.post("/api/admin/publish/2"))
        # All tests share this isolated salon; use disjoint slots.

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)

    @staticmethod
    def assert_result(r):
        assert r.status_code == 200, (r.status_code, r.text)
        return r.json()

    def opts(self, staff="a"):
        return self.assert_result(
            self.client.get(
                self.base + "/slots",
                params={
                    "day": self.day.isoformat(),
                    "branch": "main",
                    "service": "cut",
                    "staff": staff,
                },
            )
        )

    def select(self, hour, staff="a"):
        x = next(o for o in self.opts(staff) if o["local"][11:16] == hour)
        return {
            "branch": "main",
            "service": "cut",
            "staff": staff,
            "starts": x["starts"],
            "name": "Integration customer",
            "email": "customer@example.org",
            "phone": "+923001234567",
        }

    def review(self, hour, staff="a", admin=False):
        return self.assert_result(
            self.client.post(
                ("/api/admin" if admin else self.base) + "/quote",
                json=self.select(hour, staff),
            )
        )

    def form(self, q):
        return {"approved": True, "quote": q["quote"], "key": str(uuid4())}

    def test_concurrent_staff_and_chair_then_retry(self):
        q1 = self.form(self.review("09:00"))
        q2 = self.form(self.review("09:00", "b", True))
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(
                workers.map(
                    lambda x: self.client.post(x[0], json=x[1]),
                    [(self.base + "/confirm", q1), ("/api/admin/confirm", q2)],
                )
            )
        self.assertEqual(sorted(r.status_code for r in results), [200, 409])
        i = next(i for i, r in enumerate(results) if r.status_code == 200)
        retry = self.client.post(
            [self.base + "/confirm", "/api/admin/confirm"][i], json=[q1, q2][i]
        )
        self.assertEqual(retry.json()["reference"], results[i].json()["reference"])
        self.assertFalse(any(s["local"][11:16] == "09:45" for s in self.opts()))
        self.assertFalse(
            any("11:15" <= s["local"][11:16] < "13:00" for s in self.opts())
        )
        self.assertEqual(
            self.client.get(
                self.base + "/manage",
                headers={"X-Booking-Access": retry.json()["reference"]},
            ).status_code,
            403,
        )

    def test_management_delivery_and_failed_move(self):
        q = self.form(self.review("14:00"))
        receipt = self.assert_result(self.client.post(self.base + "/confirm", json=q))
        with db() as c:
            entry = c.execute(
                "SELECT o.id FROM outbox o JOIN appointments a ON a.id=o.appointment WHERE a.reference=%s AND o.kind='update'",
                (receipt["reference"],),
            ).fetchone()
        with (
            patch.dict(
                os.environ,
                {
                    "SMTP_HOST": "mail.invalid",
                    "SMTP_FROM": "desk@example.org",
                    "PUBLIC_ORIGIN": "https://book.example.org",
                },
            ),
            patch("app.delivery.smtplib.SMTP") as smtp,
        ):
            notify(entry["id"])
            mail = smtp.return_value.__enter__.return_value.send_message.call_args.args[
                0
            ]
            token = mail.get_content().split("#manage=")[1].strip()
        self.assertNotIn(token, str(receipt))
        hdr = {"X-Booking-Access": token}
        self.assertEqual(
            self.client.get(self.base + "/manage", headers=hdr).json()["reference"],
            receipt["reference"],
        )
        selection = self.select("15:00")
        move = self.form(
            self.assert_result(
                self.client.post(self.base + "/quote", json=selection, headers=hdr)
            )
        )
        self.assert_result(
            self.client.post(
                self.base + "/confirm", json=self.form(self.review("15:00", "b"))
            )
        )
        self.assertEqual(
            self.client.post(
                self.base + "/confirm", headers=hdr, json=move
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.get(self.base + "/manage", headers=hdr).json()["summary"][
                "local"
            ][11:16],
            "14:00",
        )
        ok = self.form(
            self.assert_result(
                self.client.post(
                    self.base + "/quote", json=self.select("16:00"), headers=hdr
                )
            )
        )
        self.assertEqual(
            self.assert_result(
                self.client.post(self.base + "/confirm", headers=hdr, json=ok)
            )["version"],
            2,
        )
        self.assertEqual(
            self.assert_result(self.client.post(self.base + "/cancel", headers=hdr))[
                "status"
            ],
            "cancelled",
        )

    def test_draft_import_tenant_scope_and_closure(self):
        d = self.client.get("/api/admin").json()
        raw = b"id,name,branches,calendar_id\nx,Stylist X,main,\nx,Duplicate,main,\n"
        out = self.assert_result(
            self.client.post(
                "/api/admin/import/staff",
                files={"file": ("staff.csv", raw, "text/csv")},
            )
        )
        self.assertEqual(out["rows"][0]["action"], "create")
        self.assertIn("error", out["rows"][1])
        self.assertEqual(len(self.client.get("/api/admin").json()["draft"]["staff"]), 2)
        cfg = d["draft"]
        cfg["name"] = "Draft only"
        other_day = self.day + timedelta(days=1)
        cfg["exceptions"] = [
            {
                "id": "holiday",
                "date": other_day.isoformat(),
                "branch": "main",
                "kind": "closed",
            }
        ]
        self.assert_result(
            self.client.put(
                "/api/admin/catalog", json={"revision": d["revision"], "draft": cfg}
            )
        )
        self.assertEqual(self.client.get(self.base).json()["name"], "Integration salon")
        self.assertEqual(self.opts_for(other_day), [])
        with TestClientWithoutLifespan() as anon:
            self.assertEqual(anon.get("/api/admin").status_code, 401)
            self.assertEqual(anon.get(self.base + "?preview=true").status_code, 401)
        outsider = "other-" + uuid4().hex[:12]
        with TestClientWithoutLifespan() as other:
            self.assert_result(
                other.post(
                    "/api/auth/register",
                    json={
                        "email": outsider + "@example.org",
                        "password": self.password,
                        "name": "Other",
                        "slug": outsider,
                    },
                )
            )
            self.assertEqual(other.get(self.base + "?preview=true").status_code, 403)
            self.assertEqual(other.get("/api/admin").json()["bookings"], [])

    def opts_for(self, day):
        return self.assert_result(
            self.client.get(
                self.base + "/slots",
                params={"day": day.isoformat(), "branch": "main", "service": "cut"},
            )
        )

    def test_verified_cloud_setup_uses_selected_business_greeting(self):
        slug = "cloud-" + uuid4().hex[:12]
        email = slug + "@example.org"
        settings = {
            "AUTH_MODE": "supabase",
            "SUPABASE_URL": "https://example.org",
            "SUPABASE_ANON_KEY": "test",
        }
        with (
            TestClientWithoutLifespan() as owner,
            patch.dict(os.environ, settings),
            patch("app.auth.httpx.post") as token,
            patch("app.auth.httpx.get") as verified,
        ):
            token.return_value.json.return_value = {"access_token": "test"}
            verified.return_value.json.return_value = {
                "email": email, "email_confirmed_at": "2026-01-01"
            }
            credentials = {"email": email, "password": self.password}
            endpoint = "/api/auth/supabase"
            self.assertTrue(owner.post(endpoint, json=credentials).json()["setup"])
            details = dict(credentials, setup=True, name="Test Gym", slug=slug)
            self.assertEqual(
                owner.post(endpoint, json=dict(details, business_type="unknown")).status_code,
                422,
            )
            self.assert_result(owner.post(endpoint, json=dict(details, business_type="gym")))
            draft = owner.get("/api/admin").json()["draft"]
            greetings = owner.get("/api/auth/config").json()["greetings"]
            self.assertEqual(draft["business_type"], "gym")
            self.assertEqual(draft["agent"]["greeting"], greetings["gym"])

    def test_staff_callback_and_role(self):
        payload = {
            "branch": "main",
            "summary": "Please call about hair colour",
            "contact": "+923001234567",
            "consent": False,
        }
        self.assertEqual(
            self.client.post(self.base + "/callback", json=payload).status_code, 422
        )
        self.assert_result(
            self.client.post(self.base + "/callback", json={**payload, "consent": True})
        )
        item = self.client.get("/api/admin").json()["inbox"][0]
        email = uuid4().hex + "@example.org"
        self.assert_result(
            self.client.post(
                "/api/admin/team",
                json={
                    "role": "reception",
                    "email": email,
                    "password": self.password,
                    "branches": ["main"],
                },
            )
        )
        with TestClientWithoutLifespan() as staff:
            self.assert_result(
                staff.post(
                    "/api/auth/login", json={"email": email, "password": self.password}
                )
            )
            self.assertEqual(staff.post("/api/admin/publish/3").status_code, 403)
            self.assert_result(
                staff.post("/api/admin/inbox/" + item["id"] + "/resolve")
            )
            self.assertEqual(
                staff.get(
                    "/api/admin/slots?branch=other&service=cut&day="
                    + self.day.isoformat()
                ).status_code,
                403,
            )

    def test_chat_contract_and_language_switch(self):
        class Adapter:
            def turn(_, model, instructions, history, tools):
                if history[-1].get("type") == "function_call_output":
                    assert "1500" in history[-1]["output"]
                    return {"text": "بال کٹوانے کی قیمت 1500 روپے ہے۔", "calls": []}
                if history[-1].get("content") == "In English please":
                    assert any("1500" in x.get("content", "") for x in history)
                    return {"text": "A haircut is PKR 1,500.", "calls": []}
                return {
                    "calls": [
                        {
                            "name": "salon_information",
                            "type": "function_call",
                            "call_id": "one",
                            "arguments": "{}",
                        }
                    ],
                    "text": "",
                }

        with (
            patch("app.agent.chat_adapter", return_value=Adapter()),
            patch("app.agent.configured", return_value=True),
        ):
            a = self.assert_result(
                self.client.post(
                    self.base + "/chat",
                    json={"text": "Haircut kitne ka hai؟", "request_id": str(uuid4())},
                )
            )
            b = self.assert_result(
                self.client.post(
                    self.base + "/chat",
                    json={
                        "text": "In English please",
                        "session": a["session"],
                        "request_id": str(uuid4()),
                    },
                )
            )
            self.assertIn("1,500", b["reply"])


    def test_chat_confirmation_binds_review_and_recovers_retry(self):
        selection = self.select("10:00")
        selected = {}

        class Adapter:
            def turn(_, model, instructions, history, tools):
                if history[-1].get("type") == "function_call_output":
                    if history[-1]["call_id"] == "search":
                        result = json.loads(history[-1]["output"])
                        slot = result["slots"][0]
                        self.assertEqual(slot["starts"], selection["starts"])
                        selected["slot_id"] = slot["slot_id"]
                        return {"text":"10:00 is available.", "calls":[]}
                    return {"text":"Please confirm the reviewed appointment.","calls":[]}
                if history[-1]["content"] == "Is 10:00 available?":
                    args = dict(branch="main", service="cut", staff="a", day=self.day.isoformat(), from_time="10:00")
                    return {"text":"","calls":[{"name":"availability","type":"function_call","call_id":"search","arguments":json.dumps(args)}]}
                self.assertIn(selected["slot_id"], instructions)
                args = {**selected, **{k: selection[k] for k in ("name","phone","email")}}
                return {"text":"","calls":[{"name":"prepare_booking","type":"function_call","call_id":"review","arguments":json.dumps(args)}]}

        with patch("app.agent.chat_adapter",return_value=Adapter()), patch("app.agent.configured",return_value=True):
            search=self.assert_result(self.client.post(self.base+"/chat",json={"text":"Is 10:00 available?","request_id":str(uuid4())}))
            first=self.assert_result(self.client.post(self.base+"/chat",json={"session":search["session"],"text":"g book kar dea","request_id":str(uuid4())}))
            self.assertEqual(first["review"]["summary"]["local"][11:16], "10:00")
            resumed = self.assert_result(self.client.post(self.base+"/chat/resume", json={"session": first["session"]}))
            self.assertEqual(resumed["review"], first["review"])
            self.assertNotIn("quote", resumed["review"])
            self.assertEqual(self.client.post(self.base+"/chat/resume", json={"session": first["session"], "preview": True}).status_code, 410)
            message={"text":"جی ہاں","request_id":str(uuid4()),"session":first["session"],"approval_id":str(uuid4())}
            self.assertEqual(self.client.post(self.base+"/chat",json=message).status_code,409)
            message["approval_id"]=first["review"]["approval_id"]
            message["text"]="g book kar dea"
            booked=self.assert_result(self.client.post(self.base+"/chat",json=message))
            self.assertEqual(booked["outcome"]["status"],"confirmed")
            self.assertEqual(booked,self.assert_result(self.client.post(self.base+"/chat",json=message)))
            resumed = self.assert_result(self.client.post(self.base+"/chat/resume", json={"session": first["session"]}))
            self.assertIsNone(resumed["review"])
            self.assertIn(booked["outcome"]["reference"], resumed["messages"][-1]["content"])

    def test_demo_seed_and_afternoon_availability(self):
        from app import seed
        from app.agent import tool
        from app.booking import catalog

        tenant = uuid4()
        slug = "demo-" + tenant.hex
        with patch.object(seed, "SLUG", slug), patch.object(seed, "TENANT", tenant), db() as c:
            self.assertTrue(seed.seed(c, slug+"@example.org", "demo-test-password"))
            self.assertFalse(seed.seed(c, slug+"@example.org", "another-password"))
            row, cfg = catalog(c, slug)
            self.assertEqual(len(cfg.services), 3)
            self.assertEqual(c.execute("SELECT count(*) AS n FROM appointments WHERE salon=%s", (tenant,)).fetchone()["n"], 1)
            self.assertFalse(c.execute("SELECT 1 FROM outbox WHERE salon=%s AND state='waiting'", (tenant,)).fetchone())
            offers = []
            search = dict(branch="main", service="colour", staff="sana", weekday=self.day.strftime("%A"), from_time="16:00")
            result, _ = tool(c, row, cfg, "availability", search, "chat", offers)
            self.assertEqual(result["day"], self.day.isoformat())
            self.assertEqual(result["slots"][0]["local"][11:16], "16:00")
            from fastapi import HTTPException
            with self.assertRaises(HTTPException) as mismatch:
                tool(c, row, cfg, "availability", {**search, "day":self.day+timedelta(days=1)}, "chat", offers)
            self.assertIn("Clarify", mismatch.exception.detail)
            choice = result["slots"][0]
            contact = dict(name="Demo guest", phone="+12025550123", slot_id=choice["slot_id"])
            with self.assertRaises(HTTPException) as unknown:
                tool(c, row, cfg, "prepare_booking", contact, "chat", [])
            self.assertEqual(unknown.exception.status_code, 422)
            _, pending = tool(c, row, cfg, "prepare_booking", contact, "chat", offers)
            from app.agent import approve
            saved = approve(c, row, cfg, pending, "chat")
            self.assertEqual(saved["summary"]["local"], choice["local"])
            with self.assertRaises(HTTPException) as taken:
                tool(c, row, cfg, "prepare_booking", contact, "chat", offers)
            self.assertEqual(taken.exception.status_code, 409)

    def test_private_sources_and_unverifiable_calendar(self):
        content=b"id,name,branches,calendar_id\nq,Staff Q,main,\n"
        self.assert_result(self.client.post("/api/admin/import/staff",files={"file":("staff.csv",content,"text/csv")}))
        source=self.client.get("/api/admin/uploads").json()[0]
        self.assertEqual(self.client.get("/api/admin/uploads/"+source["id"]).content,content)
        with TestClientWithoutLifespan() as anon:
            self.assertEqual(anon.get("/api/admin/uploads/"+source["id"]).status_code,401)
        d=self.client.get("/api/admin").json()
        d["draft"]["staff"][0]["calendar_id"]="unprovisioned"
        self.assert_result(self.client.put("/api/admin/catalog",json={"revision":d["revision"],"draft":d["draft"]}))
        try:
            r=self.client.get(self.base+"/slots",params={"branch":"main","service":"cut","staff":"a","day":self.day.isoformat()})
            self.assertEqual(r.status_code,503)
        finally:
            d=self.client.get("/api/admin").json()
            d["draft"]["staff"][0]["calendar_id"]=""
            self.assert_result(self.client.put("/api/admin/catalog",json={"revision":d["revision"],"draft":d["draft"]}))

    def test_verified_webhook_deduplication(self):
        msgid="wamid."+uuid4().hex
        raw=json.dumps({"entry":[{"changes":[{"value":{"metadata":{"phone_number_id":"verified-id"},"messages":[
            {"type":"text","id":msgid,"from":"923001234567","timestamp":"1800000000","text":{"body":"Salam"}}]}}]}]}).encode()
        with patch.dict(os.environ,{"META_APP_SECRET":"test-provider-secret","CHANNEL_ROUTES":json.dumps({self.slug:{"whatsapp_id":"verified-id"}})}):
            self.assertEqual(self.client.post("/api/hooks/whatsapp",content=raw).status_code,403)
            with db() as c:
                c.execute("UPDATE salons SET live=jsonb_set(live,'{agent,whatsapp}','true') WHERE id=%s",(self.tenant,))
            signature="sha256="+hmac.new(b"test-provider-secret",raw,"sha256").hexdigest()
            for _ in range(2):
                self.assert_result(self.client.post("/api/hooks/whatsapp",content=raw,headers={"X-Hub-Signature-256":signature}))
            with db() as c:
                count=c.execute("SELECT count(*) AS n FROM channel_messages WHERE id=%s AND salon=%s",(msgid,self.tenant)).fetchone()["n"]
            self.assertEqual(count,1)


    def test_voice_pilot_is_private_and_approval_is_salon_scoped(self):
        from app.gemini_live import record_pilot
        from app.providers import gemini_voice_route

        with patch.dict(os.environ, {"BROWSER_VOICE_PROVIDER":"gemini","GEMINI_API_KEY":"test-only"}):
            self.assertFalse(self.client.get(self.base).json()["agent"]["browser_voice"])
            self.assertTrue(self.client.get(self.base+"?preview=true").json()["agent"]["browser_voice"])
            self.assertEqual(self.client.post("/api/admin/voice/approve").status_code,409)
            with TestClientWithoutLifespan() as anon:
                self.assertEqual(anon.post("/api/admin/voice/approve").status_code,401)
                self.assertEqual(anon.get(self.base+"?preview=true").status_code,401)
            record_pilot(self.slug,gemini_voice_route("marin"))
            self.assert_result(self.client.post("/api/admin/voice/approve"))
            self.assertTrue(self.client.get(self.base).json()["agent"]["browser_voice"])
            with patch.dict(os.environ,{"GEMINI_VOICE_MODEL":"another-model"}):
                self.assertFalse(self.client.get(self.base).json()["agent"]["browser_voice"])


class TestClientWithoutLifespan:
    def __enter__(self):
        self.client = TestClient(app)
        return self.client

    def __exit__(self, *args):
        self.client.close()


if __name__ == "__main__":
    unittest.main()
