"""One spoken message recorded with one approval: all of it, once, and exactly as it was shown."""
from uuid import uuid4

import pytest

pytestmark = pytest.mark.anyio
GENERIC = "Check the model's interpretation against the original words before saving the review."


def ok(response):
    assert response.is_success, (response.status_code, response.text)
    return response.json()


async def books(client):
    catalog = ok(await client.get("/api/catalog"))
    return (ok(await client.get("/api/summary")), sorted(p["name"] for p in catalog["parties"]),
            ok(await client.get("/api/crm/parties"))["followups"])


async def records(client):
    catalog = ok(await client.get("/api/catalog"))
    return {row["name"]: row["id"] for row in (*catalog["products"], *catalog["parties"])}


def person(name, party_id=None, **fields):
    return {"name": name, "role": "customer", "party_id": party_id, **fields}


async def trade(client, monkeypatch, product, kind, quantity, price, person=None, party_id=None, issues=(GENERIC,)):
    """A sale or purchase as the entry reader leaves it."""
    payload = {"kind": kind, "party_id": party_id, "paid_paisa": 0, "discount_paisa": 0, "issues": list(issues),
               "lines": [{"product_id": product, "quantity": quantity, "unit_price_paisa": price}]}
    monkeypatch.setattr("enterlogue.capture.extract", lambda *args, **kwargs: payload)
    draft = ok(await client.post("/api/drafts", json={"text": "said"}))
    return {"draft_id": draft["id"], "version": draft["version"], "person": person}


def bundle(**parts):
    return {"key": str(uuid4()), **parts}


async def look(client, body):
    return ok(await client.post("/api/assist/preview", json=body))


async def approve(client, body, shown):
    return await client.post("/api/assist/approve", json={"bundle": body, "digest": shown["digest"]})


async def test_one_approval_updates_stock_money_and_customers(client, monkeypatch):
    ids = await records(client)
    milk = next(value for name, value in ids.items() if "milk" in name.lower())
    waiting = "Choose the customer for “Danish” or add a new record in this shop's catalogue."
    body = bundle(
        people=[person("Noor", ids["Noor"], role="supplier"), person("Danish", phone="0300 1234567", aliases=["دانش"])],
        trades=[await trade(client, monkeypatch, milk, "purchase", "10", 10000, person=0),
                await trade(client, monkeypatch, milk, "sale", "4", 15000, person=1, issues=(GENERIC, waiting))],
        payments=[{"person": 1, "amount_paisa": 20000, "tender": "cash"}],
        expenses=[{"category": "utilities", "amount_paisa": 5000, "tender": "cash", "note": "Bijli"}],
        followups=[{"person": 1, "kind": "promise", "note": "Baqi", "due_date": "2030-01-04"}])
    before = await books(client)
    shown = await look(client, body)
    assert shown["ready"], shown["parts"]
    assert await books(client) == before  # looking records nothing
    assert shown["parts"]["people"][1]["new"] and shown["parts"]["trades"][1]["party"] == "Danish"
    moved = {row["account"]: row["after"] - row["before"] for row in shown["changes"]["accounts"]}
    assert moved == {"cash": 15000, "receivable": 40000, "payable": 100000}
    assert [float(row["after"]) - float(row["before"]) for row in shown["changes"]["stock"]] == [6]
    assert [(row["name"], row["after"] - row["before"]) for row in shown["changes"]["parties"]] == [
        ("Danish", 40000), ("Noor", 100000)]

    done = ok(await approve(client, body, shown))
    assert [entry["kind"] for entry in done["entries"]] == ["purchase", "sale", "customer_receipt", "expense"]
    assert not done["repeated"] and [row["name"] for row in done["people"]] == ["Danish"]
    after = await books(client)
    for row in shown["changes"]["accounts"]:
        assert after[0][f"{row['account']}_paisa"] == row["after"]
    assert [row["name"] for row in after[2]] == ["Danish"]
    danish = next(p for p in ok(await client.get("/api/crm/parties"))["parties"] if p["name"] == "Danish")
    assert (danish["phone"], danish["balance_paisa"], danish["aliases"]) == ("+923001234567", 40000, ["دانش"])

    # A lost reply: the same approval again records nothing more and says what was recorded.
    again = ok(await approve(client, body, shown))
    assert again == {**done, "repeated": True} and await books(client) == after
    assert (await client.post("/api/assist/preview", json=body)).status_code == 409


