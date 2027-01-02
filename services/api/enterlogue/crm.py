"""Customer records: contact details, credit terms, how late each balance is, follow-ups and reminders.

Every amount is read from the ledger. Nothing here is sent to a model.
"""
from datetime import timedelta
import re
from urllib.parse import quote

from .errors import Problem
from .ledger.credit import rupees
from .ledger.review import valid_id

# Fallback (build plan, section 3): a party with no payment days of its own is given these.
DEFAULT_PAYMENT_DAYS = 15
PROFILE_FIELDS = ("phone", "address", "notes", "payment_days", "credit_limit_paisa", "groups")
BUCKETS = ("not_due_paisa", "days_1_30_paisa", "days_31_60_paisa", "days_over_60_paisa")
_PARTY = """SELECT p.id::text, p.name, p.role, p.aliases, f.phone, f.address, f.notes, f.payment_days,
                   f.credit_limit_paisa, coalesce(f.groups, '{}') AS groups, coalesce(f.version, 0) AS version,
                   p.retired_at IS NOT NULL AS retired
            FROM public.parties p LEFT JOIN public.party_profiles f ON (f.shop_id, f.party_id) = (p.shop_id, p.id)
            WHERE p.shop_id = %s"""
_FOLLOWUP = """SELECT f.id::text, f.party_id::text, p.name, p.role, f.kind, f.note, f.due_date::text,
                      (f.created_at AT TIME ZONE 'Asia/Karachi')::date::text AS created_on, f.done_at IS NOT NULL AS done
               FROM public.party_followups f JOIN public.parties p ON (p.shop_id, p.id) = (f.shop_id, f.party_id)
               WHERE f.shop_id = %s"""


def phone_number(typed):
    """A phone number in international form. Pakistani numbers may be typed the local way, 0300 1234567."""
    if typed is None or not typed.strip():
        return None
    text = typed.strip()
    if not re.fullmatch(r"\+?[\d\s().-]+", text):
        raise Problem(422, "Enter the phone number in digits, such as 0300 1234567.")
    digits = "".join(str(int(c)) for c in text if c.isdigit())
    if digits.startswith("00"):
        digits = digits[2:]
    elif digits.startswith("0"):
        digits = "92" + digits[1:]
    elif not text.startswith("+") and len(digits) == 10:
        digits = "92" + digits
    if not re.fullmatch(r"[1-9][0-9]{7,14}", digits) or (digits.startswith("92") and not 11 <= len(digits) <= 12):
        raise Problem(422, "That phone number is not complete. Enter it like 0300 1234567 or +92 300 1234567.")
    return "+" + digits


def _party(conn, shop_id, party_id):
    party_id = valid_id(party_id)
    row = party_id and conn.execute(_PARTY + " AND p.id = %s", (shop_id, party_id)).fetchone()
    if not row:
        raise Problem(404, "Customer or supplier not found.")
    return row


def profile(conn, shop_id, party_id):
    """A party with its contact details and credit terms. Version 0 means none were saved."""
    return _party(conn, shop_id, party_id)


def balances(conn, shop_id):
    """Every customer's and supplier's name, role and balance, by id."""
    owed, _ = _open_documents(conn, shop_id)
    return {row["id"]: {"name": row["name"], "role": row["role"], "balance": owed.get(row["id"], 0)}
            for row in conn.execute(_PARTY, (shop_id,)).fetchall()}


def followups(conn, shop_id, ids):
    return conn.execute(_FOLLOWUP + " AND f.id = ANY(%s::uuid[]) ORDER BY f.due_date, p.name", (shop_id, ids)).fetchall()


def _aged(documents, payment_days, today):
    """Each open bill (its date and what is left of it) placed by how many days it is past due."""
    days = DEFAULT_PAYMENT_DAYS if payment_days is None else payment_days
    totals, oldest = dict.fromkeys(BUCKETS, 0), None
    for day, left in documents:
        due = day + timedelta(days=days)
        late = (today - due).days
        totals[BUCKETS[0 if late <= 0 else 1 if late <= 30 else 2 if late <= 60 else 3]] += int(left)
        if oldest is None or day < oldest[0]:
            oldest = (day, due, late)
    return {**totals, "overdue_paisa": sum(totals[name] for name in BUCKETS[1:]),
            "oldest_bill_date": oldest and str(oldest[0]), "oldest_due_date": oldest and str(oldest[1]),
            "days_late": max(0, oldest[2]) if oldest else 0}


