"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, CircleCheck, Plus, RotateCcw, Sparkles } from "lucide-react";
import {
  api,
  ApiError,
  categoryLabel,
  eventLabel,
  expenseCategories,
  money,
  sendJson,
  tenderLabel,
  tenders,
  toPkr,
  type Catalog,
  type Draft,
  type ExpenseCategory,
  type Party,
  type Tender,
} from "../lib/api";
import {
  bundleOf,
  followupKinds,
  messageOf,
  needsCard,
  type Changes,
  type ExpenseRow,
  type FollowupKind,
  type FollowupRow,
  type Message,
  type MessagePreview,
  type MessageReceipt,
  type PartResult,
  type PaymentResult,
  type PaymentRow,
  type PersonResult,
  type PersonRow,
  type SaidAmount,
  type SaidParts,
  type SpokenBundle,
  type TradeResult,
  type TradeRow,
} from "../lib/crm";
import AudioCapture from "./AudioCapture";
import { Review } from "./Capture";
import { ReceiptButton } from "./Receipt";

function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : "The request failed. Try again.";
}

function Failed({ message, retry }: { message: string; retry?: () => void }) {
  if (!message) return null;
  return (
    <p className="error" role="alert">
      {message}{" "}
      {retry && (
        <button type="button" className="btn quiet" onClick={retry}>
          Try again
        </button>
      )}
    </p>
  );
}

const day = (iso: string) =>
  new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

// Kept before an approval is sent, so a reply lost in transit is not a message recorded twice.
const checkpoint = "enterlogue.pending-message";
type Pending = { bundle: SpokenBundle; digest: string; text: string; record: string | undefined };

function readPending(catalog: Catalog): Pending | null {
  try {
    const data: Pending | null = JSON.parse(sessionStorage.getItem(checkpoint) || "null");
    // Record ids are unique to a shop, so another shop's message is never shown here.
    const ours = [...catalog.products, ...catalog.parties].some((row) => row.id === data?.record);
    return ours ? data : null;
  } catch {
    return null;
  }
}
function clearPending() {
  try {
    sessionStorage.removeItem(checkpoint);
  } catch {
    // Storage is unavailable, so nothing was saved.
  }
}

