"""Customer records over HTTP: details, how late each balance is, follow-ups, reminders and the credit warning."""
from datetime import datetime, timedelta
import hashlib
import os
from urllib.parse import parse_qs, urlparse
from uuid import uuid4
from zoneinfo import ZoneInfo

import psycopg
import pytest

from enterlogue import crm
from enterlogue.errors import Problem
from enterlogue.platform import pitch
from enterlogue.platform.db import session

pytestmark = pytest.mark.anyio
TODAY = datetime.now(ZoneInfo("Asia/Karachi")).date()


def ok(response):
    assert response.is_success, (response.status_code, response.text)
    return response.json()


async def party(client, name="Aslam"):
    return next(p["id"] for p in ok(await client.get("/api/catalog"))["parties"] if p["name"] == name)


async def owes(client, party_id, paisa, days_ago=0):
    """An opening debt, dated back in the throwaway database as the pitch records are."""
    draft = ok(await client.post("/api/entries", json={"kind": "opening", "party_id": party_id, "amount_paisa": paisa}))
    assert draft["issues"] == []
    done = ok(await client.post(f"/api/drafts/{draft['id']}/confirm", json={"version": 1, "key": uuid4().hex}))
    with psycopg.connect(os.environ["ENTERLOGUE_MIGRATOR_DSN"]) as conn:
        conn.execute("UPDATE ledger_events SET business_date = %s WHERE id = %s",
                     (TODAY - timedelta(days=days_ago), done["event_id"]))


async def test_details_are_saved_by_version(client):
    aslam = await party(client)
    path = f"/api/crm/parties/{aslam}/profile"
    saved = ok(await client.put(path, json={"version": 0, "phone": "0300 1234567", "address": " Saddar ",
                                            "payment_days": 30, "credit_limit_paisa": 500000}))
    assert (saved["phone"], saved["address"], saved["version"]) == ("+923001234567", "Saddar", 1)
    assert (await client.put(path, json={"version": 0, "notes": "late"})).status_code == 409
    revised = ok(await client.put(path, json={"version": 1, "notes": "Calls after five"}))
    assert (revised["phone"], revised["notes"], revised["version"]) == (None, "Calls after five", 2)
    assert (await client.put(path, json={"version": 2, "phone": "12"})).status_code == 422
    assert (await client.put(f"/api/crm/parties/{uuid4()}/profile", json={"version": 0})).status_code == 404


@pytest.mark.parametrize("typed, stored", [
    ("0300 1234567", "+923001234567"), ("+92 300-1234567", "+923001234567"), ("0092 300 1234567", "+923001234567"),
    ("300 1234567", "+923001234567"), ("۰۳۰۰ ۱۲۳۴۵۶۷", "+923001234567"), ("+44 20 7946 0000", "+442079460000"),
    ("  ", None), (None, None)])
def test_phone_numbers_take_one_form(typed, stored):
    assert crm.phone_number(typed) == stored


@pytest.mark.parametrize("typed", ["0300 123", "call him", "+92 300 123"])
def test_an_unusable_phone_number_is_refused(typed):
    with pytest.raises(Problem):
        crm.phone_number(typed)


@pytest.mark.parametrize("days_ago, bucket", [(15, "not_due_paisa"), (16, "days_1_30_paisa"), (45, "days_1_30_paisa"),
                                              (46, "days_31_60_paisa"), (75, "days_31_60_paisa"),
                                              (76, "days_over_60_paisa")])
async def test_a_bill_ages_from_its_due_date(client, days_ago, bucket):
    aslam = await party(client)
    await owes(client, aslam, 40000, days_ago)
    row = next(p for p in ok(await client.get("/api/crm/parties"))["parties"] if p["id"] == aslam)
    assert row[bucket] == row["balance_paisa"] == 40000
    assert sum(row[name] for name in crm.BUCKETS) == 40000
    assert row["days_late"] == max(0, days_ago - 15)
    assert row["oldest_bill_date"] == str(TODAY - timedelta(days=days_ago))
    ok(await client.put(f"/api/crm/parties/{aslam}/profile", json={"version": 0, "payment_days": 90}))
    assert ok(await client.get(f"/api/crm/parties/{aslam}"))["not_due_paisa"] == 40000


