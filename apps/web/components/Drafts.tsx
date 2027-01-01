"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CircleCheck } from "lucide-react";
import {
  api,
  eventLabel,
  money,
  sendJson,
  tenderLabel,
  type Catalog,
  type Draft,
  type EntryPreview,
  type EventKind,
  type SettlementPreview,
} from "../lib/api";
import { errorMessage } from "../lib/errorMessage";
import { useApproval } from "../lib/useApproval";
import { useCan, type Session } from "../lib/session";
import { Review } from "./Capture";
import EntryReview from "./EntryReview";
import { ReceiptButton } from "./Receipt";

interface OpenDraft {
  id: string;
  version: number;
  kind: EventKind | null;
  text: string;
  created_on: string;
  actor_id: string;
}
type Opened =
  | { card: "merchandise"; draft: Draft }
  | { card: "settlement"; draft: SettlementPreview }
  | { card: "entry"; draft: EntryPreview };

const checkpoint = "enterlogue.pending-open-draft";
const ignore = () => {};

function PaymentCard({ token, preview, who, onPosted }: { token: string; preview: SettlementPreview; who: string; onPosted: () => void }) {
  const posts = useCan("ledger.post");
  const { receipt, unresolved, busy, error, approve } = useApproval({
    token,
    draft: { ...preview, total_paisa: preview.amount_paisa },
    saved: {},
    checkpoint,
    recovered: false,
    onPosted,
  });
  return (
    <section className="card stack" aria-label="Payment review">
      <div className="card-head">
        <h2 className="section-title">{receipt ? "Payment recorded" : eventLabel(preview.kind)}</h2>
        {receipt && <CircleCheck size={25} aria-hidden />}
      </div>
      <dl className="receipt-totals">
        <div>
          <dt>{who}</dt>
          <dd>
            {money(preview.amount_paisa)} by {tenderLabel(preview.tender ?? "cash").toLowerCase()}
          </dd>
        </div>
        <div>
          <dt>Balance before</dt>
          <dd>{money(preview.balance_before_paisa)}</dd>
        </div>
        <div>
          <dt>Balance after</dt>
          <dd>{money(preview.balance_after_paisa)}</dd>
        </div>
      </dl>
      {preview.issues.map((issue) => (
        <p className="notice" key={issue}>
          {issue}
        </p>
      ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div>
        {receipt ? (
          <ReceiptButton token={token} eventId={receipt.event_id} />
        ) : !posts ? (
          <p role="status">Waiting for the owner to approve it.</p>
        ) : (
          <button type="button" className="btn primary" disabled={busy || preview.issues.length > 0} onClick={approve}>
            <Check size={16} aria-hidden /> {busy ? "Posting…" : unresolved ? "Check this approval" : "Approve payment"}
          </button>
        )}
      </div>
    </section>
  );
}

// Everything that was started and neither approved nor thrown away.
export default function Drafts({
  token,
  session,
  catalog,
  onPosted,
}: {
  token: string;
  session: Session | null;
  catalog: Catalog;
  onPosted: () => void;
}) {
  const owner = useCan("members.manage") && !!session;
  const [people, setPeople] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!owner) return;
    api<{ actor_id: string; identifier: string | null }[]>("", "/api/members").then(
      (rows) => setPeople(Object.fromEntries(rows.map((row) => [row.actor_id, row.identifier ?? "shop token"]))),
      (cause) => setError(errorMessage(cause)),
    );
  }, [owner]);
  const [list, setList] = useState<{ open: number; drafts: OpenDraft[] } | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [discarding, setDiscarding] = useState<string | null>(null); // asked once more before it is done
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => setList(await api(token, "/api/drafts")), [token]);
  useEffect(() => {
    load().catch((cause) => setError(errorMessage(cause)));
  }, [load]);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const act = (draft: OpenDraft, what: string) =>
    api<Opened>(token, `/api/drafts/${draft.id}/${what}`, sendJson("POST", { version: draft.version }));
  function close() {
    setOpened(null);
    void run(load);
  }

  if (opened)
    return (
      <div className="stack">
        <div>
          <button type="button" className="btn secondary" onClick={close}>
            Back to drafts
          </button>
        </div>
        {opened.card === "merchandise" && (
          <Review
            token={token}
            catalog={catalog}
            initial={opened.draft}
            transcript=""
            recovered={false}
            onPosted={onPosted}
            onNew={close}
          />
        )}
        {opened.card === "settlement" && (
          <PaymentCard
            token={token}
            preview={opened.draft}
            who={catalog.parties.find((party) => party.id === opened.draft.party_id)?.name ?? "Payment"}
            onPosted={onPosted}
          />
        )}
        {opened.card === "entry" && (
          <EntryReview
            token={token}
            preview={opened.draft}
            saved={{}}
            checkpoint={checkpoint}
            recovered={false}
            changed={false}
            onPosted={async () => onPosted()}
            onStatus={ignore}
            onNew={close}
          />
        )}
      </div>
    );
  return (
    <section className="card stack" aria-label="Open drafts">
      <p>Entries that were started and not approved. They are not in the books.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!list && !error && <p role="status">Loading…</p>}
      {list?.open === 0 && <p className="empty">No open drafts.</p>}
      {list && list.open > list.drafts.length && (
        <p>
          Showing the newest {list.drafts.length} of {list.open}.
        </p>
      )}
      {list && list.open > 0 && (
        <ul className="followups">
          {list.drafts.map((draft) => (
            <li key={draft.id}>
              <div>
                <strong>{draft.kind ? eventLabel(draft.kind) : "Sale or purchase"}</strong>
                <p dir="auto">{draft.text}</p>
                <small>
                  Started {draft.created_on}
                  {people[draft.actor_id] && draft.actor_id !== session?.user.id && ` by ${people[draft.actor_id]}`}
                </small>
              </div>
              <div className="toolbar">
                {draft.kind !== "reversal" && (
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy}
                    onClick={() => void run(async () => setOpened(await act(draft, "open")))}
                  >
                    Open
                  </button>
                )}
                <button
                  type="button"
                  className={`btn ${discarding === draft.id ? "primary" : "quiet"}`}
                  disabled={busy}
                  onClick={() =>
                    discarding === draft.id
                      ? void run(async () => {
                          await act(draft, "discard");
                          setDiscarding(null);
                          await load();
                        })
                      : setDiscarding(draft.id)
                  }
                >
                  {discarding === draft.id ? "Yes, discard" : "Discard"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