def _open_documents(conn, shop_id, party_id=None):
    """Party id to its balance and open bills, by the rule of ledger.statements: a bill's due amount less what
    was allocated to it."""
    balances = {row["party_id"]: int(row["balance"]) for row in conn.execute(
        """SELECT j.party_id::text, sum(CASE p.role WHEN 'customer' THEN j.delta_paisa ELSE -j.delta_paisa END) AS balance
           FROM ledger_journal j JOIN parties p ON (p.shop_id, p.id) = (j.shop_id, j.party_id)
           WHERE j.shop_id = %(shop)s AND j.account IN ('receivable', 'payable')
             AND (%(party)s::uuid IS NULL OR j.party_id = %(party)s)
           GROUP BY j.party_id""", {"shop": shop_id, "party": party_id}).fetchall()}
    documents = {}
    for row in conn.execute(
        """WITH bills AS (
               SELECT DISTINCT j.party_id, e.id, e.business_date, e.due_paisa
               FROM ledger_journal j JOIN ledger_events e ON (e.shop_id, e.id) = (j.shop_id, j.event_id)
               WHERE j.shop_id = %(shop)s AND j.account IN ('receivable', 'payable') AND e.due_paisa > 0
                 AND (%(party)s::uuid IS NULL OR j.party_id = %(party)s)),
           settled AS (SELECT invoice_id, sum(amount_paisa) AS amount FROM ledger_allocations
                       WHERE shop_id = %(shop)s GROUP BY invoice_id)
           SELECT b.party_id::text, b.business_date, b.due_paisa - coalesce(s.amount, 0) AS remaining
           FROM bills b LEFT JOIN settled s ON s.invoice_id = b.id
           WHERE b.due_paisa > coalesce(s.amount, 0) ORDER BY b.business_date""",
            {"shop": shop_id, "party": party_id}).fetchall():
        documents.setdefault(row["party_id"], []).append((row["business_date"], row["remaining"]))
    return balances, documents


def _record(party, balances, documents, today):
    balance = balances.get(party["id"], 0)
    limit = party["credit_limit_paisa"]
    return {**party, "balance_paisa": balance, "over_limit": limit is not None and balance > limit,
            **_aged(documents.get(party["id"], []), party["payment_days"], today)}


def overview(conn, shop_id, role, today):
    """Every customer (or supplier), those with the longest overdue money first, and the follow-ups to do."""
    parties = conn.execute(_PARTY + " AND p.role = %s AND p.retired_at IS NULL", (shop_id, role)).fetchall()
    balances, documents = _open_documents(conn, shop_id)
    rows = [_record(party, balances, documents, today) for party in parties]
    rows.sort(key=lambda row: (-row["days_late"], -row["balance_paisa"], row["name"].lower()))
    due = conn.execute(_FOLLOWUP + " AND f.done_at IS NULL AND f.due_date IS NOT NULL ORDER BY f.due_date, f.created_at"
                       " LIMIT 200", (shop_id,)).fetchall()
    return {"today": str(today), "default_payment_days": DEFAULT_PAYMENT_DAYS, "parties": rows, "followups": due,
            "totals": {name: sum(row[name] for row in rows)
                       for name in ("balance_paisa", "overdue_paisa", *BUCKETS)}}


def detail(conn, shop_id, party_id, today):
    party = _party(conn, shop_id, party_id)
    balances, documents = _open_documents(conn, shop_id, party["id"])
    log = conn.execute(_FOLLOWUP + " AND f.party_id = %s ORDER BY f.created_at DESC LIMIT 100",
                       (shop_id, party["id"])).fetchall()
    return {**_record(party, balances, documents, today), "followups": log}


def save_profile(conn, shop_id, actor_id, party_id, version, fields):
    """Replace the whole profile. `version` is the one the person was looking at; 0 when there was none."""
    party = _party(conn, shop_id, party_id)
    values = {name: fields.get(name) for name in PROFILE_FIELDS}
    values["phone"] = phone_number(values["phone"])
    for name in ("address", "notes"):
        values[name] = (values[name] or "").strip() or None
    groups = [" ".join(name.split()) for name in values["groups"] or [] if name.strip()]
    values["groups"] = list({name.lower(): name for name in reversed(groups)}.values())[::-1]
    row = {**values, "shop": shop_id, "party": party["id"], "actor": actor_id, "version": version}
    if version == 0:
        saved = conn.execute(
            """INSERT INTO public.party_profiles
                   (shop_id, party_id, phone, address, notes, payment_days, credit_limit_paisa, groups, updated_by)
               VALUES (%(shop)s, %(party)s, %(phone)s, %(address)s, %(notes)s, %(payment_days)s,
                       %(credit_limit_paisa)s, %(groups)s, %(actor)s) ON CONFLICT DO NOTHING RETURNING version""", row).fetchone()
    else:
        saved = conn.execute(
            """UPDATE public.party_profiles SET phone = %(phone)s, address = %(address)s, notes = %(notes)s,
                   payment_days = %(payment_days)s, credit_limit_paisa = %(credit_limit_paisa)s, groups = %(groups)s,
                   version = version + 1, updated_by = %(actor)s, updated_at = statement_timestamp()
               WHERE shop_id = %(shop)s AND party_id = %(party)s AND version = %(version)s RETURNING version""",
            row).fetchone()
    if saved is None:
        raise Problem(409, "These details were changed elsewhere. Reload them and try again.")