// One thing the message said: a line to read, and its fields when they are needed.
function Part({
  label,
  title,
  detail,
  result,
  skip,
  editing,
  onSkip,
  onEdit,
  children,
}: {
  label: string;
  title: string;
  detail?: ReactNode;
  result?: PartResult;
  skip: boolean;
  editing: boolean;
  onSkip: () => void;
  onEdit?: () => void;
  children?: ReactNode;
}) {
  return (
    <li className="said-part" aria-label={`${label}: ${title}`} data-skipped={skip || undefined}>
      <div className="said-line">
        <div>
          <span className="badge">{label}</span>
          <strong dir="auto">{title}</strong>
          {!skip && detail && <div className="said-detail">{detail}</div>}
        </div>
        <div className="toolbar">
          {!skip && onEdit && (
            <button type="button" className="btn quiet" aria-expanded={editing} onClick={onEdit}>
              {editing ? "Done" : "Edit"}
            </button>
          )}
          <button type="button" className="btn quiet" onClick={onSkip}>
            {skip ? "Put back" : "Leave out"}
          </button>
        </div>
      </div>
      {!skip && result && result.issues.length > 0 && (
        <ul className="said-issues">
          {result.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
      {!skip && children}
    </li>
  );
}

function AmountFields({
  said,
  amount,
  tender,
  onChange,
}: {
  said: SaidAmount;
  amount: string;
  tender: Tender | null;
  onChange: (patch: { amount?: string; tender?: Tender | null }) => void;
}) {
  return (
    <>
      <div className="field">
        <label className="field">
          Amount (PKR)
          <input inputMode="decimal" value={amount} onChange={(e) => onChange({ amount: e.target.value })} />
        </label>
        {said.amount_paisa === null && (
          <small>
            {said.amount_words && `You said “${said.amount_words}”. `}
            {said.offered_paisa !== null && (
              <button
                type="button"
                className="btn secondary"
                onClick={() => onChange({ amount: toPkr(said.offered_paisa) })}
              >
                Use PKR {toPkr(said.offered_paisa)}
              </button>
            )}
          </small>
        )}
      </div>
      <div className="field" role="group" aria-label="Paid by">
        Paid by
        <div className="offered">
          {tenders.map((id) => (
            <button
              key={id}
              type="button"
              className={`btn ${tender === id ? "primary" : "secondary"}`}
              aria-pressed={tender === id}
              onClick={() => onChange({ tender: id })}
            >
              {tenderLabel(id)}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function WhoField({
  message,
  catalog,
  person,
  onChoose,
}: {
  message: Message;
  catalog: Catalog;
  person: number | null;
  onChoose: (person: number | Party | null) => void;
}) {
  const mentioned = message.people.map((said) => said.party_id);
  return (
    <label className="field">
      Who
      <select
        value={person ?? ""}
        onChange={(e) => {
          const { value } = e.target;
          onChoose(value === "" ? null : (catalog.parties.find((party) => party.id === value) ?? Number(value)));
        }}
      >
        <option value="">Choose who</option>
        {message.people.map((said, i) => (
          <option key={i} value={i}>
            {said.name}
          </option>
        ))}
        {catalog.parties
          .filter((party) => !mentioned.includes(party.id))
          .map((party) => (
            <option key={party.id} value={party.id}>
              {party.name} ({party.role})
            </option>
          ))}
      </select>
    </label>
  );
}

function PersonPart({
  row,
  result,
  onChange,
}: {
  row: PersonRow;
  result?: PersonResult;
  onChange: (patch: Partial<PersonRow>) => void;
}) {
  const [editing, setEditing] = useState(!!row.phone_note);
  const phone = result?.phone ?? row.phone;
  const address = result?.address ?? row.address;
  const label = row.undecided ? "Who is this?" : row.party_id ? "Contact details" : `New ${row.role}`;
  return (
    <Part
      label={label}
      title={result?.name ?? row.name}
      detail={
        <>
          {phone && (
            <span>
              {phone}
              {result?.phone_before && result.phone_before !== phone && ` (was ${result.phone_before})`}
            </span>
          )}
          {address && (
            <span dir="auto">
              {address}
              {result?.address_before && result.address_before !== address && ` (was ${result.address_before})`}
            </span>
          )}
        </>
      }
      result={result}
      skip={row.skip}
      editing={editing}
      onSkip={() => onChange({ skip: !row.skip })}
      onEdit={() => setEditing(!editing)}
    >
      {row.choices.length > 0 && (row.undecided || editing) && (
        <div className="offered" role="group" aria-label={`Who is ${row.name}?`}>
          {row.choices.map((choice) => (
            <button
              key={choice.id}
              type="button"
              className={`btn ${row.party_id === choice.id ? "primary" : "secondary"}`}
              aria-pressed={row.party_id === choice.id}
              onClick={() => onChange({ party_id: choice.id, undecided: false })}
            >
              {choice.name}
            </button>
          ))}
          <button
            type="button"
            className={`btn ${row.party_id || row.undecided ? "secondary" : "primary"}`}
            aria-pressed={!row.party_id && !row.undecided}
            onClick={() => onChange({ party_id: null, undecided: false })}
          >
            Someone new
          </button>
        </div>
      )}
      {editing && (
        <div className="fields">
          {!row.party_id && (
            <>
              <label className="field">
                Name
                <input dir="auto" maxLength={160} value={row.name} onChange={(e) => onChange({ name: e.target.value })} />
                {row.aliases.length > 0 && <small>Also found as {row.aliases.join(", ")}</small>}
              </label>
              <label className="field">
                Customer or supplier
                <select value={row.role} onChange={(e) => onChange({ role: e.target.value as Party["role"] })}>
                  <option value="customer">Customer</option>
                  <option value="supplier">Supplier</option>
                </select>
              </label>
            </>
          )}
          <label className="field">
            Phone
            <input
              inputMode="tel"
              maxLength={40}
              value={row.phone ?? ""}
              onChange={(e) => onChange({ phone: e.target.value })}
            />
            {row.phone_note && <small>{row.phone_note}</small>}
          </label>
          <label className="field">
            Address
            <input
              dir="auto"
              maxLength={300}
              value={row.address ?? ""}
              onChange={(e) => onChange({ address: e.target.value })}
            />
          </label>
        </div>
      )}
    </Part>
  );
}

function TradePart({
  token,
  catalog,
  text,
  row,
  result,
  error,
  editing,
  onEdit,
  onRetry,
  onChange,
}: {
  token: string;
  catalog: Catalog;
  text: string;
  row: TradeRow;
  result?: TradeResult;
  error?: string;
  editing: boolean;
  onEdit: () => void;
  onRetry: () => void;
  onChange: (patch: Partial<TradeRow>) => void;
}) {
  const sale = result?.kind !== "purchase";
  const label = result?.kind ? (sale ? "Sale" : "Purchase") : "Sale or purchase";
  const paid = result?.payments ?? (result?.paid_paisa ? [{ tender: "cash" as const, amount_paisa: result.paid_paisa }] : []);
  // A tick stays on the page after it is made, so that it can be taken back.
  const doubts = Array.from(new Set([...row.accepted, ...(result?.checks ?? [])]));
  return (
    <Part
      label={label}
      title={result?.kind ? `${sale ? "Sold to" : "Bought from"} ${result.party ?? (sale ? "a cash customer" : "a cash supplier")}` : row.words}
      detail={
        result?.lines && (
          <>
            {result.lines.map((line, i) => (
              <span key={i}>
                {line.quantity ?? "?"} {line.unit ?? ""} {line.name ?? "unknown item"} at {money(line.unit_price_paisa)}
                {line.from_catalogue && " (catalogue price, you did not say one)"}
              </span>
            ))}
            {!!result.discount_paisa && <span>Discount {money(result.discount_paisa)}</span>}
            <span>
              Total {money(result.total_paisa ?? null)}
              {paid.map((leg) => `, ${money(leg.amount_paisa)} by ${tenderLabel(leg.tender).toLowerCase()}`)}
              {!!result.due_paisa && `, ${money(result.due_paisa)} on credit`}
            </span>
          </>
        )
      }
      result={result}
      skip={row.skip}
      editing={editing}
      onSkip={() => onChange({ skip: !row.skip })}
      onEdit={row.draft ? onEdit : undefined}
    >
      {!row.draft && !error && <p className="notice">Reading this one…</p>}
      <Failed message={error ?? ""} retry={onRetry} />
      {doubts.length > 0 && (
        <div className="capture-issues notice">
          <strong>Check these against your words</strong>
          {doubts.map((issue) => (
            <label key={issue}>
              <input
                type="checkbox"
                checked={row.accepted.includes(issue)}
                onChange={(e) =>
                  onChange({
                    accepted: e.target.checked
                      ? [...row.accepted, issue]
                      : row.accepted.filter((other) => other !== issue),
                  })
                }
              />{" "}
              {issue}
            </label>
          ))}
        </div>
      )}
      {result?.warnings?.map((warning) => (
        <p className="notice" key={warning}>
          {warning}
        </p>
      ))}
      {editing && row.draft && (
        <Review
          token={token}
          catalog={catalog}
          onPosted={() => {}}
          initial={row.draft}
          transcript={text}
          onNew={onEdit}
          recovered={false}
          part={{ onSaved: (draft) => onChange({ draft, edited: true, accepted: [] }) }}
        />
      )}
    </Part>
  );
}

function PaymentPart({
  message,
  catalog,
  row,
  result,
  name,
  onChange,
  onWho,
}: {
  message: Message;
  catalog: Catalog;
  row: PaymentRow;
  result?: PaymentResult;
  name: string;
  onChange: (patch: Partial<PaymentRow>) => void;
  onWho: (person: number | Party | null) => void;
}) {
  const [editing, setEditing] = useState(!row.amount || !row.tender || row.person === null);
  return (
    <Part
      label="Payment"
      title={result?.kind === "supplier_payment" ? `Paid to ${name}` : `Received from ${name}`}
      detail={
        row.amount && (
          <span>
            PKR {row.amount}
            {row.tender && ` by ${tenderLabel(row.tender).toLowerCase()}`}
          </span>
        )
      }
      result={result}
      skip={row.skip}
      editing={editing}
      onSkip={() => onChange({ skip: !row.skip })}
      onEdit={() => setEditing(!editing)}
    >
      {editing && (
        <div className="fields">
          <WhoField message={message} catalog={catalog} person={row.person} onChoose={onWho} />
          <AmountFields said={row.said} amount={row.amount} tender={row.tender} onChange={onChange} />
        </div>
      )}
    </Part>
  );
}

function ExpensePart({
  row,
  result,
  onChange,
}: {
  row: ExpenseRow;
  result?: PartResult;
  onChange: (patch: Partial<ExpenseRow>) => void;
}) {
  const [editing, setEditing] = useState(!row.amount || !row.tender);
  return (
    <Part
      label="Expense"
      title={categoryLabel(row.category)}
      detail={
        <>
          {row.amount && (
            <span>
              PKR {row.amount}
              {row.tender && ` by ${tenderLabel(row.tender).toLowerCase()}`}
            </span>
          )}
          {row.note && <span dir="auto">{row.note}</span>}
        </>
      }
      result={result}
      skip={row.skip}
      editing={editing}
      onSkip={() => onChange({ skip: !row.skip })}
      onEdit={() => setEditing(!editing)}
    >
      {editing && (
        <div className="fields">
          <label className="field">
            Category
            <select value={row.category} onChange={(e) => onChange({ category: e.target.value as ExpenseCategory })}>
              {expenseCategories.map((category) => (
                <option key={category} value={category}>
                  {categoryLabel(category)}
                </option>
              ))}
            </select>
          </label>
          <AmountFields said={row.said} amount={row.amount} tender={row.tender} onChange={onChange} />
          <label className="field">
            Note
            <input dir="auto" maxLength={160} value={row.note} onChange={(e) => onChange({ note: e.target.value })} />
          </label>
        </div>
      )}
    </Part>
  );
}

function FollowupPart({
  message,
  catalog,
  row,
  result,
  name,
  onChange,
  onWho,
}: {
  message: Message;
  catalog: Catalog;
  row: FollowupRow;
  result?: PartResult;
  name: string;
  onChange: (patch: Partial<FollowupRow>) => void;
  onWho: (person: number | Party | null) => void;
}) {
  const [editing, setEditing] = useState(row.person === null);
  return (
    <Part
      label="Follow-up"
      title={`${followupKinds[row.kind]}: ${name}`}
      detail={
        <>
          {row.due_date && <span>{day(row.due_date)}</span>}
          {row.note && <span dir="auto">{row.note}</span>}
        </>
      }
      result={result}
      skip={row.skip}
      editing={editing}
      onSkip={() => onChange({ skip: !row.skip })}
      onEdit={() => setEditing(!editing)}
    >
      {editing && (
        <div className="fields">
          <WhoField message={message} catalog={catalog} person={row.person} onChoose={onWho} />
          <label className="field">
            Follow-up type
            <select value={row.kind} onChange={(e) => onChange({ kind: e.target.value as FollowupKind })}>
              {(["call", "visit", "promise", "note"] as const).map((id) => (
                <option key={id} value={id}>
                  {followupKinds[id]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Due date
            <input type="date" value={row.due_date ?? ""} onChange={(e) => onChange({ due_date: e.target.value })} />
            {row.due_words && <small dir="auto">You said “{row.due_words}”.</small>}
          </label>
          <label className="field">
            Follow-up note
            <input
              dir="auto"
              maxLength={500}
              value={row.note ?? ""}
              onChange={(e) => onChange({ note: e.target.value })}
            />
          </label>
        </div>
      )}
    </Part>
  );
}

const accountNames = { receivable: "Customers owe you", payable: "You owe suppliers" };

function ChangeTable({ changes, title }: { changes: Changes; title: string }) {
  const rows = [
    ...changes.stock.map((row) => ({
      name: row.name,
      kind: "Stock",
      before: `${row.before} ${row.unit}`,
      after: `${row.after} ${row.unit}`,
    })),
    ...changes.accounts.map((row) => ({
      name:
        row.account === "receivable" || row.account === "payable" ? accountNames[row.account] : tenderLabel(row.account),
      kind: "Books",
      before: money(row.before),
      after: money(row.after),
    })),
    ...changes.parties.map((row) => ({
      name: row.role === "customer" ? `${row.name} owes you` : `You owe ${row.name}`,
      kind: row.role === "customer" ? "Customer" : "Supplier",
      before: money(row.before),
      after: money(row.after),
    })),
  ];
  if (!rows.length) return null;
  return (
    <section>
      <h3>{title}</h3>
      <div className="table-wrap">
        <table aria-label={title}>
          <thead>
            <tr>
              <th scope="col">Record</th>
              <th scope="col">Kind</th>
              <th scope="col">Before</th>
              <th scope="col">After</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <th scope="row">{row.name}</th>
                <td>{row.kind}</td>
                <td>{row.before}</td>
                <td>
                  <strong>{row.after}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Recorded({ token, receipt, changes }: { token: string; receipt: MessageReceipt; changes?: Changes }) {
  return (
    <section className="card stack" aria-label="Recorded">
      <div className="card-head">
        <div>
          <p className="eyebrow">Books and customers updated</p>
          <h2 className="section-title">Everything is recorded</h2>
        </div>
        <CircleCheck size={25} aria-hidden />
      </div>
      {receipt.repeated && <p role="status">This message was already recorded. Nothing was recorded twice.</p>}
      {changes && !receipt.repeated && <ChangeTable changes={changes} title="What changed" />}
      <ul className="followups">
        {receipt.entries.map((entry) => (
          <li key={entry.event_id}>
            <span>
              <strong>{eventLabel(entry.kind)}</strong>
              {entry.party && ` · ${entry.party}`} · {money(entry.total_paisa)}
            </span>
            <ReceiptButton token={token} eventId={entry.event_id} />
          </li>
        ))}
        {receipt.people.map((person) => (
          <li key={person.id}>
            <span>
              <strong>New {person.role}</strong> · <span dir="auto">{person.name}</span>
            </span>
          </li>
        ))}
        {receipt.followups.map((followup) => (
          <li key={followup.id}>
            <span>
              <strong>{followupKinds[followup.kind]}</strong> · {followup.name}
              {followup.due_date && ` · ${day(followup.due_date)}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Summary({
  token,
  catalog,
  parts,
  onRecorded,
}: {
  token: string;
  catalog: Catalog;
  parts: SaidParts & { key: string };
  onRecorded: (receipt: MessageReceipt, changes: Changes) => void;
}) {
  const [message, setMessage] = useState(() => messageOf(parts, parts.key));
  const [readErrors, setReadErrors] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState<number | null>(null); // the sale or purchase whose card is open
  const [shown, setShown] = useState<{ of: string; view: MessagePreview } | null>(null);
  const [round, setRound] = useState(0);
  const [previewError, setPreviewError] = useState("");
  const [busy, setBusy] = useState(false);
  const [unresolved, setUnresolved] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const started = useRef(false);

  function change<K extends "people" | "trades" | "payments" | "expenses" | "followups">(
    kind: K,
    index: number,
    patch: Partial<Message[K][number]>,
  ) {
    setError("");
    setMessage((now) => ({
      ...now,
      [kind]: now[kind].map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  }
  // A person chosen from the shop's records joins the people of the message.
  function choose(kind: "payments" | "followups", index: number, who: number | Party | null) {
    if (who === null || typeof who === "number") return change(kind, index, { person: who });
    setMessage((now) => ({
      ...now,
      people: [
        ...now.people,
        {
          name: who.name,
          role: who.role,
          party_id: who.id,
          choices: [],
          aliases: [],
          phone: null,
          phone_note: null,
          address: null,
          skip: false,
          undecided: false,
        },
      ],
      [kind]: now[kind].map((row, i) => (i === index ? { ...row, person: now.people.length } : row)),
    }));
  }

  async function readTrade(index: number) {
    const said = parts.trades[index];
    setReadErrors((now) => ({ ...now, [index]: "" }));
    try {
      const draft = await api<Draft>(
        token,
        "/api/drafts",
        sendJson("POST", {
          text: said.words,
          original_transcript: parts.text,
          party_id: said.person === null ? null : parts.people[said.person].party_id,
        }),
      );
      change("trades", index, { draft });
    } catch (cause) {
      setReadErrors((now) => ({ ...now, [index]: errorText(cause) }));
    }
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      // One after another: they share one per-minute allowance.
      for (let i = 0; i < parts.trades.length; i++) await readTrade(i);
    })();
    // Runs once for each message; a failure waits for the owner to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bundle = bundleOf(message);
  const wanted = bundle && JSON.stringify(bundle);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const timer = setTimeout(() => {
      api<MessagePreview>(token, "/api/assist/preview", sendJson("POST", JSON.parse(wanted)))
        .then((view) => {
          if (!current) return;
          setShown({ of: wanted, view });
          setPreviewError("");
        })
        .catch((cause) => current && setPreviewError(errorText(cause)));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [token, wanted, round]);

  const view = shown?.view;
  const upToDate = !!shown && shown.of === wanted;
  const results = view?.parts;
  // Results come back in the order sent, and an entry that was never read is not sent.
  const tradeResult = (index: number) =>
    message.trades[index].draft
      ? results?.trades[message.trades.slice(0, index).filter((trade) => trade.draft).length]
      : undefined;
  const nameOf = (index: number | null) =>
    index === null ? "someone" : (results?.people[index]?.name ?? message.people[index].name);

  async function approve() {
    if (lock.current || !bundle || !view || !upToDate || !view.ready) return;
    lock.current = true;
    setBusy(true);
    setError("");
    let kept = true;
    const pending: Pending = {
      bundle,
      digest: view.digest,
      text: parts.text,
      record: (catalog.products[0] ?? catalog.parties[0])?.id,
    };
    try {
      sessionStorage.setItem(checkpoint, JSON.stringify(pending));
    } catch {
      kept = false;
    }
    try {
      const receipt = await api<MessageReceipt>(
        token,
        "/api/assist/approve",
        sendJson("POST", { bundle, digest: view.digest }),
      );
      clearPending();
      onRecorded(receipt, view.changes);
    } catch (cause) {
      if (cause instanceof ApiError && [404, 409, 422].includes(cause.status)) {
        // The service refused it, so nothing was recorded.
        clearPending();
        setUnresolved(false);
        setShown(null);
        setRound(round + 1);
        setError(errorText(cause));
      } else {
        setUnresolved(true);
        setError(
          "The approval may or may not have reached your books. Check it; it cannot be recorded twice. " +
            (kept ? "" : "Keep this tab open. Browser storage is unavailable for reload recovery. ") +
            errorText(cause),
        );
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const reading = message.trades.some((trade, i) => !trade.draft && !trade.skip && !readErrors[i]);
  const status = reading
    ? "Reading your sales and purchases…"
    : !wanted
      ? "One part could not be read. Try it again or leave it out."
      : !upToDate
        ? "Working out what will change…"
        : editing !== null
          ? "Close the entry you are editing to approve."
          : view?.ready
            ? "Nothing is recorded until you approve. Then all of it is recorded together."
            : "Some parts need you before this can be recorded.";
  return (
    <section className="card stack" aria-label="Everything you said">
      <div className="card-head">
        <div>
          <p className="eyebrow">One approval</p>
          <h2 className="section-title">Everything you said</h2>
        </div>
      </div>
      <fieldset className="said-parts" disabled={busy || unresolved}>
        <ul>
          {message.people.map(
            (row, i) =>
              needsCard(parts.people[i] ?? row) && (
                <PersonPart
                  key={"person" + i}
                  row={row}
                  result={results?.people[i]}
                  onChange={(patch) => change("people", i, patch)}
                />
              ),
          )}
          {message.trades.map((row, i) => (
            <TradePart
              key={"trade" + i}
              token={token}
              catalog={catalog}
              text={parts.text}
              row={row}
              result={tradeResult(i)}
              error={readErrors[i]}
              editing={editing === i}
              onEdit={() => setEditing(editing === i ? null : i)}
              onRetry={() => void readTrade(i)}
              onChange={(patch) => {
                if (patch.skip) setEditing(null);
                change("trades", i, patch);
              }}
            />
          ))}
          {message.payments.map((row, i) => (
            <PaymentPart
              key={"payment" + i}
              message={message}
              catalog={catalog}
              row={row}
              result={results?.payments[i]}
              name={nameOf(row.person)}
              onChange={(patch) => change("payments", i, patch)}
              onWho={(who) => choose("payments", i, who)}
            />
          ))}
          {message.expenses.map((row, i) => (
            <ExpensePart
              key={"expense" + i}
              row={row}
              result={results?.expenses[i]}
              onChange={(patch) => change("expenses", i, patch)}
            />
          ))}
          {message.followups.map((row, i) => (
            <FollowupPart
              key={"followup" + i}
              message={message}
              catalog={catalog}
              row={row}
              result={results?.followups[i]}
              name={nameOf(row.person)}
              onChange={(patch) => change("followups", i, patch)}
              onWho={(who) => choose("followups", i, who)}
            />
          ))}
        </ul>
      </fieldset>
      {parts.unclear.length > 0 && (
        <div className="notice" role="group" aria-label="Not included">
          <strong>Not included. Enter these yourself if they matter:</strong>
          <ul>
            {parts.unclear.map((note, i) => (
              <li key={i} dir="auto">
                {note}
              </li>
            ))}
          </ul>
        </div>
      )}
      {view && upToDate && <ChangeTable changes={view.changes} title="What will change" />}
      <Failed message={previewError} retry={() => setRound(round + 1)} />
      <Failed message={error} />
      <p role="status">{status}</p>
      <div>
        <button
          type="button"
          className="btn primary"
          disabled={busy || editing !== null || !upToDate || !view?.ready}
          onClick={() => void approve()}
        >
          <Check size={16} aria-hidden />
          {busy ? "Recording…" : unresolved ? "Check this approval" : "Approve all"}
        </button>
      </div>
    </section>
  );
}

// An approval was sent before the page was reloaded and its reply never came.
function Unfinished({
  token,
  pending,
  onRecorded,
  onRefused,
}: {
  token: string;
  pending: Pending;
  onRecorded: (receipt: MessageReceipt) => void;
  onRefused: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function check() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { bundle, digest } = pending;
      const receipt = await api<MessageReceipt>(token, "/api/assist/approve", sendJson("POST", { bundle, digest }));
      clearPending();
      onRecorded(receipt);
    } catch (cause) {
      if (cause instanceof ApiError && [404, 409, 422].includes(cause.status)) {
        clearPending();
        onRefused("That message was not recorded. Read it again and approve the new summary.");
      } else setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card stack" aria-label="Unfinished approval">
      <h2 className="section-title">Check your last message</h2>
      <p>You approved this before the page was reloaded, and its reply never came. It cannot be recorded twice.</p>
      <p dir="auto" className="source-text">
        {pending.text}
      </p>
      <Failed message={error} />
      <div>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void check()}>
          <RotateCcw size={16} aria-hidden /> {busy ? "Checking…" : "Check this approval"}
        </button>
      </div>
    </section>
  );
}

export default function Speak({
  token,
  catalog,
  active,
  onChanged,
}: {
  token: string;
  catalog: Catalog;
  active: boolean;
  onChanged: () => Promise<void>;
}) {
  const [words, setWords] = useState("");
  const [parts, setParts] = useState<(SaidParts & { key: string }) | null>(null);
  const [done, setDone] = useState<{ receipt: MessageReceipt; changes?: Changes } | null>(null);
  const [pending, setPending] = useState(() => readPending(catalog));
  const [audioBusy, setAudioBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);

  async function read(text: string) {
    if (lock.current || !text.trim()) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await api<SaidParts>(token, "/api/assist", sendJson("POST", { text: text.trim() }));
      setParts({ ...next, key: crypto.randomUUID() });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function recorded(receipt: MessageReceipt, changes?: Changes) {
    setDone({ receipt, changes });
    setPending(null);
    void onChanged().catch(() => {}); // the page shows a failed refresh itself
  }
  function again() {
    setParts(null);
    setDone(null);
    setWords("");
  }

  if (pending)
    return (
      <Unfinished
        token={token}
        pending={pending}
        onRecorded={recorded}
        onRefused={(message) => {
          setWords(pending.text);
          setPending(null);
          setError(message);
        }}
      />
    );
  const empty =
    parts &&
    !parts.people.some(needsCard) &&
    !parts.trades.length &&
    !parts.payments.length &&
    !parts.expenses.length &&
    !parts.followups.length &&
    !parts.unclear.length;
  return (
    <div className="stack">
      {done && <Recorded token={token} receipt={done.receipt} changes={done.changes} />}
      <section className="card stack">
        <div className="card-head">
          <div>
            <p className="eyebrow">Books, stock and customers together</p>
            <h2 className="section-title">Say what happened</h2>
          </div>
          <Sparkles size={23} aria-hidden />
        </div>
        {parts || done ? (
          <>
            {parts && (
              <div className="source-text">
                <strong>Your words</strong>
                <p dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {parts.text}
                </p>
              </div>
            )}
            {empty && <p role="status">Nothing to record was found in these words.</p>}
            <div>
              <button type="button" className={`btn ${done ? "primary" : "secondary"}`} onClick={again}>
                <Plus size={16} aria-hidden /> New message
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              Sales, purchases, payments, expenses, new customers and promises to pay, all in one message. You see
              everything it will change and approve it once.
            </p>
            <AudioCapture
              active={active}
              token={token}
              disabled={busy}
              working={busy ? "Working out what happened…" : undefined}
              onBusy={setAudioBusy}
              onTranscript={(text) => {
                setWords(text);
                void read(text);
              }}
            />
            <label className="field">
              What happened
              <textarea
                rows={4}
                dir="auto"
                maxLength={2000}
                disabled={busy || audioBusy}
                value={words}
                onChange={(e) => setWords(e.target.value)}
                placeholder="Bilal ko 2 battery 52000 each udhaar pe di, Hamza ne 20000 cash diye, baqi jumme ko dega"
              />
            </label>
            <div>
              <button
                type="button"
                className="btn primary"
                disabled={busy || audioBusy || !words.trim()}
                onClick={() => void read(words)}
              >
                {busy ? "Reading…" : "Read my message"}
              </button>
            </div>
          </>
        )}
        <Failed message={error} />
      </section>
      {parts && !done && !empty && (
        <Summary key={parts.key} token={token} catalog={catalog} parts={parts} onRecorded={recorded} />
      )}
    </div>
  );
}
