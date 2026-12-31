"""One message split into the parts the owner approves. The model's replies are scripted; code checks them."""
from datetime import date
import os
from types import SimpleNamespace

import psycopg
import pytest

from enterlogue import assist
from tests.groq_stub import stub_groq

pytestmark = pytest.mark.anyio
WORDS = ("Aslam ko 2 bottle doodh becha 150 rupay each, sab udhaar. Danish ne 5,000 diye, number 0300 1234567 hai, "
         "baqi jumme ko dega. Bijli bill 25 sau")


def person(name, terms=(), role="customer", phone="", address=""):
    return {"name": name, "terms": list(terms), "role": role, "phone": phone, "address": address}


def reply(**parts):
    return {"people": [], "trades": [], "payments": [], "expenses": [], "followups": [], "unclear": [], **parts}


FULL = reply(
    people=[person("Aslam", ["اسلم"]), person("Danish", ["Danish", "دانش"], phone="0300 1234567")],
    trades=[{"words": "aslam ko 2 bottle  doodh becha 150 rupay each, sab udhaar", "person": 1}],
    payments=[{"person": 2, "rupees": "5000", "amount_words": "5,000", "tender": ""}],
    expenses=[{"category": "utilities", "rupees": "2500", "amount_words": "25 sau", "tender": "", "note": "Bijli bill"}],
    followups=[{"person": 2, "kind": "promise", "note": "Baqi dega",
                "due": {"kind": "weekday", "number": 5, "month": 0, "words": "jumme ko"}}])


async def test_a_message_becomes_parts_and_nothing_is_posted(client, monkeypatch):
    calls = stub_groq(monkeypatch, FULL)
    before = (await client.get("/api/summary")).json()
    response = await client.post("/api/assist", json={"text": WORDS})
    assert response.status_code == 200, response.text
    parts = response.json()
    aslam, danish = parts["people"]
    assert aslam["party_id"] and danish["party_id"] is None and danish["choices"] == []
    assert (danish["phone"], danish["aliases"]) == ("+923001234567", ["دانش"])
    assert parts["trades"] == [{"words": "Aslam ko 2 bottle doodh becha 150 rupay each, sab udhaar", "person": 0}]
    assert parts["payments"] == [{"person": 1, "tender": None, "amount_paisa": 500000, "offered_paisa": None,
                                  "amount_words": "5,000"}]
    # "25 sau" does not hold the digits 2500, so the amount is offered and not filled in.
    assert (parts["expenses"][0]["amount_paisa"], parts["expenses"][0]["offered_paisa"]) == (None, 250000)
    assert date.fromisoformat(parts["followups"][0]["due_date"]).isoweekday() == 5
    assert (await client.get("/api/summary")).json() == before
    assert [call["model"] for call in calls] == ["openai/gpt-oss-120b"]
    assert "PKR" not in calls[0]["messages"][1]["content"]  # the words alone are sent
    with psycopg.connect(os.environ["ENTERLOGUE_MIGRATOR_DSN"]) as conn:
        assert conn.execute("SELECT status, input_text FROM interpretations WHERE workflow = 'assist'"
                            " ORDER BY created_at DESC LIMIT 1").fetchone() == ("ok", WORDS)


@pytest.mark.parametrize("bad", [
    reply(people=[person("Aslam")], trades=[{"words": "Aslam ko 3 bottle doodh becha", "person": 1}]),
    reply(trades=[{"words": "Bijli bill 25 sau", "person": 1}]),
    reply(people=[person(" ")]),
    {"people": []}])
async def test_a_reading_that_does_not_match_the_words_is_refused(client, monkeypatch, bad):
    stub_groq(monkeypatch, bad)
    response = await client.post("/api/assist", json={"text": WORDS})
    assert response.status_code == 502 and "Your words are kept" in response.text


