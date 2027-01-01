"""Drafts that were neither posted nor discarded: list them, open one again, or discard it."""

from enterlogue.errors import Problem
from .balances import lock_shop
from .drafts import edit_draft, lock_revision
from .entries import LABELS, edit_entry
from .posting.settlement import INPUT_FIELDS
from .settlements import edit_settlement

LIMIT = 100
_OPEN = "d.shop_id = %s AND d.status = 'draft' AND d.replaces_event_id IS NULL"  # a replacement goes with its reversal


def open_drafts(conn, shop_id):
    """The newest first, and how many there are in all."""
    rows = conn.execute(
        f"""SELECT d.id::text, d.version, d.text, (d.created_at AT TIME ZONE 'Asia/Karachi')::date::text AS created_on,
                  d.actor_id::text,
                  coalesce(r.payload->>'draft_type', r.payload->>'kind') AS kind, r.payload->>'kind' AS inner_kind,
                  count(*) OVER () AS open
           FROM ledger_drafts d JOIN ledger_revisions r ON (r.shop_id, r.draft_id, r.version) = (d.shop_id, d.id, d.version)
           WHERE {_OPEN} ORDER BY d.created_at DESC, d.id LIMIT {LIMIT}""", (shop_id,)).fetchall()
    return {"open": rows[0]["open"] if rows else 0, "drafts": [
        {"id": row["id"], "version": row["version"], "text": row["text"], "created_on": row["created_on"],
         "actor_id": row["actor_id"],
         "kind": row["inner_kind"] if row["kind"] == "settlement" else row["kind"]} for row in rows]}


def open_again(conn, shop_id, actor_id, draft_id, version):
    """A new revision of the same input, worked out against the books as they are now, as its card shows it."""
    lock_shop(conn, shop_id)
    draft_id, _, payload = lock_revision(conn, shop_id, draft_id, version)
    kind = payload.get("draft_type")
    if kind is None:
        return {"card": "merchandise", "draft": edit_draft(conn, shop_id, actor_id, draft_id, version, payload)}
    if kind == "settlement":
        body = {key: payload[key] for key in INPUT_FIELDS if key in payload}
        return {"card": "settlement", "draft": edit_settlement(conn, shop_id, actor_id, draft_id, version, body)}
    if kind == "reversal":
        raise Problem(409, f"{LABELS[kind]} drafts are started again from the entry's receipt. Discard this one.")
    return {"card": "entry", "draft": edit_entry(conn, shop_id, actor_id, draft_id, version, payload["input"])}


def discard(conn, shop_id, draft_id, version):
    """Discarding a reversal also discards the drafts that would have replaced its entry."""
    lock_shop(conn, shop_id)
    draft_id, _, payload = lock_revision(conn, shop_id, draft_id, version)
    conn.execute("UPDATE ledger_drafts SET status = 'discarded' WHERE shop_id = %s AND id = %s", (shop_id, draft_id))
    if payload.get("draft_type") == "reversal":
        conn.execute("UPDATE ledger_drafts SET status = 'discarded' WHERE shop_id = %s AND status = 'draft'"
                     " AND replaces_event_id = %s", (shop_id, payload["input"]["original_event_id"]))
