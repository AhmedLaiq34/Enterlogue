"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarClock, Check, CircleCheck, Sparkles, UserPlus } from "lucide-react";
import {
  api,
  sendJson,
  toPkr,
  type Catalog,
  type Draft,
  type EntryPreview,
  type Party,
  type Statement,
} from "../lib/api";
import {
  expenseFields,
  followupKinds,
  needsCard,
  partCount,
  type FollowupKind,
  type PartyDetail,
  type SaidAmount,
  type SaidExpense,
  type SaidFollowup,
  type SaidParts,
  type SaidPayment,
  type SaidPerson,
  type SaidTrade,
} from "../lib/crm";
import { expenseInput } from "../lib/entries";
import AudioCapture from "./AudioCapture";
import { Review } from "./Capture";
import EntryReview, { type ReviewStatus } from "./EntryReview";
import { ExpenseForm, otherEntryCheckpoint } from "./OtherEntries";
import PaymentReview from "./PaymentReview";

function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : "The request failed. Try again.";
}
const personName = (people: SaidPerson[], index: number | null, party?: Party) =>
  party?.name ?? (index === null ? null : people[index].name);

function Failed({ message, onRetry }: { message: string; onRetry?: () => void }) {
  if (!message) return null;
  return (
    <p className="error" role="alert">
      {message}{" "}
      {onRetry && (
        <button type="button" className="btn quiet" onClick={onRetry}>
          Try again
        </button>
      )}
    </p>
  );
}

function OfferedAmount({ said, onUse }: { said: SaidAmount; onUse: (pkr: string) => void }) {
  if (said.amount_paisa !== null) return null;
  return (
    <p className="notice">
      {said.amount_words ? `You said “${said.amount_words}”. ` : "Check the amount. "}
      {said.offered_paisa === null ? (
        "Type the amount."
      ) : (
        <button type="button" className="btn secondary" onClick={() => onUse(toPkr(said.offered_paisa))}>
          Use PKR {toPkr(said.offered_paisa)}
        </button>
      )}
    </p>
  );
}