async def test_a_known_name_outranks_the_role_the_model_read(client, monkeypatch):
    stub_groq(monkeypatch, reply(people=[person("Aslam", role="supplier"), person("Naveed", role="supplier")]))
    aslam, naveed = (await client.post("/api/assist", json={"text": "Aslam bought milk. Naveed"})).json()["people"]
    assert aslam["role"] == "customer" and aslam["party_id"]
    assert naveed["role"] == "supplier" and naveed["party_id"] is None


async def test_money_paid_within_a_sale_is_not_also_a_payment(client, monkeypatch):
    stub_groq(monkeypatch, reply(
        people=[person("Aslam")], trades=[{"words": "Aslam ko doodh becha, 500 cash", "person": 1}],
        payments=[{"person": 1, "rupees": digits, "amount_words": digits, "tender": "cash"}
                  for digits in ("500", "700")]))
    text = "Aslam ko doodh becha, 500 cash. Purane 700 bhi diye"
    parts = (await client.post("/api/assist", json={"text": text})).json()
    assert [payment["amount_paisa"] for payment in parts["payments"]] == [70000]


async def test_a_sale_to_him_takes_the_person_the_message_named(client, monkeypatch):
    reading = {"kind": {"value": "sale", "source": "diye"}, "lines": [], "party": None, "party_terms": [],
               "paid_paisa": None, "discount_paisa": None, "issues": []}
    stub_groq(monkeypatch, reading)
    parties = (await client.get("/api/catalog")).json()["parties"]
    aslam = next(p["id"] for p in parties if p["name"] == "Aslam")
    made = await client.post("/api/drafts", json={"text": "usko doodh diye", "party_id": aslam})
    assert made.status_code == 201 and made.json()["payload"]["party_id"] == aslam
    made = await client.post("/api/drafts", json={"text": "usko doodh diye"})
    assert made.json()["payload"]["party_id"] is None


async def test_a_phone_number_not_said_is_left_out(client, monkeypatch):
    stub_groq(monkeypatch, reply(people=[person("Danish", phone="0300 7654321")]))
    danish = (await client.post("/api/assist", json={"text": WORDS})).json()["people"][0]
    assert danish["phone"] is None and "does not match" in danish["phone_note"]


@pytest.mark.parametrize("rupees, words, text, filled, offered", [
    ("5000", "5000 rupay", "diye 5000 rupay cash", 500000, None),
    ("5000", "۵۰۰۰", "اسلم نے ۵۰۰۰ دیے", 500000, None),
    ("120000", "1,20,000", "1,20,000 diye", 12000000, None),
    ("99.50", "99.5", "99.5 diye", 9950, None),
    ("5000", "paanch hazaar", "paanch hazaar diye", None, 500000),
    ("5000", "5 hazaar", "5 hazaar diye", None, 500000),
    ("5000", "5000", "paanch hazaar diye", None, 500000),       # digits the message does not hold
    ("0", "0", "0 diye", None, None), ("lots", "bohat", "bohat diye", None, None)])
def test_only_an_amount_written_in_digits_is_filled(rupees, words, text, filled, offered):
    made = assist._amount(rupees, words, text)
    assert (made["amount_paisa"], made["offered_paisa"]) == (filled, offered)


@pytest.mark.parametrize("kind, number, month, day", [
    ("days", 0, 0, "2026-12-31"), ("days", 1, 0, "2027-01-01"), ("days", 900, 0, None),
    ("weekday", 4, 0, "2027-01-07"), ("weekday", 5, 0, "2027-01-01"), ("weekday", 3, 0, "2027-01-06"),
    ("date", 10, 0, "2027-01-10"), ("date", 31, 12, "2026-12-31"), ("date", 5, 2, "2027-02-05"),
    ("date", 31, 2, None), ("none", 0, 0, None)])
def test_deadlines_become_dates(kind, number, month, day):
    due = SimpleNamespace(kind=kind, number=number, month=month)  # Thursday 31 December 2026
    assert assist._due_date(due, date(2026, 12, 31)) == (day and date.fromisoformat(day))
