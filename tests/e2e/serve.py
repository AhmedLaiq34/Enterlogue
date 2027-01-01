"""The real API on a throwaway database, with Groq replaced by recorded replies (browser tests).

It never calls Groq. A sentence or number phrase missing from tests/replies.json is answered with a
server error, so a test cannot pass on an invented model reply. The review call is not recorded: it is
answered by tests.groq_stub.agree, which raises no objection. The throwaway database is dropped on
shutdown.
"""
import hashlib
import os
from pathlib import Path
import signal
import tempfile
from uuid import uuid4

import httpx
import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import uvicorn

from tests.ask.scripted import _default_reply, _json_reply, _message, _tool_call
from tests.groq_stub import URL, agree, chat_response, recorded_replies, role_of

DSN_NAMES = ("ENTERLOGUE_MIGRATOR_DSN", "ENTERLOGUE_WRITER_DSN", "ENTERLOGUE_READER_DSN")
REPLIES = recorded_replies()


ASLAM = [("find_records", {"kind": "party", "search_words": ["Aslam"]}), ("balance", {"party": "r1"}),
         ("finish", {"status": "answered", "figures": ["f1"]})]


SPOKEN = {  # written, not recorded: the parts of the message in apps/web/e2e/customers.spec.mjs
    "people": [{"name": "Aslam", "terms": ["Aslam"], "role": "customer", "phone": "", "address": ""},
               {"name": "Danish", "terms": ["Danish"], "role": "customer", "phone": "0300 1234567", "address": ""}],
    "trades": [{"words": "Aslam ko 2 bottle doodh becha 150 rupay each, sab udhaar", "person": 1}],
    "payments": [],
    "expenses": [{"category": "rent", "rupees": "200", "amount_words": "200", "tender": "cash", "note": "Kiraya"}],
    "followups": [{"person": 2, "kind": "call", "note": "Call karna",
                   "due": {"kind": "days", "number": 1, "month": 0, "words": "kal"}}],
    "unclear": []}


def scripted_ask(request):
    """The Ask agent, scripted: a question naming Aslam finds him, reads his balance and finishes; any other
    question is refused as unsupported. The reply sentence places every label it is given."""
    if "response_format" in request:
        return _json_reply(_default_reply(request))
    asked = " ".join(m["content"] or "" for m in request["messages"] if m["role"] == "user")
    steps = ASLAM if "Aslam" in asked else [("finish", {"status": "refuse", "refuse_reason": "unsupported"})]
    done = sum(1 for m in request["messages"] if m["role"] == "tool")
    name, arguments = steps[min(done, len(steps) - 1)]
    return _message(None, [_tool_call(done, name, arguments)])


def recorded(url, **kwargs):
    if url == URL and ("tools" in kwargs["json"] or role_of(kwargs["json"]) == "reply"):
        return scripted_ask(kwargs["json"])
    words = kwargs["json"]["messages"][-1]["content"]
    if url == URL and role_of(kwargs["json"]) == "review":
        return chat_response(agree(words))
    if url == URL and role_of(kwargs["json"]) == "assist":
        return chat_response(SPOKEN)
    if url != URL or words not in REPLIES:
        return httpx.Response(500)
    return chat_response(REPLIES[words])


def main():
    from enterlogue.ai import gateway
    from enterlogue.main import app
    from enterlogue.platform import manage

    admin_dsn = os.environ["ENTERLOGUE_MIGRATOR_DSN"]
    database = "enterlogue_e2e_" + uuid4().hex
    storage = tempfile.TemporaryDirectory()
    for name in list(os.environ):
        if name.startswith("ENTERLOGUE_GROQ_"):
            del os.environ[name]
    os.environ.update({
        "GROQ_API_KEY": "recorded-replies-only",  # replaces any real key loaded from .env
        "ENTERLOGUE_GROQ_FREE_PLAN_CONFIRMED": "1",
        "ENTERLOGUE_TRANSCRIPTION_MODE": "disabled",
        "ENTERLOGUE_COOKIE_SECURE": "0",  # the page is plain http here
        "ENTERLOGUE_ALLOWED_ORIGINS": "http://127.0.0.1:3765",
        "ENTERLOGUE_GATEWAY_DB": str(Path(storage.name) / "gateway.sqlite3"),
        "ENTERLOGUE_CONTINUATION_KEY_FILE": str(Path(storage.name) / "continuation.key"),
    })
    gateway.httpx.post = recorded

    @app.post("/api/e2e/shop")  # exists only in this test server
    async def new_shop():
        """A fresh seeded shop for one test, with an owner token and a viewer token."""
        owner, viewer, shop, viewer_id = uuid4().hex, uuid4().hex, uuid4(), uuid4()
        os.environ["ENTERLOGUE_DEMO_TOKEN"] = owner
        # A fresh quota store too: a failed call holds its whole reservation for a minute.
        os.environ["ENTERLOGUE_GATEWAY_DB"] = str(Path(storage.name) / f"gateway-{shop}.sqlite3")
        with psycopg.connect(os.environ["ENTERLOGUE_MIGRATOR_DSN"]) as conn:
            manage.seed(conn, shop, uuid4(), "Browser test shop")
            conn.execute("INSERT INTO shop_actors VALUES (%s, %s, 'viewer')", (shop, viewer_id))
            conn.execute("INSERT INTO shop_credentials (token_hash, shop_id, actor_id) VALUES (%s, %s, %s)",
                         (hashlib.sha256(viewer.encode()).hexdigest(), shop, viewer_id))
        return {"owner": owner, "viewer": viewer}

    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(database)))
        try:
            for name in DSN_NAMES:
                os.environ[name] = make_conninfo(os.environ[name], dbname=database)
            with psycopg.connect(os.environ[DSN_NAMES[0]]) as conn:
                manage.migrate(conn)
            # uvicorn re-raises the stop signal after shutting down; ignore it so cleanup runs.
            signal.signal(signal.SIGTERM, lambda *_: None)
            uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("E2E_API_PORT", "8765")),
                        log_level="warning")
        finally:
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(database)))
            storage.cleanup()


if __name__ == "__main__":
    main()