// Someone new, someone to choose, or a known person whose phone or address was said.
function PersonCard({
  token,
  said,
  party,
  onChosen,
}: {
  token: string;
  said: SaidPerson;
  party?: Party;
  onChosen: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState(said.name);
  const [phone, setPhone] = useState(said.phone ?? "");
  const [address, setAddress] = useState(said.address ?? "");
  const [choosing, setChoosing] = useState(!said.party_id && said.choices.length > 0);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const role = said.role === "customer" ? "customer" : "supplier";
  const details = !!phone.trim() || !!address.trim();

  async function choose(id: string) {
    setBusy(true);
    setError("");
    try {
      await onChosen(id);
      setChoosing(false);
      if (!details && !said.phone_note) setSaved(true);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      let id = party?.id;
      if (!id) {
        const made = await api<Party>(
          token,
          "/api/parties",
          sendJson("POST", { name, role, aliases: said.aliases }),
        );
        id = made.id;
        await onChosen(id);
      }
      if (details) {
        // The rest of the profile is kept: the service replaces all of it.
        const now = await api<PartyDetail>(token, `/api/crm/parties/${id}`);
        await api(
          token,
          `/api/crm/parties/${id}/profile`,
          sendJson("PUT", {
            version: now.version,
            phone: phone.trim() || now.phone,
            address: address.trim() || now.address,
            notes: now.notes,
            payment_days: now.payment_days,
            credit_limit_paisa: now.credit_limit_paisa,
          }),
        );
      }
      setSaved(true);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const heading = party ? party.name : choosing ? `Who is ${said.name}?` : `New ${role}`;
  return (
    <section className="card stack" aria-label={`Details of ${said.name}`}>
      <div className="card-head">
        <div>
          <p className="eyebrow">{role === "customer" ? "Customer record" : "Supplier record"}</p>
          <h2 className="section-title">{heading}</h2>
        </div>
        {saved ? <CircleCheck size={25} aria-hidden /> : <UserPlus size={23} aria-hidden />}
      </div>
      {saved ? (
        <p role="status">{party?.name ?? name} is saved.</p>
      ) : choosing ? (
        <div className="offered" role="group" aria-label="Which one?">
          {said.choices.map((choice) => (
            <button
              key={choice.id}
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => void choose(choice.id)}
            >
              {choice.name}
            </button>
          ))}
          <button type="button" className="btn quiet" disabled={busy} onClick={() => setChoosing(false)}>
            Someone new
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={save}>
          <div className="fields">
            {!party && (
              <label className="field">
                Name
                <input required dir="auto" value={name} onChange={(e) => setName(e.target.value)} />
                {said.aliases.length > 0 && <small>Also found as {said.aliases.join(", ")}</small>}
              </label>
            )}
            <label className="field">
              Phone
              <input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
              {said.phone_note && <small>{said.phone_note}</small>}
            </label>
            <label className="field">
              Address
              <input dir="auto" value={address} onChange={(e) => setAddress(e.target.value)} />
            </label>
          </div>
          <div>
            <button type="submit" className="btn primary" disabled={busy || (!!party && !details)}>
              <Check size={16} aria-hidden />
              {busy ? "Saving…" : party ? "Save details" : `Add ${role}`}
            </button>
          </div>
        </form>
      )}
      <Failed message={error} />
    </section>
  );
}

function Waiting({ title, words, name }: { title: string; words?: string | null; name: string | null }) {
  return (
    <section className="card stack" aria-label={title}>
      <h2 className="section-title">{title}</h2>
      {words && <p dir="auto">{words}</p>}
      <p className="notice">
        {name ? `Save ${name} above first. This card then fills itself in.` : "Preparing…"}
      </p>
    </section>
  );
}

function TradeCard({
  token,
  catalog,
  transcript,
  said,
  party,
  waitingFor,
  turn,
  onPrepared,
  onPosted,
}: {
  token: string;
  catalog: Catalog;
  transcript: string;
  said: SaidTrade;
  party?: Party;
  waitingFor: string | null; // the person to save first
  turn: boolean; // sales are read one after another, because they share one per-minute allowance
  onPrepared: () => void;
  onPosted: () => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(false);
  const started = useRef(false);

  async function prepare() {
    if (started.current) return;
    started.current = true;
    setError("");
    try {
      setDraft(
        await api<Draft>(
          token,
          "/api/drafts",
          sendJson("POST", { text: said.words, original_transcript: transcript, party_id: party?.id }),
        ),
      );
    } catch (cause) {
      started.current = false;
      setError(errorText(cause));
    }
    onPrepared();
  }
  useEffect(() => {
    if (turn && !waitingFor && !error) void prepare();
    // prepare runs once; a failure waits for the owner to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, waitingFor]);

  if (closed) return null;
  if (draft)
    return (
      <Review
        token={token}
        catalog={catalog}
        onPosted={onPosted}
        initial={draft}
        transcript={transcript}
        onNew={() => setClosed(true)}
        closeLabel="Close this card"
        recovered={false}
      />
    );
  if (error)
    return (
      <section className="card stack" aria-label="Sale or purchase">
        <h2 className="section-title">Sale or purchase</h2>
        <p dir="auto">{said.words}</p>
        <Failed message={error} onRetry={() => void prepare()} />
      </section>
    );
  return <Waiting title="Sale or purchase" words={said.words} name={waitingFor} />;
}

function PaymentCard({
  token,
  said,
  party,
  waitingFor,
  onPosted,
}: {
  token: string;
  said: SaidPayment;
  party?: Party;
  waitingFor: string | null;
  onPosted: () => Promise<void>;
}) {
  const [statement, setStatement] = useState<Statement | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const id = party?.id;
  useEffect(() => {
    if (!id) return;
    let current = true;
    setError("");
    api<Statement>(token, `/api/parties/${id}/statement`)
      .then((next) => current && setStatement(next))
      .catch((cause) => current && setError(errorText(cause)));
    return () => {
      current = false;
    };
  }, [token, id, attempt]);
  if (error)
    return (
      <section className="card stack" aria-label="Payment">
        <Failed message={error} onRetry={() => setAttempt(attempt + 1)} />
      </section>
    );
  if (!statement)
    return said.person === null ? (
      <section className="card stack" aria-label="Payment">
        <h2 className="section-title">Payment</h2>
        <p className="notice">You did not say who paid. Enter it from Statements.</p>
      </section>
    ) : (
      <Waiting title="Payment" words={said.amount_words} name={waitingFor} />
    );
  return (
    <PaymentReview
      token={token}
      statement={statement}
      onPosted={onPosted}
      onLocked={() => {}}
      proposed={said}
    />
  );
}

function ExpenseCard({ token, said, onPosted }: { token: string; said: SaidExpense; onPosted: () => void }) {
  const [form, setForm] = useState(() => expenseFields(said));
  const [preview, setPreview] = useState<EntryPreview | null>(null);
  const [previewed, setPreviewed] = useState("");
  const [status, setStatus] = useState<ReviewStatus>("open");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(false);
  const started = useRef(false);

  async function check() {
    setBusy(true);
    setError("");
    try {
      const entry = expenseInput(form);
      setPreview(
        await api<EntryPreview>(
          token,
          preview ? `/api/entries/${preview.id}` : "/api/entries",
          preview ? sendJson("PUT", { version: preview.version, entry }) : sendJson("POST", entry),
        ),
      );
      setPreviewed(JSON.stringify(form));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (started.current || said.amount_paisa === null || !said.tender) return;
    started.current = true;
    void check();
    // Checked by itself once, when the words gave everything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (closed) return null;
  return (
    <>
      {status !== "posted" && (
        <section className="card stack" aria-label="Expense">
          <div>
            <p className="eyebrow">Expense</p>
            <h2 className="section-title">Shop expense</h2>
          </div>
          <OfferedAmount
            said={said}
            onUse={(amount) =>
              setForm({ ...form, amount, payments: said.tender ? { ...form.payments, [said.tender]: amount } : form.payments })
            }
          />
          {!said.tender && <p className="notice">You did not say how it was paid. Fill in cash, bank or wallet.</p>}
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void check();
            }}
          >
            <fieldset
              className="stack"
              disabled={busy || status !== "open"}
              style={{ border: 0, padding: 0, margin: 0 }}
            >
              <ExpenseForm form={form} onChange={setForm} />
            </fieldset>
            <div>
              <button type="submit" className="btn secondary" disabled={busy || status !== "open"}>
                {busy ? "Checking…" : preview ? "Refresh preview" : "Preview expense"}
              </button>
            </div>
          </form>
          <Failed message={error} />
        </section>
      )}
      {preview && (
        <EntryReview
          key={`${preview.id}:${preview.version}`}
          token={token}
          preview={preview}
          saved={{ preview, entry: { kind: "expense", form } }}
          checkpoint={otherEntryCheckpoint}
          recovered={false}
          changed={previewed !== JSON.stringify(form)}
          onPosted={onPosted}
          onStatus={setStatus}
          onNew={() => setClosed(true)}
          closeLabel="Close this card"
        />
      )}
    </>
  );
}

function FollowupCard({
  token,
  said,
  party,
  waitingFor,
}: {
  token: string;
  said: SaidFollowup;
  party?: Party;
  waitingFor: string | null;
}) {
  const [kind, setKind] = useState<FollowupKind>(said.kind);
  const [note, setNote] = useState(said.note ?? "");
  const [due, setDue] = useState(said.due_date ?? "");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !party) return;
    setBusy(true);
    setError("");
    try {
      await api(
        token,
        "/api/crm/followups",
        sendJson("POST", { party_id: party.id, kind, note: note.trim() || null, due_date: due || null }),
      );
      setSaved(true);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card stack" aria-label="Follow-up">
      <div className="card-head">
        <div>
          <p className="eyebrow">Follow-up</p>
          <h2 className="section-title">{party?.name ?? waitingFor ?? "Follow-up"}</h2>
        </div>
        {saved ? <CircleCheck size={25} aria-hidden /> : <CalendarClock size={23} aria-hidden />}
      </div>
      {saved ? (
        <p role="status">Saved{due && ` for ${due}`}. It is in Customers.</p>
      ) : (
        <form className="stack" onSubmit={save}>
          <div className="fields">
            <label className="field">
              Follow-up type
              <select value={kind} onChange={(e) => setKind(e.target.value as FollowupKind)}>
                {(["call", "visit", "promise", "note"] as const).map((id) => (
                  <option key={id} value={id}>
                    {followupKinds[id]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Due date
              <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
              {said.due_words && <small dir="auto">You said “{said.due_words}”.</small>}
            </label>
          </div>
          <label className="field">
            Follow-up note
            <input dir="auto" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {!party && (
            <p className="notice">
              {waitingFor ? `Save ${waitingFor} above first.` : "You did not say who this is about. Add it from Customers."}
            </p>
          )}
          <div>
            <button type="submit" className="btn primary" disabled={busy || !party}>
              <Check size={16} aria-hidden />
              {busy ? "Saving…" : "Save follow-up"}
            </button>
          </div>
        </form>
      )}
      <Failed message={error} />
    </section>
  );
}

function Parts({
  token,
  catalog,
  parts,
  onChanged,
}: {
  token: string;
  catalog: Catalog;
  parts: SaidParts;
  onChanged: () => Promise<void>;
}) {
  const [chosen, setChosen] = useState<(string | null)[]>(() => parts.people.map((person) => person.party_id));
  const [prepared, setPrepared] = useState(0);
  const quietly = () => void onChanged().catch(() => {}); // the page shows a failed refresh itself
  const partyOf = (index: number | null) =>
    index === null ? undefined : catalog.parties.find((party) => party.id === chosen[index]);
  const waitingFor = (index: number | null) => (partyOf(index) ? null : personName(parts.people, index));

  return (
    <>
      {parts.people.map(
        (person, i) =>
          needsCard(person) && (
            <PersonCard
              key={"person" + i}
              token={token}
              said={person}
              party={partyOf(i)}
              onChosen={async (id) => {
                setChosen((current) => current.map((was, n) => (n === i ? id : was)));
                await onChanged();
              }}
            />
          ),
      )}
      {parts.trades.map((trade, i) => (
        <TradeCard
          key={"trade" + i}
          token={token}
          catalog={catalog}
          transcript={parts.text}
          said={trade}
          party={partyOf(trade.person)}
          waitingFor={waitingFor(trade.person)}
          turn={i <= prepared || parts.trades.slice(0, i).every((other) => !!waitingFor(other.person))}
          onPrepared={() => setPrepared((count) => Math.max(count, i + 1))}
          onPosted={quietly}
        />
      ))}
      {parts.payments.map((payment, i) => (
        <PaymentCard
          key={"payment" + i}
          token={token}
          said={payment}
          party={partyOf(payment.person)}
          waitingFor={waitingFor(payment.person)}
          onPosted={onChanged}
        />
      ))}
      {parts.expenses.map((expense, i) => (
        <ExpenseCard key={"expense" + i} token={token} said={expense} onPosted={quietly} />
      ))}
      {parts.followups.map((followup, i) => (
        <FollowupCard
          key={"followup" + i}
          token={token}
          said={followup}
          party={partyOf(followup.person)}
          waitingFor={waitingFor(followup.person)}
        />
      ))}
      {parts.unclear.length > 0 && (
        <section className="card stack" aria-label="Not recorded">
          <h2 className="section-title">Not recorded</h2>
          <p>These were not turned into a card. Enter them yourself if they matter.</p>
          <ul>
            {parts.unclear.map((note, i) => (
              <li key={i} dir="auto">
                {note}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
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
  const [parts, setParts] = useState<(SaidParts & { key: number }) | null>(null);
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
      setParts((was) => ({ ...next, key: (was?.key ?? 0) + 1 }));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const count = parts ? partCount(parts) : 0;
  return (
    <div className="stack">
      <section className="card stack">
        <div className="card-head">
          <div>
            <p className="eyebrow">Books and customers together</p>
            <h2 className="section-title">Say what happened</h2>
          </div>
          <Sparkles size={23} aria-hidden />
        </div>
        {parts ? (
          <>
            <div className="source-text">
              <strong>Your words</strong>
              <p dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {parts.text}
              </p>
            </div>
            <p role="status">
              {count === 0
                ? "Nothing to record was found in these words."
                : `${count} ${count === 1 ? "card" : "cards"} to check. Nothing is recorded until you approve it.`}
            </p>
            <div>
              <button
                type="button"
                className="btn secondary"
                onClick={() => {
                  setParts(null);
                  setWords("");
                }}
              >
                New message
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              Sales, purchases, payments, expenses, new customers and promises to pay, all in one message. Each becomes a
              card you approve.
            </p>
            <AudioCapture
              active={active}
              token={token}
              disabled={busy}
              automatic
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
                {busy ? "Reading…" : "Make the cards"}
              </button>
            </div>
          </>
        )}
        <Failed message={error} />
      </section>
      {parts && <Parts key={parts.key} token={token} catalog={catalog} parts={parts} onChanged={onChanged} />}
    </div>
  );
}
