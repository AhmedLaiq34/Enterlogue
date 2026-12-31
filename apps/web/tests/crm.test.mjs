import assert from "node:assert/strict";
import test from "node:test";
import { bundleOf, messageOf } from "../lib/crm.ts";

const amount = { amount_paisa: null, offered_paisa: 250000, amount_words: "25 sau" };
const parts = {
  text: "said",
  people: [
    { name: "Aslam", role: "customer", party_id: "a", choices: [], aliases: [], phone: null, phone_note: null, address: null },
    { name: "Ali", role: "customer", party_id: null, choices: [{ id: "b", name: "Ali Raza" }], aliases: [], phone: null, phone_note: null, address: null },
  ],
  trades: [{ words: "becha", person: 0 }],
  payments: [{ ...amount, person: 1, tender: null }],
  expenses: [],
  followups: [],
  unclear: [],
};
const draft = (party_id) => ({ id: "d", version: 2, payload: { party_id } });

test("nothing is sent while an entry is unread, unless it is left out", () => {
  const message = messageOf(parts, "k");
  assert.equal(bundleOf(message), null);
  message.trades[0].skip = true;
  assert.deepEqual(bundleOf(message).trades, []);
});

test("an amount or a person that is not settled is sent as unsettled", () => {
  const message = messageOf(parts, "k");
  message.trades[0].draft = draft(null);
  const sent = bundleOf(message);
  assert.deepEqual(sent.payments, [{ skip: false, person: 1, amount_paisa: null, tender: null }]);
  assert.deepEqual(sent.people.map((person) => person.undecided), [false, true]);
});

test("whoever the owner chose while editing a sale stands", () => {
  const message = messageOf(parts, "k");
  message.trades[0].draft = draft("b");
  assert.equal(bundleOf(message).trades[0].person, 0);
  message.trades[0].edited = true;
  assert.equal(bundleOf(message).trades[0].person, null);
});
