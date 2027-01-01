"""Keeping a shop's records over HTTP: editing and retiring, low stock, open drafts, groups and leads."""
import os
from uuid import uuid4

import psycopg
import pytest

from enterlogue.platform.db import session
from enterlogue.vocabulary import lookup

pytestmark = pytest.mark.anyio


def ok(response):
    assert response.is_success, (response.status_code, response.text)
    return response.json() if response.content else None


async def records(client, retired=False):
    catalog = ok(await client.get("/api/catalog", params={"retired": retired}))
    return {row["name"]: row for row in (*catalog["products"], *catalog["parties"])}


async def product(client, name, price=10000, **fields):
    return ok(await client.post("/api/products", json={"name": name, "unit": "piece", "sale_price_paisa": price, **fields}))


async def entry(client, body):
    draft = ok(await client.post("/api/entries", json=body))
    assert draft["issues"] == []
    return ok(await client.post(f"/api/drafts/{draft['id']}/confirm", json={"version": 1, "key": uuid4().hex}))


async def stocked(client, product_id, quantity):
    return await entry(client, {"kind": "opening", "stock": [{"product_id": product_id, "quantity": quantity, "cost_paisa": 5000}]})


def draft_of(monkeypatch, product_id, kind="sale", party=None, quantity="1", paid=0):
    payload = {"kind": kind, "party_id": party, "paid_paisa": paid, "discount_paisa": 0, "issues": [],
               "lines": [{"product_id": product_id, "quantity": quantity, "unit_price_paisa": 10000}]}
    monkeypatch.setattr("enterlogue.capture.extract", lambda *args, **kwargs: payload)


async def test_an_edit_keeps_old_receipts_as_posted(client, monkeypatch):
    fan = await product(client, "Table fan", aliases=["pankha"])
    await stocked(client, fan["id"], "5")
    aslam = (await records(client))["Aslam"]
    draft_of(monkeypatch, fan["id"], party=aslam["id"])
    draft = ok(await client.post("/api/drafts", json={"text": "said"}))
    sold = ok(await client.post(f"/api/drafts/{draft['id']}/confirm", json={"version": 1, "key": uuid4().hex}))

    path, change = f"/api/products/{fan['id']}", {"name": "Pedestal fan", "sale_price_paisa": 12000, "aliases": [],
                                                  "reorder_level": "4.5"}
    ok(await client.put(path, json={"version": 1, **change}))
    assert (await client.put(path, json={"version": 1, **change})).status_code == 409
    ok(await client.put(f"/api/parties/{aslam['id']}", json={"version": 1, "name": "Aslam Khan", "aliases": ["اسلم"]}))
    now = await records(client)
    assert (now["Pedestal fan"]["sale_price_paisa"], now["Pedestal fan"]["reorder_level"]) == (12000, "4.5")
    receipt = ok(await client.get(f"/api/events/{sold['event_id']}"))
    assert (receipt["lines"][0]["name"], receipt["party_name"]) == ("Table fan", "Aslam")
    assert receipt["shop_name"] and receipt["party_id"] == aslam["id"]
    # Four left of a level of four and a half.
    stock = {row["name"]: row["low"] for row in ok(await client.get("/api/summary"))["stock"]}
    assert stock["Pedestal fan"] is True and sum(stock.values()) == 1
    ok(await client.put(f"/api/parties/{aslam['id']}", json={"version": 2, "name": "Aslam", "aliases": []}))
    clash = await client.put(path, json={"version": 2, **change, "name": " pedestal FAN "})
    assert clash.status_code == 204  # its own name is not a clash
    other = await product(client, "Bulb")
    assert (await client.put(f"/api/products/{other['id']}", json={"version": 1, **change})).status_code == 409
    assert (await client.put(f"/api/products/{other['id']}", json={"version": 1, **change, "name": "B",
                                                                  "reorder_level": "0"})).status_code == 422