async def test_one_bad_part_stops_everything(client, monkeypatch):
    ids = await records(client)
    milk = next(value for name, value in ids.items() if "milk" in name.lower())
    body = bundle(
        people=[person("Aslam", ids["Aslam"]), person("Sana")],
        trades=[await trade(client, monkeypatch, milk, "sale", "9999", 15000, person=0)],
        expenses=[{"category": "rent", "amount_paisa": None, "tender": None}],
        followups=[{"person": 1, "kind": "call", "due_date": "2030-01-04"}, {"kind": "call", "note": "Kaun?"}])
    before = await books(client)
    shown = await look(client, body)
    assert not shown["ready"]
    assert shown["parts"]["trades"][0]["issues"] == ["Line 1 exceeds the quantity currently in stock."]
    assert shown["parts"]["expenses"][0]["issues"] == ["Enter the amount.", "Choose cash, bank or wallet."]
    assert [bool(row["issues"]) for row in shown["parts"]["followups"]] == [False, True]
    assert (await approve(client, body, shown)).status_code == 422
    assert await books(client) == before

    # Leaving the unclear parts out lets the rest through.
    for part in (body["trades"][0], body["expenses"][0], body["followups"][1]):
        part["skip"] = True
    shown = await look(client, body)
    assert shown["ready"]
    ok(await approve(client, body, shown))
    assert "Sana" in (await books(client))[1]


async def test_a_doubt_the_reader_raised_needs_its_own_tick(client, monkeypatch):
    ids = await records(client)
    milk = next(value for name, value in ids.items() if "milk" in name.lower())
    doubt = "Transaction type: the check read this as a sale. Check it."
    said = await trade(client, monkeypatch, milk, "purchase", "1", 100, person=0, issues=(GENERIC, doubt))
    body = bundle(people=[person("Noor", ids["Noor"], role="supplier")], trades=[said])
    shown = await look(client, body)
    assert (shown["ready"], shown["parts"]["trades"][0]["checks"]) == (False, [doubt])
    said["accepted"] = [doubt]
    assert (await look(client, body))["ready"]


async def test_the_books_moved_after_the_summary(client):
    body = bundle(expenses=[{"category": "rent", "amount_paisa": 100, "tender": "cash"}])
    other = bundle(expenses=[{"category": "fees", "amount_paisa": 100, "tender": "cash"}])
    shown = await look(client, body)
    ok(await approve(client, other, await look(client, other)))
    before = await books(client)
    refused = await approve(client, body, shown)
    assert refused.status_code == 409 and "Nothing was recorded" in refused.text
    assert await books(client) == before
    ok(await approve(client, body, await look(client, body)))


async def test_people_are_settled_before_what_depends_on_them(client, monkeypatch):
    ids = await records(client)
    milk = next(value for name, value in ids.items() if "milk" in name.lower())
    about = {"person": 0, "kind": "call", "note": "Call"}
    undecided = await look(client, bundle(people=[person("Ali", undecided=True)], followups=[about]))
    assert "Choose who" in undecided["parts"]["people"][0]["issues"][0]
    assert undecided["parts"]["followups"][0]["issues"] == ["Settle the person this is about first."]
    taken = await look(client, bundle(people=[person("Aslam")]))
    assert "already exists" in taken["parts"]["people"][0]["issues"][0]
    # The reader found one record and the message another.
    sale = await trade(client, monkeypatch, milk, "purchase", "1", 100, person=0, party_id=ids["Noor"])
    clash = await look(client, bundle(people=[person("Aslam", ids["Aslam"])], trades=[sale]))
    assert "read for someone else" in clash["parts"]["trades"][0]["issues"][0]
    # Leaving out a known person's new phone keeps the parts about them.
    kept = await look(client, bundle(people=[person("Aslam", ids["Aslam"], phone="0300 1234567", skip=True)],
                                     followups=[about]))
    assert kept["ready"] and not (await look(client, bundle()))["ready"]


async def test_another_shop_and_a_missing_person_are_refused(client):
    body = bundle(people=[person("Someone", str(uuid4()))], payments=[{"person": 5, "amount_paisa": 1, "tender": "cash"}])
    parts = (await look(client, body))["parts"]
    assert parts["people"][0]["issues"] == ["Customer or supplier not found."]
    assert "not in the message" in parts["payments"][0]["issues"][0]
    assert (await client.post("/api/assist/approve", json={"bundle": body, "digest": "0" * 64})).status_code == 409
