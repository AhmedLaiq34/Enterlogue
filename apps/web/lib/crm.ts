// Customer records and the parts of one spoken message, as the API sends them.
import type { ExpenseCategory, Party, Tender } from "./api.ts";
import { emptyExpense, noTenders, type ExpenseFields } from "./entries.ts";
import { toPkr } from "./api.ts";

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

export function expenseFields(said: SaidExpense): ExpenseFields {
  const amount = toPkr(said.amount_paisa);
  return {
    ...emptyExpense,
    category: said.category,
    amount,
    note: said.note ?? "",
    payments: said.tender ? { ...noTenders, [said.tender]: amount } : noTenders,
  };
}

// The cards to show for the people: someone new, someone to choose, or someone whose details were said.
export function needsCard(person: SaidPerson): boolean {
  return !person.party_id || !!person.phone || !!person.phone_note || !!person.address;
}
export function partCount(parts: SaidParts): number {
  return (
    parts.people.filter(needsCard).length +
    parts.trades.length +
    parts.payments.length +
    parts.expenses.length +
    parts.followups.length
  );
}