async def test_a_payment_leaves_only_the_rest_overdue(client):
    aslam = await party(client)
    await owes(client, aslam, 40000, 50)
    paid = ok(await client.post("/api/settlements", json={"party_id": aslam, "amount_paisa": 15000}))
    ok(await client.post(f"/api/drafts/{paid['id']}/confirm", json={"version": 1, "key": "part"}))
    overview = ok(await client.get("/api/crm/parties"))
    assert overview["totals"]["days_31_60_paisa"] == overview["totals"]["overdue_paisa"] == 25000


async def test_followups_are_listed_until_done(client):
    aslam = await party(client)
    body = {"party_id": aslam, "kind": "promise", "note": "Pays on Friday", "due_date": str(TODAY)}
    made = ok(await client.post("/api/crm/followups", json=body))
    assert (made["name"], made["due_date"], made["done"]) == ("Aslam", str(TODAY), False)
    assert [f["id"] for f in ok(await client.get("/api/crm/parties"))["followups"]] == [made["id"]]
    for _ in range(2):
        assert ok(await client.post(f"/api/crm/followups/{made['id']}/done"))["done"]
    assert ok(await client.get("/api/crm/parties"))["followups"] == []
    assert len(ok(await client.get(f"/api/crm/parties/{aslam}"))["followups"]) == 1
    assert (await client.post("/api/crm/followups", json={"party_id": aslam, "kind": "note"})).status_code == 422
    assert (await client.post(f"/api/crm/followups/{uuid4()}/done")).status_code == 404


async def test_a_reminder_states_the_ledger_balance_and_opens_whatsapp(client):
    aslam = await party(client)
    path = f"/api/crm/parties/{aslam}/reminder"
    assert (await client.get(path)).status_code == 409  # owes nothing
    await owes(client, aslam, 4500050, 20)
    assert ok(await client.get(path))["url"] is None  # no number yet
    ok(await client.put(f"/api/crm/parties/{aslam}/profile", json={"version": 0, "phone": "0300 1234567"}))
    for language in ("roman_urdu", "urdu", "english"):
        made = ok(await client.get(path, params={"language": language}))
        assert made["text"].count("PKR 45,000.50") == 2 and "HTTP acceptance fixture" in made["text"]
        link = urlparse(made["url"])
        assert (link.netloc, link.path) == ("wa.me", "/923001234567")
        assert parse_qs(link.query)["text"] == [made["text"]]
    noor = await party(client, "Noor")
    assert (await client.get(f"/api/crm/parties/{noor}/reminder")).status_code == 422


async def test_a_sale_over_the_credit_limit_warns_and_still_posts(client, recorded):
    aslam = await party(client)
    words = "Bought 10 bottles of milk from Noor at PKR 100 each on credit"
    bought = ok(await client.post("/api/drafts", json={"text": words}))
    bought = ok(await client.put(f"/api/drafts/{bought['id']}", json={
        "version": 1, "payload": {**bought["payload"], "issues": []}}))
    assert bought["warnings"] == []
    ok(await client.post(f"/api/drafts/{bought['id']}/confirm", json={"version": 2, "key": "stock"}))
    ok(await client.put(f"/api/crm/parties/{aslam}/profile", json={"version": 0, "credit_limit_paisa": 20000}))
    sale = ok(await client.post("/api/drafts", json={
        "text": "Aslam ko 2 bottle doodh becha 150 rupay each, sab udhaar"}))
    assert len(sale["warnings"]) == 1 and "PKR 300" in sale["warnings"][0] and "PKR 200" in sale["warnings"][0]
    sale = ok(await client.put(f"/api/drafts/{sale['id']}", json={
        "version": 1, "payload": {**sale["payload"], "issues": []}}))
    assert sale["issues"] == []
    ok(await client.post(f"/api/drafts/{sale['id']}/confirm", json={"version": 2, "key": "over"}))
    assert ok(await client.get(f"/api/crm/parties/{aslam}"))["over_limit"]


