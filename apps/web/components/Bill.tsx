"use client";

import { useEffect, useState } from "react";
import { Download, MessageCircle, Share2 } from "lucide-react";
import { api, money, type ReceiptRecord } from "../lib/api";
import { billFile, billNumber } from "../lib/bill";
import type { PartyDetail } from "../lib/crm";
import { errorMessage } from "../lib/errorMessage";

// The bill of a sale: a PDF to share from a phone, or to download and attach on a computer.
export function BillActions({ token, receipt }: { token: string; receipt: ReceiptRecord }) {
  const [sharing, setSharing] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const party = receipt.party_id;
  useEffect(() => {
    const probe = new File([""], "bill.pdf", { type: "application/pdf" });
    setSharing(!!navigator.canShare?.({ files: [probe] }));
  }, []);
  useEffect(() => {
    if (!party) return;
    let current = true;
    api<PartyDetail>(token, `/api/crm/parties/${party}`).then(
      (record) => current && setPhone(record.phone),
      (cause) => current && setError(errorMessage(cause)),
    );
    return () => {
      current = false;
    };
  }, [token, party]);

  async function make(share: boolean) {
    setBusy(true);
    setError("");
    try {
      const file = await billFile(receipt);
      if (share) await navigator.share({ files: [file], title: `Bill from ${receipt.shop_name}` });
      else {
        const url = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(errorMessage(cause)); // closed the share sheet
    } finally {
      setBusy(false);
    }
  }
  const words =
    `${receipt.shop_name}: bill ${billNumber(receipt.event_id)}, ${receipt.business_date}, ` +
    `total ${money(receipt.total_paisa)}, balance on this bill ${money(receipt.due_paisa)}.`;
  return (
    <section className="stack" aria-label="Bill for the customer">
      <h3>Bill for the customer</h3>
      <div className="toolbar">
        {sharing && (
          <button type="button" className="btn primary" disabled={busy} onClick={() => void make(true)}>
            <Share2 size={16} aria-hidden /> Share PDF bill
          </button>
        )}
        <button type="button" className={`btn ${sharing ? "secondary" : "primary"}`} disabled={busy} onClick={() => void make(false)}>
          <Download size={16} aria-hidden /> Download PDF bill
        </button>
        {phone && (
          <a
            className="btn secondary"
            href={`https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(words)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle size={16} aria-hidden /> Open WhatsApp chat
          </a>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
