// Customer records and the parts of one spoken message, as the API sends them.
import { fromPkr, toPkr } from "./api.ts";
import type { Draft, EventKind, ExpenseCategory, Party, Payment, PaymentKind, Tender } from "./api.ts";

export type FollowupKind = "call" | "visit" | "promise" | "reminder" | "note";
export const followupKinds: Record<FollowupKind, string> = {
  call: "Call",
  visit: "Visit",
  promise: "Promise to pay",
  reminder: "Reminder sent",
  note: "Note",
};
export interface Followup {
  id: string;
  party_id: string;
  name: string;
  role: Party["role"];
  kind: FollowupKind;
  note: string | null;
  due_date: string | null;
  created_on: string;
  done: boolean;
}
export interface Ages {
  not_due_paisa: number;
  days_1_30_paisa: number;
  days_31_60_paisa: number;
  days_over_60_paisa: number;
}
export interface PartyRecord extends Party, Ages {
  phone: string | null;
  address: string | null;
  notes: string | null;
  payment_days: number | null;
  credit_limit_paisa: number | null;
  groups: string[];
  version: number;
  balance_paisa: number;
  overdue_paisa: number;
  over_limit: boolean;
  oldest_bill_date: string | null;
  oldest_due_date: string | null;
  days_late: number;
}
export interface PartyDetail extends PartyRecord {
  followups: Followup[];
}
export interface PartyOverview {
  today: string;
  default_payment_days: number;
  parties: PartyRecord[];
  followups: Followup[];
  totals: Ages & { balance_paisa: number; overdue_paisa: number };
}
export interface Reminder {
  text: string;
  phone: string | null;
  url: string | null;
}

// An amount is filled in only when the words held its digits; otherwise it is offered for a tap.
export interface SaidAmount {
  amount_paisa: number | null;
  offered_paisa: number | null;
  amount_words: string | null;
}
export interface SaidPerson {
  name: string;
  role: Party["role"];
  party_id: string | null;
  choices: { id: string; name: string }[];
  aliases: string[];
  phone: string | null;
  phone_note: string | null;
  address: string | null;
}
export interface SaidTrade {
  words: string;
  person: number | null; // the place in people
}
export interface SaidPayment extends SaidAmount {
  person: number | null;
  tender: Tender | null;
}
export interface SaidExpense extends SaidAmount {
  category: ExpenseCategory;
  tender: Tender | null;
  note: string | null;
}
export interface SaidFollowup {
  person: number | null;
  kind: FollowupKind;
  note: string | null;
  due_date: string | null;
  due_words: string | null;
}
export interface SaidParts {
  text: string;
  people: SaidPerson[];
  trades: SaidTrade[];
  payments: SaidPayment[];
  expenses: SaidExpense[];
  followups: SaidFollowup[];
  unclear: string[];
}

// A person needs a row of their own when they are new, still to be chosen, or their details were said.
export function needsCard(person: SaidPerson): boolean {
  return !person.party_id || !!person.phone || !!person.phone_note || !!person.address;
}

// The message as the owner has left it on screen. Amounts are kept as typed.
export interface PersonRow extends SaidPerson {
  skip: boolean;
  undecided: boolean; // several records could be meant and none is chosen
}
export interface TradeRow {
  words: string;
  person: number | null;
  skip: boolean;
  draft: Draft | null; // null until the entry reader has read it
  accepted: string[];
  edited: boolean;
}
export interface PaymentRow {
  said: SaidAmount;
  person: number | null;
  amount: string;
  tender: Tender | null;
  skip: boolean;
}
export interface ExpenseRow {
  said: SaidAmount;
  category: ExpenseCategory;
  amount: string;
  tender: Tender | null;
  note: string;
  skip: boolean;
}
export interface FollowupRow extends SaidFollowup {
  skip: boolean;
}
export interface Message {
  key: string; // names this message to the service, so that it is recorded once
  text: string;
  people: PersonRow[];
  trades: TradeRow[];
  payments: PaymentRow[];
  expenses: ExpenseRow[];
  followups: FollowupRow[];
  unclear: string[];
}

