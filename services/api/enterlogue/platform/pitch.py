"""Three months of a fictional solar and electronics dealer, for showing the product.

Every entry is drafted and approved by the ledger's own functions, so every check runs. Then its business date is
moved back to its planned day, which only this command and the Ask fixture do: the product always posts with
today's date. It all happens in one transaction, so a shop has either all of it or none.
"""
from datetime import timedelta
from hashlib import sha256

from psycopg.rows import dict_row

from enterlogue import crm, ledger
from enterlogue.platform import catalog

PRODUCTS = [  # name, unit, sale price and cost in PKR, opening quantity, aliases
    ("Solar Panel 550W", "piece", 24_000, 20_500, 40, ["solar panel", "panel", "پینل", "سولر پینل"]),
    ("Inverter 5kW", "piece", 165_000, 142_000, 6, ["inverter", "انورٹر"]),
    ("Tubular Battery 200Ah", "piece", 52_000, 45_000, 14, ["battery", "tubular battery", "بیٹری"]),
    ("DC Cable 6mm", "metre", 260, 190, 900, ["cable", "DC cable", "taar", "تار", "کیبل"]),
    ("Ceiling Fan", "piece", 9_500, 7_600, 30, ["fan", "pankha", "pankhay", "پنکھا", "پنکھے"]),
]
# name, role, aliases, phone, address, payment days, credit limit in PKR, notes. The numbers are placeholders.
PARTIES = [
    ("Bilal Electronics", "customer", ["Bilal", "بلال"], "0300 0000001", "Saddar, Rawalpindi", 15, 250_000,
     "Prefers a call after 5 pm."),
    ("Rehman Traders", "customer", ["Rehman", "رحمان"], "0300 0000002", "Raja Bazaar, Rawalpindi", 30, 400_000,
     "Pays by bank transfer."),
    ("Hamza Solar", "customer", ["Hamza", "حمزہ"], "0300 0000003", "Commercial Market, Rawalpindi", 15, 300_000, None),
    ("Usman Home Store", "customer", ["Usman", "عثمان"], "0300 0000004", "Bahria Town, Rawalpindi", 30, 200_000, None),
    ("Sana Interiors", "customer", ["Sana", "ثنا"], None, None, None, None, None),
    ("Pak Solar Distributors", "supplier", ["Pak Solar", "پاک سولر"], "0300 0000005", "Hall Road, Lahore", 30, None,
     None),
]
# Days ago, and what happened: goods as (product, quantity), then the party and the PKR paid at the time, if not all.
STORY = [
    (92, "sale", [("Solar Panel 550W", 4), ("DC Cable 6mm", 60)], "Bilal Electronics", 20_000),
    (85, "expense", "rent", 60_000, "Shop rent"),
    (80, "sale", [("Inverter 5kW", 1), ("Solar Panel 550W", 6)], "Rehman Traders", 109_000),
    (74, "purchase", [("Solar Panel 550W", 30)], "Pak Solar Distributors", 200_000),
    (66, "sale", [("Tubular Battery 200Ah", 2)], "Hamza Solar", 0),
    (58, "receipt", "Hamza Solar", 104_000, "bank"),
    (55, "expense", "rent", 60_000, "Shop rent"),
    (48, "sale", [("Ceiling Fan", 8)], None, None),
    (41, "sale", [("Solar Panel 550W", 5)], "Hamza Solar", 30_000),
    (36, "receipt", "Rehman Traders", 80_000, "bank"),
    (33, "payment", "Pak Solar Distributors", 250_000, "bank"),
    (30, "sale", [("Tubular Battery 200Ah", 2), ("DC Cable 6mm", 100)], "Bilal Electronics", 40_000),
    (25, "expense", "rent", 60_000, "Shop rent"),
    (24, "expense", "utilities", 18_500, "Bijli bill"),
    (18, "sale", [("Inverter 5kW", 1)], "Usman Home Store", 65_000),
    (12, "sale", [("Solar Panel 550W", 8), ("DC Cable 6mm", 120)], None, None),
    (9, "expense", "wages", 45_000, "Helper wages"),
    (6, "sale", [("Ceiling Fan", 4)], "Sana Interiors", 38_000),
    (3, "purchase", [("Tubular Battery 200Ah", 6)], "Pak Solar Distributors", 100_000),
    (1, "sale", [("Solar Panel 550W", 3), ("Ceiling Fan", 2)], None, None),
]
FOLLOWUPS = [  # party, kind, days from today, note
    ("Bilal Electronics", "promise", 0, "Said the old balance will be cleared today"),
    ("Hamza Solar", "call", 0, "Ask about the late payment"),
    ("Rehman Traders", "visit", 3, "Collect the cheque from the shop"),
    ("Usman Home Store", "note", None, "Interested in two more batteries next month"),
]