def add_followup(conn, shop_id, actor_id, party_id, kind, note, due_date, followup_id=None):
    party = _party(conn, shop_id, party_id)
    note = (note or "").strip() or None
    if note is None and due_date is None:
        raise Problem(422, "Write a note or choose a date for the follow-up.")
    made = conn.execute(
        """INSERT INTO public.party_followups (id, shop_id, party_id, kind, note, due_date, created_by)
           VALUES (coalesce(%s::uuid, gen_random_uuid()), %s, %s, %s, %s, %s, %s) RETURNING id""",
        (followup_id, shop_id, party["id"], kind, note, due_date, actor_id)).fetchone()["id"]
    return conn.execute(_FOLLOWUP + " AND f.id = %s", (shop_id, made)).fetchone()


def finish_followup(conn, shop_id, actor_id, followup_id):
    """Mark it done. Doing so twice changes nothing."""
    conn.execute("""UPDATE public.party_followups SET done_at = statement_timestamp(), done_by = %s
                    WHERE shop_id = %s AND id = %s AND done_at IS NULL""", (actor_id, shop_id, followup_id))
    row = conn.execute(_FOLLOWUP + " AND f.id = %s", (shop_id, followup_id)).fetchone()
    if row is None:
        raise Problem(404, "Follow-up not found.")
    return row


# Fixed wording; code fills in the name and the ledger's figures. The second sentence is used only when some of
# the money is past its due date.
_REMINDERS = {
    "roman_urdu": ("Assalam o Alaikum {name}. {shop} mein aap ka baqaya {balance} hai.",
                   " Is mein se {overdue} ki muddat guzar chuki hai.", " Meharbani karke adaigi kar dein. Shukriya."),
    "urdu": ("السلام علیکم {name}۔ {shop} میں آپ کا بقایا {balance} ہے۔",
             " اس میں سے {overdue} کی مدت گزر چکی ہے۔", " مہربانی کر کے ادائیگی کر دیں۔ شکریہ۔"),
    "english": ("Assalam o Alaikum {name}. Your balance at {shop} is {balance}.",
                " Of this, {overdue} is past its due date.", " Please arrange the payment. Thank you."),
}


def _message(conn, shop_id, party, language):
    shop = conn.execute("SELECT name FROM public.shops WHERE id = %s", (shop_id,)).fetchone()["name"]
    opening, late, close = _REMINDERS[language]
    text = (opening + (late if party["overdue_paisa"] else "") + close).format(
        name=party["name"], shop=shop, balance=rupees(party["balance_paisa"]), overdue=rupees(party["overdue_paisa"]))
    url = f"https://wa.me/{party['phone'][1:]}?text={quote(text)}" if party["phone"] else None
    return {"text": text, "phone": party["phone"], "url": url}


def reminder(conn, shop_id, party_id, language, today):
    """The message and a link that opens it in the owner's own WhatsApp. The owner presses Send there."""
    party = detail(conn, shop_id, party_id, today)
    if party["role"] != "customer":
        raise Problem(422, "Payment reminders are for customers.")
    if party["balance_paisa"] <= 0:
        raise Problem(409, f"{party['name']} owes nothing, so there is nothing to remind them about.")
    return _message(conn, shop_id, party, language)


def reminders(conn, shop_id, language, today):
    """A reminder for every customer with money past its due date, the latest first, and when each was last reminded."""
    last = {row["party_id"]: row["on"] for row in conn.execute(
        """SELECT party_id::text, max((created_at AT TIME ZONE 'Asia/Karachi')::date)::text AS on
           FROM public.party_followups WHERE shop_id = %s AND kind = 'reminder' GROUP BY party_id""", (shop_id,)).fetchall()}
    return [{"party_id": party["id"], "name": party["name"], "groups": party["groups"],
             "overdue_paisa": party["overdue_paisa"], "last_reminded": last.get(party["id"]),
             **_message(conn, shop_id, party, language)}
            for party in overview(conn, shop_id, "customer", today)["parties"]
            if party["overdue_paisa"] and party["balance_paisa"] > 0]
