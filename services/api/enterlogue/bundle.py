"""Everything one message said, recorded together or not at all.

`preview` does the real work in the database and takes it back, so what the owner reads is what the ledger will do.
`approve` does the same work again and keeps it only when every part is clear and every figure is the one shown.
"""
import hashlib
import json
from uuid import UUID, uuid5

from . import crm, ledger
from .capture.guard import GENERIC, about_the_party
from .errors import Problem
from .ledger.balances import TENDERS, lock_shop
from .ledger.drafts import lock_revision
from .platform import catalog

LIMIT = 20  # of each kind of part; api_models holds the same bound
ACCOUNTS = (*TENDERS, "receivable", "payable")


def _made_id(key, shop_id, what, index):
    """The id of a record this approval makes. The same approval always gives the same ids, so a repeat finds them."""
    return str(uuid5(UUID(key), f"{shop_id}:{what}:{index}"))


def _attempt(conn, item, work):
    """One part in its own savepoint: a refusal is shown on that part, and the other parts are still tried."""
    if item["skip"]:
        return {"skipped": True, "issues": []}
    try:
        with conn.transaction():
            return {"issues": [], **work()}
    except Problem as problem:
        return {"issues": [problem.message]}


def _person(conn, shop, actor, key, index, person):
    if person["skip"] and person["party_id"]:  # the new details are left out; the other parts still need the record
        now = crm.profile(conn, shop, person["party_id"])
        return {"skipped": True, "party_id": now["id"], "name": now["name"], "role": now["role"]}
    if person["undecided"]:
        raise Problem(422, f"Choose who “{person['name']}” is.")
    known = person["party_id"] and str(person["party_id"])
    if known is None:
        made = catalog.add_party(conn, shop, {"name": person["name"], "role": person["role"],
                                              "aliases": person["aliases"]}, _made_id(key, shop, "person", index))
        known = made["id"]
    now = crm.profile(conn, shop, known)
    phone, address = crm.phone_number(person["phone"]), (person["address"] or "").strip() or None
    changed = (phone or now["phone"], address or now["address"]) != (now["phone"], now["address"])
    if changed:  # what was not said is kept: the service replaces the whole profile
        crm.save_profile(conn, shop, actor, known, now["version"],
                         {**now, "phone": phone or now["phone"], "address": address or now["address"]})
    return {"party_id": known, "name": now["name"], "role": now["role"], "new": person["party_id"] is None,
            "changed": changed, "phone": phone or now["phone"], "address": address or now["address"],
            "phone_before": now["phone"], "address_before": now["address"]}


def _who(people, index, missing):
    if index is None:
        raise Problem(422, missing)
    if index >= len(people):
        raise Problem(422, "This part names a person who is not in the message.")
    person = people[index]
    if "party_id" not in person:
        raise Problem(422, "Settle the person this is about first.")
    return person