def seed(conn, token):
    """`conn` is the migrator's connection, in a transaction."""
    with conn.cursor(row_factory=dict_row) as cursor:
        digest = sha256(token.encode()).hexdigest()
        cursor.execute("SELECT rolsuper OR rolbypassrls AS bypasses FROM pg_roles WHERE rolname = current_user")
        if not cursor.fetchone()["bypasses"]:
            raise ValueError("Moving entries to earlier days needs a migrator that bypasses row-level security")
        cursor.execute("SELECT shop_id::text, actor_id::text FROM public.shop_credentials WHERE token_hash = %s",
                       (digest,))
        found = cursor.fetchone()
    if found is None:
        raise ValueError("No shop has the token in ENTERLOGUE_DEMO_TOKEN. Run seed-demo first")
    shop, actor = found["shop_id"], found["actor_id"]
    factory, conn.row_factory = conn.row_factory, dict_row
    try:
        conn.execute("SELECT set_config('app.shop_id', %s, true), set_config('app.token_hash', %s, true), "
                     "set_config('app.actor_id', %s, true), set_config('TimeZone', 'Asia/Karachi', true)",
                     (shop, digest, actor))
        if conn.execute("SELECT 1 FROM public.parties WHERE shop_id = %s AND name = %s",
                        (shop, PARTIES[0][0])).fetchone():
            return f"Shop {shop} already has the pitch records. Nothing was added."
        _fill(conn, shop, actor)
    finally:
        conn.row_factory = factory
    return f"Added the pitch records to shop {shop}."


def _fill(conn, shop, actor):
    today = conn.execute("SELECT (statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date AS day").fetchone()["day"]

    def approve(draft, days_ago):
        if draft["issues"]:
            raise ValueError("A pitch entry was refused: " + " ".join(draft["issues"]))
        done = ledger.confirm(conn, shop, actor, draft["id"], draft["version"], f"{draft['id']}:{draft['version']}")
        conn.execute("UPDATE public.ledger_events SET business_date = %s WHERE shop_id = %s AND id = %s",
                     (today - timedelta(days=days_ago), shop, done["event_id"]))

    products, prices, costs, stock = {}, {}, {}, []
    for name, unit, price, cost, held, aliases in PRODUCTS:
        products[name] = catalog.add_product(conn, shop, {
            "name": name, "unit": unit, "sale_price_paisa": price * 100, "aliases": aliases})["id"]
        prices[name], costs[name] = price, cost
        stock.append({"product_id": products[name], "quantity": str(held), "cost_paisa": held * cost * 100})
    parties = {}
    for name, role, aliases, phone, address, days, limit, notes in PARTIES:
        parties[name] = catalog.add_party(conn, shop, {"name": name, "role": role, "aliases": aliases})["id"]
        if phone:
            crm.save_profile(conn, shop, actor, parties[name], 0, {
                "phone": phone, "address": address, "notes": notes, "payment_days": days,
                "credit_limit_paisa": limit and limit * 100})
    approve(ledger.create_entry(conn, shop, actor, {"kind": "opening", "stock": stock}), 95)
    approve(ledger.create_entry(conn, shop, actor, {"kind": "opening", "tenders": [
        {"tender": "bank", "amount_paisa": 90_000_000}, {"tender": "wallet", "amount_paisa": 4_000_000}]}), 95)

    for days_ago, kind, *rest in STORY:
        if kind == "expense":
            category, amount, note = rest
            draft = ledger.create_entry(conn, shop, actor, {
                "kind": "expense", "category": category, "amount_paisa": amount * 100, "note": note,
                "payments": [{"tender": "bank", "amount_paisa": amount * 100}]})
        elif kind in ("receipt", "payment"):
            name, amount, tender = rest
            draft = ledger.create_settlement(conn, shop, actor, {
                "party_id": parties[name], "amount_paisa": amount * 100, "tender": tender})
        else:
            goods, name, paid = rest
            each = prices if kind == "sale" else costs
            total = sum(each[product] * quantity for product, quantity in goods)
            paid = (total if paid is None else paid) * 100
            tender = "cash" if kind == "sale" else "bank"
            words = ", ".join(f"{quantity} {product} at PKR {each[product]:,}" for product, quantity in goods)
            draft = ledger.create_draft(conn, shop, actor, f"{kind.capitalize()} with {name or 'a walk-in customer'}: "
                                                            f"{words}", {
                "kind": kind, "party_id": name and parties[name], "paid_paisa": paid, "discount_paisa": 0, "issues": [],
                "payments": [{"tender": tender, "amount_paisa": paid}] if paid else [],
                "lines": [{"product_id": products[product], "quantity": str(quantity),
                           "unit_price_paisa": each[product] * 100} for product, quantity in goods]})
        approve(draft, days_ago)
    for name, kind, days, note in FOLLOWUPS:
        crm.add_followup(conn, shop, actor, parties[name], kind, note,
                         None if days is None else today + timedelta(days=days))
