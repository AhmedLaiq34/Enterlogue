"""People who may buy: who they are, what they want and how far it has got. Nothing here touches the books."""
from .crm import phone_number, profile, save_profile
from .errors import Problem
from .platform import catalog

_LEAD = """SELECT l.id::text, l.name, l.phone, l.wants, l.value_paisa, l.stage, l.next_date::text, l.party_id::text,
                  l.version, (l.created_at AT TIME ZONE 'Asia/Karachi')::date::text AS created_on
           FROM public.leads l WHERE l.shop_id = %s"""


def _values(body):
    name = body["name"].strip()
    if not name:
        raise Problem(422, "Enter the person's name.")
    return {**body, "name": name, "phone": phone_number(body["phone"]), "wants": (body["wants"] or "").strip() or None}


def listed(conn, shop, today):
    rows = conn.execute(_LEAD + " ORDER BY l.next_date NULLS LAST, l.created_at DESC LIMIT 500", (shop,)).fetchall()
    return {"today": str(today), "leads": rows}


def _one(conn, shop, lead_id):
    return conn.execute(_LEAD + " AND l.id = %s", (shop, lead_id)).fetchone()


def add(conn, shop, actor, body):
    made = conn.execute(
        """INSERT INTO public.leads (shop_id, name, phone, wants, value_paisa, next_date, created_by, updated_by)
           VALUES (%(shop)s, %(name)s, %(phone)s, %(wants)s, %(value_paisa)s, %(next_date)s, %(actor)s, %(actor)s)
           RETURNING id""", {**_values(body), "shop": shop, "actor": actor}).fetchone()
    return _one(conn, shop, made["id"])


def save(conn, shop, actor, lead_id, body):
    """Replace the lead. One that is won becomes a customer, new or already in the catalogue."""
    now = conn.execute("SELECT stage, party_id::text, version FROM public.leads WHERE shop_id = %s AND id = %s FOR UPDATE",
                       (shop, lead_id)).fetchone()
    if now is None:
        raise Problem(404, "Lead not found.")
    if now["version"] != body["version"]:
        raise Problem(409, "This lead was changed elsewhere. Reload it and try again.")
    values, party = _values(body), now["party_id"]
    if now["stage"] == "won" and values["stage"] != "won":
        raise Problem(409, "This lead is already a customer.")
    if values["stage"] == "won" and party is None:
        party = body["party_id"] and str(body["party_id"])
        if party is None:
            party = catalog.add_party(conn, shop, {"name": values["name"], "role": "customer"})["id"]
        known = profile(conn, shop, party)
        if known["role"] != "customer":
            raise Problem(422, "Choose a customer.")
        if values["phone"] and not known["phone"]:
            save_profile(conn, shop, actor, party, known["version"], {**known, "phone": values["phone"]})
    conn.execute(
        """UPDATE public.leads SET name = %(name)s, phone = %(phone)s, wants = %(wants)s, value_paisa = %(value_paisa)s,
               stage = %(stage)s, next_date = %(next_date)s, party_id = %(party)s, version = version + 1,
               updated_by = %(actor)s, updated_at = statement_timestamp()
           WHERE shop_id = %(shop)s AND id = %(lead)s""",
        {**values, "shop": shop, "actor": actor, "lead": lead_id, "party": party})
    return _one(conn, shop, lead_id)