export function messageOf(parts: SaidParts, key: string): Message {
  return {
    key,
    text: parts.text,
    people: parts.people.map((person) => ({
      ...person,
      skip: false,
      undecided: !person.party_id && person.choices.length > 0,
    })),
    trades: parts.trades.map((trade) => ({ ...trade, skip: false, draft: null, accepted: [], edited: false })),
    payments: parts.payments.map((said) => ({
      said,
      person: said.person,
      amount: toPkr(said.amount_paisa),
      tender: said.tender,
      skip: false,
    })),
    expenses: parts.expenses.map((said) => ({
      said,
      category: said.category,
      amount: toPkr(said.amount_paisa),
      tender: said.tender,
      note: said.note ?? "",
      skip: false,
    })),
    followups: parts.followups.map((followup) => ({ ...followup, skip: false })),
    unclear: parts.unclear,
  };
}

// What is sent to be previewed and approved. Null while an entry is still being read.
export function bundleOf(message: Message) {
  if (message.trades.some((trade) => !trade.draft && !trade.skip)) return null;
  return {
    key: message.key,
    people: message.people.map((person) => ({
      skip: person.skip,
      party_id: person.party_id,
      undecided: person.undecided,
      name: person.name,
      role: person.role,
      aliases: person.aliases,
      phone: person.phone,
      address: person.address,
    })),
    trades: message.trades.flatMap((trade) =>
      trade.draft
        ? [
            {
              skip: trade.skip,
              draft_id: trade.draft.id,
              version: trade.draft.version,
              // Whoever the owner chose while editing the entry stands.
              person: trade.edited && trade.draft.payload.party_id ? null : trade.person,
              accepted: trade.accepted,
            },
          ]
        : [],
    ),
    payments: message.payments.map((payment) => ({
      skip: payment.skip,
      person: payment.person,
      amount_paisa: fromPkr(payment.amount),
      tender: payment.tender,
    })),
    expenses: message.expenses.map((expense) => ({
      skip: expense.skip,
      category: expense.category,
      amount_paisa: fromPkr(expense.amount),
      tender: expense.tender,
      note: expense.note.trim() || null,
    })),
    followups: message.followups.map((followup) => ({
      skip: followup.skip,
      person: followup.person,
      kind: followup.kind,
      note: followup.note?.trim() || null,
      due_date: followup.due_date || null,
    })),
  };
}
export type SpokenBundle = NonNullable<ReturnType<typeof bundleOf>>;

// The service's answer: each part's result in the order sent, and what would change.
export interface PartResult {
  skipped?: boolean;
  issues: string[];
}
export interface PersonResult extends PartResult {
  name?: string;
  role?: Party["role"];
  new?: boolean;
  changed?: boolean;
  phone?: string | null;
  address?: string | null;
  phone_before?: string | null;
  address_before?: string | null;
}
export interface TradeResult extends PartResult {
  kind?: "sale" | "purchase" | null;
  party?: string | null;
  lines?: {
    name: string | null;
    unit: string | null;
    quantity: string | null;
    unit_price_paisa: number | null;
    from_catalogue: boolean;
  }[];
  total_paisa?: number | null;
  due_paisa?: number | null;
  paid_paisa?: number | null;
  payments?: Payment[] | null;
  discount_paisa?: number | null;
  checks?: string[];
  warnings?: string[];
}
export interface PaymentResult extends PartResult {
  party?: string;
  kind?: PaymentKind;
}
export interface Changes {
  accounts: { account: Tender | "receivable" | "payable"; before: number; after: number }[];
  stock: { name: string; unit: string; before: string; after: string }[];
  parties: { name: string; role: Party["role"]; before: number; after: number }[];
}
export interface MessagePreview {
  parts: {
    people: PersonResult[];
    trades: TradeResult[];
    payments: PaymentResult[];
    expenses: PartResult[];
    followups: PartResult[];
  };
  changes: Changes;
  ready: boolean;
  digest: string;
}
export interface MessageReceipt {
  repeated: boolean; // an earlier approval of this message had already recorded it
  entries: { event_id: string; kind: EventKind; total_paisa: number; due_paisa: number; party: string | null }[];
  people: { id: string; name: string; role: Party["role"] }[];
  followups: Followup[];
}
