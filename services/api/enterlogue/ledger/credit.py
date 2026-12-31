"""A customer's credit limit, beside the sale that would pass it."""

from .review import valid_id
from .statements import statement_entries


def rupees(paisa):
    whole, part = divmod(paisa, 100)
    return f"PKR {whole:,}" + (f".{part:02d}" if part else "")


def credit_warnings(conn, shop_id, party_id, due_paisa):
    """What to tell the owner when a credit sale takes a customer past their limit. It never blocks the sale."""
    party_id = valid_id(party_id)
    row = party_id and due_paisa and conn.execute(
        """SELECT p.name, f.credit_limit_paisa FROM public.parties p
           JOIN public.party_profiles f ON (f.shop_id, f.party_id) = (p.shop_id, p.id)
           WHERE p.shop_id = %s AND p.id = %s AND f.credit_limit_paisa IS NOT NULL""", (shop_id, party_id)).fetchone()
    if not row:
        return []
    _, _, entries = statement_entries(conn, shop_id, party_id)
    after = (entries[-1]["balance_paisa"] if entries else 0) + due_paisa
    if after <= row["credit_limit_paisa"]:
        return []
    return [f"This sale takes {row['name']} to {rupees(after)}, over their credit limit of "
            f"{rupees(row['credit_limit_paisa'])}. You can still approve it."]
