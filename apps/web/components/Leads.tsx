"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MessageCircle, Plus } from "lucide-react";
import { api, fromPkr, money, sendJson, toPkr, type Party } from "../lib/api";
import { errorMessage } from "../lib/errorMessage";
import { useCan } from "../lib/session";

const stages = [
  ["new", "New"],
  ["contacted", "Contacted"],
  ["quoted", "Price given"],
  ["won", "Became a customer"],
  ["lost", "Lost"],
] as const;
type Stage = (typeof stages)[number][0];
interface Lead {
  id: string;
  name: string;
  phone: string | null;
  wants: string | null;
  value_paisa: number | null;
  stage: Stage;
  next_date: string | null;
  party_id: string | null;
  version: number;
  created_on: string;
}

const blank = { name: "", phone: "", wants: "", value: "", next: "" };
const fieldsOf = (lead: Lead) => ({
  name: lead.name,
  phone: lead.phone ?? "",
  wants: lead.wants ?? "",
  value: toPkr(lead.value_paisa),
  next: lead.next_date ?? "",
});
function bodyOf(form: typeof blank) {
  const value_paisa = form.value.trim() ? fromPkr(form.value) : null;
  if (form.value.trim() && value_paisa === null) throw new Error("Enter the value in PKR.");
  return {
    name: form.name.trim(),
    phone: form.phone.trim() || null,
    wants: form.wants.trim() || null,
    value_paisa,
    next_date: form.next || null,
  };
}

function Fields({ form, onChange }: { form: typeof blank; onChange: (form: typeof blank) => void }) {
  const set = (patch: Partial<typeof blank>) => onChange({ ...form, ...patch });
  return (
    <>
      <div className="fields">
        <label className="field">
          Lead’s name
          <input dir="auto" required maxLength={160} value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          Phone
          <input inputMode="tel" maxLength={40} placeholder="0300 1234567" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
        </label>
        <label className="field">
          Likely value (PKR)
          <input inputMode="decimal" value={form.value} onChange={(e) => set({ value: e.target.value })} />
        </label>
        <label className="field">
          Contact next on
          <input type="date" value={form.next} onChange={(e) => set({ next: e.target.value })} />
        </label>
      </div>
      <label className="field">
        What they want
        <input dir="auto" maxLength={500} value={form.wants} onChange={(e) => set({ wants: e.target.value })} />
      </label>
    </>
  );
}

function LeadRow({
  lead,
  today,
  customers,
  onSave,
}: {
  lead: Lead;
  today: string;
  customers: Party[];
  onSave: (lead: Lead, patch: object) => Promise<boolean>;
}) {
  const writes = useCan("entry.draft");
  const adds = useCan("catalogue.write"); // winning a lead makes a customer
  const [form, setForm] = useState<typeof blank | null>(null);
  const [winning, setWinning] = useState(false);
  const [party, setParty] = useState("");
  const done = lead.stage === "won";
  return (
    <li aria-label={lead.name}>
      <div className="stack" style={{ flex: 1 }}>
        <div className="said-line">
          <div>
            <strong dir="auto" style={{ marginLeft: 0 }}>
              {lead.name}
            </strong>
            <div className="said-detail">
              {lead.wants && <span dir="auto">{lead.wants}</span>}
              {lead.value_paisa !== null && <span>Worth {money(lead.value_paisa)}</span>}
              {lead.next_date && lead.stage !== "won" && lead.stage !== "lost" && (
                <span className={lead.next_date < today ? "late-amount" : undefined}>
                  Contact on {lead.next_date}
                  {lead.next_date < today ? ", late" : lead.next_date === today ? ", today" : ""}
                </span>
              )}
            </div>
          </div>
          <div className="toolbar">
            {lead.phone && (
              <a className="btn quiet" href={`https://wa.me/${lead.phone.slice(1)}`} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={15} aria-hidden /> WhatsApp
              </a>
            )}
            {writes && !done && (
              <>
                <select
                  aria-label={`Stage of ${lead.name}`}
                  value={winning ? "won" : lead.stage}
                  onChange={(e) => {
                    const stage = e.target.value as Stage;
                    setWinning(stage === "won");
                    if (stage !== "won") void onSave(lead, { stage });
                  }}
                >
                  {stages.filter(([id]) => adds || id !== "won").map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn quiet" onClick={() => setForm(form ? null : fieldsOf(lead))}>
                  {form ? "Close" : "Edit"}
                </button>
              </>
            )}
          </div>
        </div>
        {winning && !done && (
          <div className="toolbar">
            <select aria-label="Which customer" value={party} onChange={(e) => setParty(e.target.value)}>
              <option value="">Add as a new customer</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  Already in the list: {customer.name}
                </option>
              ))}
            </select>
            <button type="button" className="btn primary" onClick={() => void onSave(lead, { stage: "won", party_id: party || null })}>
              Make customer
            </button>
          </div>
        )}
        {form && (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void (async () => {
                if (await onSave(lead, { form })) setForm(null);
              })();
            }}
          >
            <Fields form={form} onChange={setForm} />
            <div>
              <button type="submit" className="btn primary">
                Save lead
              </button>
            </div>
          </form>
        )}
      </div>
    </li>
  );
}

