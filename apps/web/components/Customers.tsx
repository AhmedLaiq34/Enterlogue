"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarCheck, Check, MessageCircle, RefreshCw } from "lucide-react";
import MessageRound from "./MessageRound";
import { useCan } from "../lib/session";
import { api, fromPkr, money, sendJson, toPkr, type Party } from "../lib/api";
import {
  followupKinds,
  type Followup,
  type FollowupKind,
  type PartyDetail,
  type PartyOverview,
  type Reminder,
} from "../lib/crm";

function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : "The request failed. Try again.";
}
const languages = [
  ["roman_urdu", "Roman Urdu"],
  ["urdu", "اردو"],
  ["english", "English"],
] as const;

function FollowupList({
  items,
  today,
  named,
  busy,
  onDone,
}: {
  items: Followup[];
  today: string;
  named?: boolean;
  busy: boolean;
  onDone: (id: string) => void;
}) {
  const writes = useCan("entry.draft");
  return (
    <ul className="followups">
      {items.map((item) => (
        <li key={item.id}>
          <div>
            <strong>
              {named && `${item.name} · `}
              {followupKinds[item.kind]}
            </strong>
            {item.note && <p dir="auto">{item.note}</p>}
            <small>
              {item.due_date
                ? `Due ${item.due_date}${!item.done && item.due_date < today ? ", late" : item.due_date === today ? ", today" : ""}`
                : `Written ${item.created_on}`}
            </small>
          </div>
          {item.done ? (
            <span className="badge">Done</span>
          ) : (
            writes &&
            item.due_date && (
              <button type="button" className="btn secondary" disabled={busy} onClick={() => onDone(item.id)}>
                <Check size={15} aria-hidden /> Done
              </button>
            )
          )}
        </li>
      ))}
    </ul>
  );
}

function ReminderPanel({ token, party, onSent }: { token: string; party: PartyDetail; onSent: () => void }) {
  const [language, setLanguage] = useState<(typeof languages)[number][0]>("roman_urdu");
  const [reminder, setReminder] = useState<Reminder | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setReminder(null);
    setError("");
    api<Reminder>(token, `/api/crm/parties/${party.id}/reminder?language=${language}`)
      .then((next) => current && setReminder(next))
      .catch((cause) => current && setError(errorText(cause)));
    return () => {
      current = false;
    };
  }, [token, party.id, party.phone, party.balance_paisa, party.overdue_paisa, language]);

  return (
    <section className="card stack" aria-label="Payment reminder">
      <h2 className="section-title">Payment reminder</h2>
      <div className="toolbar" role="group" aria-label="Reminder language">
        {languages.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`btn ${language === id ? "primary" : "secondary"}`}
            aria-pressed={language === id}
            onClick={() => setLanguage(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {reminder && (
        <>
          <p className="notice" dir="auto">
            {reminder.text}
          </p>
          {reminder.url ? (
            <div>
              <a className="btn primary" href={reminder.url} target="_blank" rel="noopener noreferrer" onClick={onSent}>
                <MessageCircle size={16} aria-hidden /> Open in WhatsApp
              </a>
            </div>
          ) : (
            <p>Add a phone number to send this on WhatsApp.</p>
          )}
          <small>WhatsApp opens with the message ready. You press Send there.</small>
        </>
      )}
    </section>
  );
}

function ProfileForm({
  token,
  party,
  defaultDays,
  onSaved,
}: {
  token: string;
  party: PartyDetail;
  defaultDays: number;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    phone: party.phone ?? "",
    address: party.address ?? "",
    days: party.payment_days?.toString() ?? "",
    limit: toPkr(party.credit_limit_paisa),
    notes: party.notes ?? "",
    groups: party.groups.join(", "),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<typeof form>) => setForm((was) => ({ ...was, ...patch }));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const limit = form.limit.trim() ? fromPkr(form.limit) : null;
      if (form.limit.trim() && limit === null) throw new Error("Enter the credit limit in PKR.");
      if (form.days.trim() && !/^\d{1,3}$/.test(form.days.trim()))
        throw new Error("Enter the days to pay as a whole number.");
      await api(
        token,
        `/api/crm/parties/${party.id}/profile`,
        sendJson("PUT", {
          version: party.version,
          phone: form.phone.trim() || null,
          address: form.address.trim() || null,
          notes: form.notes.trim() || null,
          payment_days: form.days.trim() ? Number(form.days) : null,
          credit_limit_paisa: limit,
          groups: form.groups.split(",").map((name) => name.trim()).filter(Boolean),
        }),
      );
      onSaved();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card stack" aria-label="Contact and terms">
      <h2 className="section-title">Contact and terms</h2>
      <form className="stack" onSubmit={save}>
        <div className="fields">
          <label className="field">
            Phone
            <input
              inputMode="tel"
              placeholder="0300 1234567"
              value={form.phone}
              onChange={(e) => set({ phone: e.target.value })}
            />
          </label>
          <label className="field">
            Address
            <input dir="auto" maxLength={300} value={form.address} onChange={(e) => set({ address: e.target.value })} />
          </label>
          <label className="field">
            Days to pay
            <input
              inputMode="numeric"
              placeholder={`${defaultDays} if left empty`}
              value={form.days}
              onChange={(e) => set({ days: e.target.value })}
            />
          </label>
          {party.role === "customer" && (
            <label className="field">
              Credit limit (PKR)
              <input
                inputMode="decimal"
                placeholder="No limit"
                value={form.limit}
                onChange={(e) => set({ limit: e.target.value })}
              />
            </label>
          )}
          <label className="field">
            Groups
            <input dir="auto" placeholder="Dealers, Eid list" value={form.groups} onChange={(e) => set({ groups: e.target.value })} />
            <small>Separate groups with commas.</small>
          </label>
        </div>
        <label className="field">
          Notes
          <textarea
            dir="auto"
            rows={2}
            maxLength={2000}
            value={form.notes}
            onChange={(e) => set({ notes: e.target.value })}
          />
          <small>Notes and phone numbers saved here are never sent to the AI.</small>
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Save details"}
          </button>
        </div>
      </form>
    </section>
  );
}