async def test_another_shop_and_a_viewer_are_kept_out(client):
    aslam = await party(client)
    ok(await client.put(f"/api/crm/parties/{aslam}/profile", json={"version": 0, "notes": "private"}))
    other, viewer = uuid4().hex, uuid4().hex
    with psycopg.connect(os.environ["ENTERLOGUE_MIGRATOR_DSN"]) as conn:
        shop = conn.execute("SELECT shop_id FROM parties WHERE id = %s", (aslam,)).fetchone()[0]
        stranger, viewer_id = uuid4(), uuid4()
        conn.execute("INSERT INTO shops (id, name) VALUES (%s, 'Other')", (stranger,))
        conn.execute("INSERT INTO shop_actors (shop_id, actor_id, role) VALUES (%s, %s, 'viewer')", (shop, viewer_id))
        for token, where, who in ((other, stranger, uuid4()), (viewer, shop, viewer_id)):
            conn.execute("INSERT INTO shop_credentials (token_hash, shop_id, actor_id) VALUES (%s, %s, %s)",
                         (hashlib.sha256(token.encode()).hexdigest(), where, who))
    headers = {"Authorization": f"Bearer {other}"}
    assert (await client.get(f"/api/crm/parties/{aslam}", headers=headers)).status_code == 404
    assert (await client.put(f"/api/crm/parties/{aslam}/profile", json={"version": 1}, headers=headers)).status_code == 404
    headers = {"Authorization": f"Bearer {viewer}"}
    assert ok(await client.get(f"/api/crm/parties/{aslam}", headers=headers))["notes"] == "private"
    for request in (client.put(f"/api/crm/parties/{aslam}/profile", json={"version": 1}, headers=headers),
                    client.post("/api/crm/followups", json={"party_id": aslam, "kind": "note", "note": "x"},
                                headers=headers),
                    client.get(f"/api/crm/parties/{aslam}/reminder", headers=headers),
                    client.post("/api/assist", json={"text": "hello"}, headers=headers)):
        assert (await request).status_code == 403
    # The database refuses a viewer by itself too, and the reader role has no access to these tables.
    with psycopg.connect(os.environ["ENTERLOGUE_WRITER_DSN"]) as conn:
        conn.execute("SELECT set_config('app.shop_id', %s, true), set_config('app.token_hash', %s, true)",
                     (str(shop), hashlib.sha256(viewer.encode()).hexdigest()))
        assert conn.execute("SELECT count(*) FROM party_profiles").fetchone()[0] == 1
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("INSERT INTO party_followups (shop_id, party_id, kind, note, created_by) "
                         "VALUES (%s, %s, 'note', 'x', %s)", (shop, aslam, viewer_id))
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with session(viewer, readonly=True) as (conn, _, _):
            conn.execute("SELECT phone FROM party_profiles")


async def test_the_pitch_records_are_added_once_and_the_books_balance(client):
    token = os.environ["ENTERLOGUE_DEMO_TOKEN"]
    for said in ("Added", "Nothing was added"):
        with psycopg.connect(os.environ["ENTERLOGUE_MIGRATOR_DSN"]) as conn:
            assert said in pitch.seed(conn, token)
    overview = ok(await client.get("/api/crm/parties"))
    totals = overview["totals"]
    assert all(totals[name] > 0 for name in crm.BUCKETS)  # every age is there to be shown
    assert sum(totals[name] for name in crm.BUCKETS) == totals["balance_paisa"]
    assert totals["balance_paisa"] == ok(await client.get("/api/summary"))["receivable_paisa"]
    for row in overview["parties"]:
        statement = ok(await client.get(f"/api/parties/{row['id']}/statement"))
        assert statement["balance_paisa"] == row["balance_paisa"]
        assert sum(e["outstanding_paisa"] or 0 for e in statement["entries"]) == row["balance_paisa"]
    assert sum(f["due_date"] == str(TODAY) for f in overview["followups"]) == 2
    accounts = ok(await client.get("/api/reports/trial-balance"))
    assert accounts["total_paisa"] == 0


async def test_a_round_reminds_everyone_who_is_late(client):
    for name, days in (("Late One", 40), ("Later Two", 90), ("In Time", 1)):
        made = ok(await client.post("/api/parties", json={"name": name, "role": "customer"}))["id"]
        await owes(client, made, 50000, days_ago=days)
    first = ok(await client.get("/api/crm/reminders"))
    names = [row["name"] for row in first]
    assert names.index("Later Two") < names.index("Late One") and "In Time" not in names
    row = first[names.index("Later Two")]
    assert row["url"] is None and row["last_reminded"] is None and "PKR 500" in row["text"]
    ok(await client.put(f"/api/crm/parties/{row['party_id']}/profile", json={"version": 0, "phone": "0300 1234567"}))
    ok(await client.post("/api/crm/followups", json={"party_id": row["party_id"], "kind": "reminder", "note": "Sent"}))
    row = next(r for r in ok(await client.get("/api/crm/reminders")) if r["name"] == "Later Two")
    assert row["url"].startswith("https://wa.me/923001234567") and row["last_reminded"] == str(TODAY)