def _trade(conn, shop, actor, key, people, trade):
    _, _, payload = lock_revision(conn, shop, str(trade["draft_id"]), trade["version"],
                                         draft_type="merchandise")
    stored, conflict = payload["issues"], []
    if trade["person"] is not None:
        person = _who(people, trade["person"], "")
        if payload["party_id"] in (None, person["party_id"]):
            payload = {**payload, "party_id": person["party_id"]}
            stored = [issue for issue in stored if not about_the_party(issue)]
        else:
            conflict = [f"Your message says {person['name']}, but this entry was read for someone else. "
                        "Edit it and choose who it was for."]
    # The owner reads the summary beside their own words and approves it: that is the check GENERIC asks for.
    checks = [issue for issue in stored if issue != GENERIC and issue not in trade["accepted"]]
    draft = ledger.edit_draft(conn, shop, actor, str(trade["draft_id"]), trade["version"], {**payload, "issues": checks})
    issues = conflict + [issue for issue in draft["issues"] if issue not in checks]
    if not issues and not checks:
        receipt = ledger.confirm(conn, shop, actor, draft["id"], draft["version"], f"{key}:trade:{draft['id']}")
        due = receipt["due_paisa"]
    else:
        due = draft["due_paisa"]
    names = {str(row["id"]): row for row in conn.execute(
        "SELECT id, name, unit FROM products WHERE shop_id = %s AND id = ANY(%s::uuid[])",
        (shop, [line["product_id"] for line in payload["lines"] if line.get("product_id")])).fetchall()}
    party = payload["party_id"] and conn.execute(
        "SELECT name FROM parties WHERE shop_id = %s AND id = %s", (shop, payload["party_id"])).fetchone()
    return {
        "kind": payload["kind"], "party": party["name"] if party else None,
        "lines": [{"name": product and product["name"], "unit": product and product["unit"],
                   "quantity": line.get("quantity"), "unit_price_paisa": line.get("unit_price_paisa"),
                   "from_catalogue": line.get("price_source") == "catalogue"}
                  for line in payload["lines"] for product in [names.get(line.get("product_id"))]],
        "total_paisa": draft["total_paisa"], "due_paisa": due, "paid_paisa": payload["paid_paisa"],
        "payments": payload.get("payments"),  # none means all of it was cash
        "discount_paisa": payload["discount_paisa"], "checks": checks, "issues": issues,
        "warnings": draft["warnings"]}


def _payment(conn, shop, actor, key, people, index, payment):
    person = _who(people, payment["person"], "Choose who this payment is with.")
    missing = _missing_money(payment)
    if missing:
        return {"party": person["name"], "issues": missing}
    made = ledger.create_settlement(conn, shop, actor, {"party_id": person["party_id"],
                                                        "amount_paisa": payment["amount_paisa"],
                                                        "tender": payment["tender"]})
    if not made["issues"]:
        ledger.confirm(conn, shop, actor, made["id"], made["version"], f"{key}:payment:{index}")
    return {"party": person["name"], "kind": made["kind"], "before_paisa": made["balance_before_paisa"],
            "after_paisa": made["balance_after_paisa"], "issues": made["issues"]}


def _missing_money(part):
    return (["Enter the amount."] if not part["amount_paisa"] else []) + (
        ["Choose cash, bank or wallet."] if part["tender"] is None else [])


def _expense(conn, shop, actor, key, index, expense):
    missing = _missing_money(expense)
    if missing:
        return {"issues": missing}
    money = {"amount_paisa": expense["amount_paisa"]}
    entry = {"kind": "expense", "category": expense["category"], **money,
             "payments": [{"tender": expense["tender"], **money}]}
    note = (expense["note"] or "").strip()
    made = ledger.create_entry(conn, shop, actor, {**entry, "note": note} if note else entry)
    if not made["issues"]:
        ledger.confirm(conn, shop, actor, made["id"], made["version"], f"{key}:expense:{index}")
    return {"issues": made["issues"]}


def _followup(conn, shop, actor, key, people, index, followup):
    person = _who(people, followup["person"], "Choose who this follow-up is about.")
    crm.add_followup(conn, shop, actor, person["party_id"], followup["kind"], followup["note"],
                     followup["due_date"], _made_id(key, shop, "followup", index))
    return {"party": person["name"]}


def _position(conn, shop):
    books = ledger.summary(conn, shop)
    return ({name: books[f"{name}_paisa"] for name in ACCOUNTS},
            {row["product_id"]: row for row in books["stock"]}, crm.balances(conn, shop))


def _changes(before, after):
    """What moved: money and totals, each product's stock, and each person's balance."""
    accounts, stock, owed = zip(before, after, strict=True)
    return {
        "accounts": [{"account": name, "before": accounts[0][name], "after": accounts[1][name]}
                     for name in ACCOUNTS if accounts[0][name] != accounts[1][name]],
        "stock": [{"name": row["name"], "unit": row["unit"], "before": stock[0][product]["quantity"],
                   "after": row["quantity"]}
                  for product, row in stock[1].items() if stock[0][product]["quantity"] != row["quantity"]],
        "parties": [{"name": row["name"], "role": row["role"], "after": row["balance"],
                     "before": owed[0][party]["balance"] if party in owed[0] else 0}
                    for party, row in sorted(owed[1].items(), key=lambda pair: pair[1]["name"])
                    if row["balance"] != (owed[0][party]["balance"] if party in owed[0] else 0)],
    }