function FollowupForm({ token, partyId, onSaved }: { token: string; partyId: string; onSaved: () => void }) {
  const [kind, setKind] = useState<FollowupKind>("call");
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(
        token,
        "/api/crm/followups",
        sendJson("POST", { party_id: partyId, kind, note: note.trim() || null, due_date: due || null }),
      );
      setNote("");
      setDue("");
      onSaved();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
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
        </label>
      </div>
      <label className="field">
        Follow-up note
        <input dir="auto" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div>
        <button type="submit" className="btn secondary" disabled={busy}>
          {busy ? "Saving…" : "Add follow-up"}
        </button>
      </div>
    </form>
  );
}

export default function Customers({ token, onStatement }: { token: string; onStatement: (partyId: string) => void }) {
  const writes = useCan("entry.draft");
  const edits = useCan("catalogue.write");
  const [role, setRole] = useState<Party["role"]>("customer");
  const [data, setData] = useState<PartyOverview | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [group, setGroup] = useState("");
  const [messaging, setMessaging] = useState(false);
  const [party, setParty] = useState<PartyDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const detail = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const request = ++latest.current;
    setBusy(true);
    setError("");
    try {
      const [overview, record] = await Promise.all([
        api<PartyOverview>(token, `/api/crm/parties?role=${role}`),
        selected ? api<PartyDetail>(token, `/api/crm/parties/${selected}`) : null,
      ]);
      if (request !== latest.current) return;
      setData(overview);
      setParty(record);
    } catch (cause) {
      if (request === latest.current) setError(errorText(cause));
    } finally {
      if (request === latest.current) setBusy(false);
    }
  }, [token, role, selected]);
  useEffect(() => {
    void load();
  }, [load]);
  const opened = party?.id;
  useEffect(() => {
    if (opened) detail.current?.scrollIntoView({ block: "start" });
  }, [opened]);

  async function finish(id: string) {
    setBusy(true);
    try {
      await api(token, `/api/crm/followups/${id}/done`, sendJson("POST", {}));
      await load();
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  }
  async function logReminder(id: string) {
    try {
      await api(
        token,
        "/api/crm/followups",
        sendJson("POST", { party_id: id, kind: "reminder", note: "Opened a WhatsApp payment reminder" }),
      );
      await load();
    } catch (cause) {
      setError("The reminder was not logged. " + errorText(cause));
    }
  }

  const customers = role === "customer";
  const groups = Array.from(new Set(data?.parties.flatMap((row) => row.groups) ?? [])).sort();
  const rows = data?.parties.filter((row) => !group || row.groups.includes(group)) ?? [];
  const due = data?.followups.filter((item) => item.due_date !== null && item.due_date <= data.today) ?? [];
  const later = data?.followups.filter((item) => item.due_date !== null && item.due_date > data.today) ?? [];
  return (
    <div className="stack">
      <div className="toolbar">
        <div className="toolbar" role="group" aria-label="Records shown">
          {(["customer", "supplier"] as const).map((id) => (
            <button
              key={id}
              type="button"
              className={`btn ${role === id ? "primary" : "secondary"}`}
              aria-pressed={role === id}
              onClick={() => {
                setRole(id);
                setSelected(null);
                setData(null);
                setGroup("");
                setMessaging(false);
              }}
            >
              {id === "customer" ? "Who owes me" : "Whom I owe"}
            </button>
          ))}
        </div>
        {groups.length > 0 && (
          <select aria-label="Group" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">Every group</option>
            {groups.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        {writes && customers && (
          <button type="button" className="btn secondary" aria-expanded={messaging} onClick={() => setMessaging(!messaging)}>
            <MessageCircle size={15} aria-hidden /> Message customers
          </button>
        )}
        <button type="button" className="btn quiet" disabled={busy} onClick={() => void load()}>
          <RefreshCw size={15} aria-hidden /> Refresh
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!data && busy && <p role="status">Loading…</p>}
      {data && messaging && (
        <MessageRound key={group} token={token} customers={rows} group={group} onReminded={(id) => void logReminder(id)} />
      )}
      {data && (
        <>
          <div className="metric-grid">
            <article className="card metric-card">
              <h3>{customers ? "Customers owe you" : "You owe suppliers"}</h3>
              <strong>{money(data.totals.balance_paisa)}</strong>
            </article>
            <article className="card metric-card">
              <h3>Past the due date</h3>
              <strong>{money(data.totals.overdue_paisa)}</strong>
            </article>
            <article className="card metric-card">
              <h3>Follow-ups due</h3>
              <strong>{due.length}</strong>
            </article>
          </div>
          {data.followups.length > 0 && (
            <section className="card" aria-label="Follow-ups to do">
              <div className="card-head">
                <h2 className="section-title">Follow-ups to do</h2>
                <CalendarCheck size={22} aria-hidden />
              </div>
              <FollowupList named items={[...due, ...later]} today={data.today} busy={busy} onDone={finish} />
            </section>
          )}
          <section className="card" aria-label="Balances by age">
            <div className="card-head">
              <h2 className="section-title">{customers ? "Who owes me" : "Whom I owe"}</h2>
            </div>
            {data.parties.length === 0 ? (
              <p className="empty">Add a {role} in Catalogue, or say their name in Speak once.</p>
            ) : (
              <div className="table-wrap" role="region" aria-label="Balances by age table" tabIndex={0}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Balance</th>
                      <th scope="col">Not due</th>
                      <th scope="col">1–30 days late</th>
                      <th scope="col">31–60 days late</th>
                      <th scope="col">Over 60 days late</th>
                      <th scope="col">Oldest unpaid bill</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <th scope="row">
                          <button
                            type="button"
                            className="text-btn"
                            aria-pressed={selected === row.id}
                            onClick={() => setSelected(row.id)}
                          >
                            {row.name}
                          </button>
                          {row.over_limit && <span className="badge late">Over limit</span>}
                          {row.groups.length > 0 && <small className="groups">{row.groups.join(", ")}</small>}
                        </th>
                        <td>{money(row.balance_paisa)}</td>
                        {[row.not_due_paisa, row.days_1_30_paisa, row.days_31_60_paisa, row.days_over_60_paisa].map(
                          (paisa, i) => (
                            <td key={i} className={i && paisa ? "late-amount" : undefined}>
                              {paisa ? money(paisa) : "—"}
                            </td>
                          ),
                        )}
                        <td>
                          {row.oldest_bill_date ?? "—"}
                          {row.days_late > 0 && ` (${row.days_late} days late)`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <small>
              A bill is late once the days to pay have passed: each {role}&apos;s own, or {data.default_payment_days} days
              when none are set.
            </small>
          </section>
        </>
      )}
      {data && party && party.id === selected && (
        <div className="stack" ref={detail}>
          <section className="card stack" aria-label={`Record of ${party.name}`}>
            <div className="card-head">
              <div>
                <p className="eyebrow">{customers ? "Customer" : "Supplier"}</p>
                <h2 className="section-title">{party.name}</h2>
              </div>
              <button type="button" className="btn secondary" onClick={() => onStatement(party.id)}>
                Open statement
              </button>
            </div>
            <dl className="receipt-totals">
              <div>
                <dt>Balance</dt>
                <dd>{money(party.balance_paisa)}</dd>
              </div>
              <div>
                <dt>Past the due date</dt>
                <dd>{money(party.overdue_paisa)}</dd>
              </div>
            </dl>
          </section>
          {writes && customers && party.balance_paisa > 0 && (
            <ReminderPanel token={token} party={party} onSent={() => void logReminder(party.id)} />
          )}
          <section className="card stack" aria-label="Follow-ups">
            <h2 className="section-title">Follow-ups</h2>
            {writes && <FollowupForm key={party.id} token={token} partyId={party.id} onSaved={() => void load()} />}
            {party.followups.length > 0 && (
              <FollowupList items={party.followups} today={data.today} busy={busy} onDone={finish} />
            )}
          </section>
          {edits && <ProfileForm
            key={`${party.id}:${party.version}`}
            token={token}
            party={party}
            defaultDays={data.default_payment_days}
            onSaved={() => void load()}
          />}
        </div>
      )}
    </div>
  );
}
