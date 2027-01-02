"""Shop catalogue used by both capture and reporting."""

from decimal import Decimal

from psycopg.errors import UniqueViolation
from enterlogue.capture.vocab import base_unit
from enterlogue.errors import Problem
from enterlogue.ledger.balances import lock_shop
from enterlogue.ledger.review import QUANTITY


_PRODUCT = "id::text, name, unit, sale_price_paisa, aliases, trim_scale(reorder_level)::text AS reorder_level, version"
_PARTY = "id::text, name, role, aliases, version"


def catalog(conn, shop_id, retired=False):
    """The records in use, or those that were retired."""
    which = "NOT NULL" if retired else "NULL"
    products = conn.execute(
        f"""SELECT {_PRODUCT} FROM public.products
           WHERE shop_id = %s AND retired_at IS {which} ORDER BY lower(name), id""", (shop_id,)
    ).fetchall()
    parties = conn.execute(
        f"""SELECT {_PARTY} FROM public.parties
           WHERE shop_id = %s AND retired_at IS {which} ORDER BY lower(name), role, id""", (shop_id,)
    ).fetchall()
    return {"products": [dict(p, base_unit=base_unit(p["unit"])) for p in products], "parties": parties}


def _text(value, field):
    if not isinstance(value, str) or not value.strip() or "\x00" in value:
        raise Problem(422, f"{field} must be nonempty text.")
    return value.strip()


def _aliases(body):
    values = body.get("aliases", [])
    if not isinstance(values, list):
        raise Problem(422, "Aliases must be a list of names.")
    return list(dict.fromkeys(_text(value, "Each alias") for value in values))


def _taken(what):
    return f"A {what} with that name already exists in this shop. If it was retired, bring it back in Catalogue."


def _level(body):
    """How little stock is left when it is time to reorder, as a decimal string, or None."""
    level = body.get("reorder_level")
    if level is None:
        return None
    if not QUANTITY.fullmatch(level) or Decimal(level) == 0:
        raise Problem(422, "Enter the reorder level as a quantity above zero, or leave it empty.")
    return Decimal(level)


def add_product(conn, shop_id, body):
    name = _text(body.get("name"), "Name")
    unit = _text(body.get("unit"), "Unit")
    price = body.get("sale_price_paisa")
    if type(price) is not int or not 0 <= price <= 2**63 - 1:
        raise Problem(422, "Sale price must be a nonnegative integer in paisa.")
    try:
        product = conn.execute(
            f"""INSERT INTO public.products (shop_id, name, unit, sale_price_paisa, aliases, reorder_level)
                VALUES (%s, %s, %s, %s, %s, %s) RETURNING {_PRODUCT}""",
            (shop_id, name, unit, price, _aliases(body), _level(body)),
        ).fetchone()
        return dict(product, base_unit=base_unit(product["unit"]))
    except UniqueViolation as exc:
        raise Problem(409, _taken("product")) from exc


def add_party(conn, shop_id, body, party_id=None):
    name = _text(body.get("name"), "Name")
    role = body.get("role")
    if role not in ("customer", "supplier"):
        raise Problem(422, "Party role must be customer or supplier.")
    try:
        return conn.execute(
            """INSERT INTO public.parties (id, shop_id, name, role, aliases)
               VALUES (coalesce(%s::uuid, gen_random_uuid()), %s, %s, %s, %s) RETURNING id::text, name, role, aliases, version""",
            (party_id, shop_id, name, role, _aliases(body)),
        ).fetchone()
    except UniqueViolation as exc:
        raise Problem(409, _taken(role)) from exc


TABLES = {"product": "products", "party": "parties"}


def _locked(conn, shop_id, kind, record_id, version):
    """The record, for a change made by someone who saw this version of it. The posting lock comes first, so that
    no sale of a product is being posted while it is retired."""
    lock_shop(conn, shop_id)
    row = conn.execute(f"SELECT * FROM public.{TABLES[kind]} WHERE shop_id = %s AND id = %s FOR UPDATE",
                       (shop_id, record_id)).fetchone()
    if row is None:
        raise Problem(404, "That record is not in this shop.")
    if row["version"] != version:
        raise Problem(409, "This record was changed elsewhere. Reload the page and try again.")
    return row


def edit(conn, shop_id, kind, record_id, body):
    """Replace the name, the other names and, for a product, the price and reorder level. Posted entries keep the
    price they were posted at, and their receipts the name."""
    row = _locked(conn, shop_id, kind, record_id, body["version"])
    name = _text(body["name"], "Name")
    values, columns = [name, _aliases(body)], "name = %s, aliases = %s"
    if kind == "product":
        values += [body["sale_price_paisa"], _level(body)]
        columns += ", sale_price_paisa = %s, reorder_level = %s"
    try:
        conn.execute(f"UPDATE public.{TABLES[kind]} SET {columns}, version = version + 1 WHERE shop_id = %s AND id = %s",
                     (*values, shop_id, record_id))
    except UniqueViolation as exc:
        raise Problem(409, _taken(row.get("role", "product"))) from exc


def retire(conn, shop_id, kind, record_id, version, retired):
    """Take a record out of use, or bring it back. Its history stays, so it must first have nothing left in it."""
    _locked(conn, shop_id, kind, record_id, version)
    if retired:
        if kind == "product":
            left = conn.execute("SELECT coalesce(sum(stock_delta), 0) AS left FROM ledger_lines"
                                " WHERE shop_id = %s AND product_id = %s", (shop_id, record_id)).fetchone()["left"]
            refusal = "There is still stock of this product. Count it to zero first."
        else:
            left = conn.execute("SELECT coalesce(sum(delta_paisa), 0) AS left FROM ledger_journal WHERE shop_id = %s"
                                " AND party_id = %s AND account IN ('receivable', 'payable')",
                                (shop_id, record_id)).fetchone()["left"]
            refusal = "There is still a balance with them. Settle it first."
        if left:
            raise Problem(409, refusal)
    conn.execute(f"""UPDATE public.{TABLES[kind]} SET version = version + 1,
                     retired_at = CASE WHEN %s THEN statement_timestamp() END WHERE shop_id = %s AND id = %s""",
                 (retired, shop_id, record_id))