def _record(conn, shop, actor, body):
    """Record every part in the open transaction. The caller keeps or takes back what was written."""
    key = str(body["key"])
    before = _position(conn, shop)
    people = [_attempt(conn, {"skip": person["skip"] and not person["party_id"]}, lambda: _person(conn, shop, actor, key, i, person))
              for i, person in enumerate(body["people"])]
    # Goods first, then money: a payment may be for a bill in the same message.
    trades = [_attempt(conn, trade, lambda: _trade(conn, shop, actor, key, people, trade))
              for trade in body["trades"]]
    payments = [_attempt(conn, payment, lambda: _payment(conn, shop, actor, key, people, i, payment))
                for i, payment in enumerate(body["payments"])]
    expenses = [_attempt(conn, expense, lambda: _expense(conn, shop, actor, key, i, expense))
                for i, expense in enumerate(body["expenses"])]
    followups = [_attempt(conn, followup, lambda: _followup(conn, shop, actor, key, people, i, followup))
                 for i, followup in enumerate(body["followups"])]
    parts = {"people": people, "trades": trades, "payments": payments, "expenses": expenses, "followups": followups}
    shown = {"parts": parts, "changes": _changes(before, _position(conn, shop))}
    rows = [row for group in parts.values() for row in group]
    records = [row for row in people if row.get("new") or row.get("changed")]
    entries = [row for row in rows[len(people):] if "skipped" not in row]
    ready = bool(records or entries) and not any(row["issues"] or row.get("checks") for row in rows)
    digest = hashlib.sha256(json.dumps(shown, sort_keys=True, default=str).encode()).hexdigest()
    return {**shown, "ready": ready, "digest": digest}


def _recorded(conn, shop, key):
    """What an approval with this key recorded, or None."""
    entries = conn.execute(
        """SELECT e.id::text AS event_id, e.kind, e.total_paisa, e.due_paisa, p.name AS party
           FROM ledger_events e LEFT JOIN parties p ON (p.shop_id, p.id) = (e.shop_id, e.party_id)
           WHERE e.shop_id = %s AND starts_with(e.idempotency_key, %s) ORDER BY e.posting_seq""",
        (shop, f"{key}:")).fetchall()
    people = conn.execute(
        "SELECT id::text, name, role FROM parties WHERE shop_id = %s AND id = ANY(%s::uuid[]) ORDER BY name",
        (shop, [_made_id(key, shop, "person", i) for i in range(LIMIT)])).fetchall()
    followups = crm.followups(conn, shop, [_made_id(key, shop, "followup", i) for i in range(LIMIT)])
    return {"entries": entries, "people": people, "followups": followups} if entries or people or followups else None


def preview(conn, shop, actor, body):
    lock_shop(conn, shop)
    if _recorded(conn, shop, str(body["key"])):
        raise Problem(409, "This message was already recorded.")
    with conn.transaction(force_rollback=True):
        return _record(conn, shop, actor, body)


def approve(conn, shop, actor, body, digest):
    """Record the message once. A repeat with the same key records nothing and returns what the first one did."""
    lock_shop(conn, shop)
    key = str(body["key"])
    if done := _recorded(conn, shop, key):
        return {**done, "repeated": True}
    with conn.transaction():
        shown = _record(conn, shop, actor, body)
        if shown["digest"] != digest:
            raise Problem(409, "Something changed since this summary was made. Nothing was recorded. "
                               "Read the new summary and approve it.")
        if not shown["ready"]:
            raise Problem(422, "Some parts still need you. Nothing was recorded.")
    return {**(_recorded(conn, shop, key) or {"entries": [], "people": [], "followups": []}), "repeated": False}
