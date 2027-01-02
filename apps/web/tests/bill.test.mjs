import assert from "node:assert/strict";
import test from "node:test";
import { pdfOf } from "../lib/bill.ts";

test("the bill is a well-formed one-page PDF around the picture", () => {
  const picture = Uint8Array.from([0xff, 0xd8, 0, 10, 13, 200, 0xff, 0xd9]);
  const pdf = Buffer.from(pdfOf(picture, [1600, 2000]));
  const text = pdf.toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4\n") && text.endsWith("%%EOF\n"));
  assert.match(text, /MediaBox \[0 0 420 525\]/);
  assert.ok(pdf.includes(Buffer.from(picture)));
  // Every entry of the table, and the table itself, is where the file says it is.
  const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
  assert.equal(offsets.length, 5);
  offsets.forEach((at, i) => assert.ok(text.slice(at).startsWith(`${i + 1} 0 obj\n`)));
  assert.ok(text.slice(Number(/startxref\n(\d+)/.exec(text)[1])).startsWith("xref\n"));
});