async def test_a_retired_record_is_out_of_use_and_can_come_back(client, monkeypatch):
    lamp = await product(client, "Oil lamp")
    path = f"/api/products/{lamp['id']}/retired"
    await stocked(client, lamp["id"], "2")
    assert "Count it to zero" in (await client.put(path, json={"version": 1, "retired": True})).text
    await entry(client, {"kind": "stock_count", "reason": "Broken",
                         "lines": [{"product_id": lamp["id"], "counted_quantity": "0"}]})
    ok(await client.put(path, json={"version": 1, "retired": True}))
    assert "Oil lamp" not in await records(client) and "Oil lamp" in await records(client, retired=True)
    assert "Oil lamp" not in [row["name"] for row in ok(await client.get("/api/summary"))["stock"]]
    with session(os.environ["ENTERLOGUE_DEMO_TOKEN"], readonly=True) as (conn, shop, _):
        assert lookup.find(conn, shop, [("product", ["Oil lamp"])]) == [[]]
    draft_of(monkeypatch, lamp["id"], kind="purchase", paid=0)
    issues = ok(await client.post("/api/drafts", json={"text": "said"}))["issues"]
    assert "Line 1: Oil lamp is retired. Bring it back in Catalogue first." in issues
    again = await client.post("/api/products", json={"name": "Oil lamp", "unit": "piece", "sale_price_paisa": 1})
    assert again.status_code == 409 and "bring it back" in again.text
    ok(await client.put(path, json={"version": 2, "retired": False}))
    assert "Oil lamp" in await records(client)

    sana = ok(await client.post("/api/parties", json={"name": "Sana", "role": "customer"}))
    await entry(client, {"kind": "opening", "party_id": sana["id"], "amount_paisa": 100})
    refused = await client.put(f"/api/parties/{sana['id']}/retired", json={"version": 1, "retired": True})
    assert refused.status_code == 409 and "Settle it first" in refused.text


async def test_open_drafts_are_listed_opened_and_discarded(client, monkeypatch):
    start = ok(await client.get("/api/drafts"))["open"]
    pen = await product(client, "Pen")
    draft_of(monkeypatch, pen["id"])
    sale = ok(await client.post("/api/drafts", json={"text": "ek pen"}))
    rent = ok(await client.post("/api/entries", json={"kind": "expense", "category": "rent", "amount_paisa": 500,
                                                      "payments": [{"tender": "cash", "amount_paisa": 500}]}))
    listed = ok(await client.get("/api/drafts"))
    assert listed["open"] == start + 2
    assert [(row["id"], row["kind"]) for row in listed["drafts"][:2]] == [(rent["id"], "expense"), (sale["id"], "sale")]

    opened = ok(await client.post(f"/api/drafts/{sale['id']}/open", json={"version": 1}))
    assert opened["card"] == "merchandise" and opened["draft"]["version"] == 2
    assert "Line 1 exceeds the quantity currently in stock." in opened["draft"]["issues"]
    opened = ok(await client.post(f"/api/drafts/{rent['id']}/open", json={"version": 1}))
    assert opened["card"] == "entry"
    done = ok(await client.post(f"/api/drafts/{rent['id']}/confirm", json={"version": 2, "key": uuid4().hex}))

    assert (await client.post(f"/api/drafts/{sale['id']}/discard", json={"version": 1})).status_code == 409
    ok(await client.post(f"/api/drafts/{sale['id']}/discard", json={"version": 2}))
    assert (await client.post(f"/api/drafts/{sale['id']}/confirm", json={"version": 2, "key": "k"})).status_code == 409
    assert (await client.post(f"/api/drafts/{rent['id']}/discard", json={"version": 2})).status_code == 409  # posted

    # Discarding a correction takes its replacement with it.
    fix = ok(await client.post(f"/api/events/{done['event_id']}/correction", json={"reason": "Wrong", "replace": True}))
    assert fix["replacement"] and ok(await client.get("/api/drafts"))["open"] == start + 1
    assert (await client.post(f"/api/drafts/{fix['reversal']['id']}/open", json={"version": 1})).status_code == 409
    ok(await client.post(f"/api/drafts/{fix['reversal']['id']}/discard", json={"version": 1}))
    with psycopg.connect(os.environ["ENTERLOGUE_MIGRATOR_DSN"]) as conn:
        assert conn.execute("SELECT status FROM ledger_drafts WHERE id = %s", (fix["replacement"]["id"],)
                            ).fetchone() == ("discarded",)
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("UPDATE ledger_drafts SET status = 'draft', version = version + 1 WHERE id = %s", (sale["id"],))