// People who may buy, by how far it has got.
export default function Leads({ token, customers, onCustomer }: { token: string; customers: Party[]; onCustomer: () => void }) {
  const writes = useCan("entry.draft");
  const [data, setData] = useState<{ today: string; leads: Lead[] } | null>(null);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => setData(await api(token, "/api/leads")), [token]);
  useEffect(() => {
    load().catch((cause) => setError(errorMessage(cause)));
  }, [load]);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function add(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    void run(async () => {
      await api(token, "/api/leads", sendJson("POST", bodyOf(form)));
      setForm(blank);
    });
  }
  const save = (lead: Lead, patch: { form?: typeof blank; stage?: Stage; party_id?: string | null }) =>
    run(async () => {
      const body = { ...bodyOf(patch.form ?? fieldsOf(lead)), version: lead.version, stage: patch.stage ?? lead.stage, party_id: patch.party_id ?? null };
      await api(token, `/api/leads/${lead.id}`, sendJson("PUT", body));
      if (patch.stage === "won") onCustomer();
    });
  const open = data?.leads.filter((lead) => lead.stage !== "won" && lead.stage !== "lost") ?? [];
  return (
    <div className="stack">
      {data && (
        <div className="metric-grid">
          <article className="card metric-card">
            <h3>Open leads</h3>
            <strong>{open.length}</strong>
          </article>
          <article className="card metric-card">
            <h3>They may be worth</h3>
            <strong>{money(open.reduce((sum, lead) => sum + (lead.value_paisa ?? 0), 0))}</strong>
          </article>
          <article className="card metric-card">
            <h3>To contact now</h3>
            <strong>{open.filter((lead) => lead.next_date && lead.next_date <= data.today).length}</strong>
          </article>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {writes && (
        <section className="card" aria-label="New lead">
          <form className="stack" onSubmit={add}>
            <h2 className="section-title">Someone who may buy</h2>
            <Fields form={form} onChange={setForm} />
            <div>
              <button type="submit" className="btn primary" disabled={busy}>
                <Plus size={16} aria-hidden /> Add lead
              </button>
            </div>
          </form>
        </section>
      )}
      {stages.map(([id, label]) => {
        const rows = data?.leads.filter((lead) => lead.stage === id) ?? [];
        return (
          rows.length > 0 && (
            <section className="card" key={id} aria-label={label}>
              <div className="card-head">
                <h2 className="section-title">{label}</h2>
                <span className="badge">{rows.length}</span>
              </div>
              <ul className="followups">
                {rows.map((lead) => (
                  <LeadRow key={`${lead.id}:${lead.version}`} lead={lead} today={data!.today} customers={customers} onSave={save} />
                ))}
              </ul>
            </section>
          )
        );
      })}
    </div>
  );
}