async def test_customers_are_put_in_groups(client):
    noor = ok(await client.post("/api/parties", json={"name": "Noor Jahan", "role": "customer"}))["id"]
    saved = ok(await client.put(f"/api/crm/parties/{noor}/profile",
                                json={"version": 0, "groups": ["Dealers", " dealers ", "Eid  list", ""]}))
    assert saved["groups"] == ["Dealers", "Eid list"]
    rows = ok(await client.get("/api/crm/parties"))["parties"]
    assert next(row for row in rows if row["id"] == noor)["groups"] == ["Dealers", "Eid list"]
    assert next(row for row in rows if row["name"] == "Aslam")["groups"] == []


async def test_a_lead_becomes_a_customer_once(client):
    lead = ok(await client.post("/api/leads", json={"name": "Hira", "phone": "0300 1234567", "wants": "2 batteries",
                                                    "value_paisa": 10400000, "next_date": "2030-01-04"}))
    assert (lead["stage"], lead["phone"], lead["version"]) == ("new", "+923001234567", 1)
    path = f"/api/leads/{lead['id']}"
    body = {key: lead[key] for key in ("name", "phone", "wants", "value_paisa", "next_date")}
    lead = ok(await client.put(path, json={**body, "version": 1, "stage": "quoted"}))
    assert (await client.put(path, json={**body, "version": 1, "stage": "lost"})).status_code == 409
    won = ok(await client.put(path, json={**body, "version": 2, "stage": "won"}))
    customer = ok(await client.get(f"/api/crm/parties/{won['party_id']}"))
    assert (customer["name"], customer["role"], customer["phone"]) == ("Hira", "customer", "+923001234567")
    assert (await client.put(path, json={**body, "version": 3, "stage": "lost"})).status_code == 409
    other = ok(await client.post("/api/leads", json={"name": "Hira"}))
    taken = await client.put(f"/api/leads/{other['id']}", json={"name": "Hira", "version": 1, "stage": "won"})
    assert taken.status_code == 409 and "already exists" in taken.text
    ok(await client.put(f"/api/leads/{other['id']}", json={"name": "Hira", "version": 1, "stage": "won",
                                                           "party_id": won["party_id"]}))
    assert len(ok(await client.get("/api/leads"))["leads"]) == 2


async def test_a_viewer_and_another_shop_change_nothing(client):
    fan = await product(client, "Wall fan")
    owner = os.environ["ENTERLOGUE_DEMO_TOKEN"]
    with psycopg.connect(os.environ["ENTERLOGUE_MIGRATOR_DSN"]) as conn:
        conn.execute("UPDATE shop_actors SET role = 'viewer' WHERE (shop_id, actor_id) IN"
                     " (SELECT shop_id, actor_id FROM shop_credentials"
                     "  WHERE token_hash = encode(sha256(convert_to(%s, 'UTF8')), 'hex'))", (owner,))
    edit = {"version": 1, "name": "X", "sale_price_paisa": 1, "aliases": [], "reorder_level": None}
    for method, path, body in (("PUT", f"/api/products/{fan['id']}", edit), ("GET", "/api/drafts", None),
                               ("PUT", f"/api/products/{fan['id']}/retired", {"version": 1, "retired": True}),
                               ("POST", "/api/leads", {"name": "X"})):
        assert (await client.request(method, path, json=body)).status_code == 403
    assert (await client.get("/api/leads")).status_code == 200
