"use client";

import { useEffect, useState } from "react";
import { Check, MessageCircle } from "lucide-react";
import { api, money } from "../lib/api";
import type { PartyRecord } from "../lib/crm";
import { errorMessage } from "../lib/errorMessage";

interface Due {
  party_id: string;
  name: string;
  groups: string[];
  overdue_paisa: number;
  last_reminded: string | null;
  url: string | null;
}
const languages = [
  ["roman_urdu", "Roman Urdu"],
  ["urdu", "اردو"],
  ["english", "English"],
] as const;

// Many customers, one after another: each link opens WhatsApp with that person's message ready, and the owner
// presses Send there. Nothing is sent by Enterlogue.
export default function MessageRound({
  token,
  customers,
  group,
  onReminded,
}: {
  token: string;
  customers: PartyRecord[]; // those shown, already filtered by group
  group: string;
  onReminded: (partyId: string) => void;
}) {
  const [mode, setMode] = useState<"late" | "own">("late");
  const [language, setLanguage] = useState<(typeof languages)[number][0]>("roman_urdu");
  const [due, setDue] = useState<Due[] | null>(null);
  const [words, setWords] = useState("Assalam o Alaikum {name}. ");
  const [opened, setOpened] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (mode !== "late") return;
    let current = true;
    setError("");
    api<Due[]>(token, `/api/crm/reminders?language=${language}`).then(
      (rows) => current && setDue(rows),
      (cause) => current && setError(errorMessage(cause)),
    );
    return () => {
      current = false;
    };
  }, [token, mode, language]);

  const rows =
    mode === "late"
      ? (due ?? [])
          .filter((row) => !group || row.groups.includes(group))
          .map((row) => ({
            id: row.party_id,
            name: row.name,
            about: `${money(row.overdue_paisa)} late${row.last_reminded ? `, last reminded ${row.last_reminded}` : ""}`,
            url: row.url,
          }))
      : customers.map((row) => ({
          id: row.id,
          name: row.name,
          about: row.groups.join(", "),
          url:
            row.phone && words.replace("{name}", "").trim()
              ? `https://wa.me/${row.phone.slice(1)}?text=${encodeURIComponent(words.replaceAll("{name}", row.name))}`
              : null,
        }));
  function pick(next: typeof mode) {
    setMode(next);
    setOpened([]);
  }
  return (
    <section className="card stack" aria-label="Message customers">
      <h2 className="section-title">Message {group ? `“${group}”` : "customers"}</h2>
      <div className="toolbar" role="group" aria-label="What to send">
        <button type="button" className={`btn ${mode === "late" ? "primary" : "secondary"}`} aria-pressed={mode === "late"} onClick={() => pick("late")}>
          Remind everyone who is late
        </button>
        <button type="button" className={`btn ${mode === "own" ? "primary" : "secondary"}`} aria-pressed={mode === "own"} onClick={() => pick("own")}>
          Write my own message
        </button>
      </div>
      {mode === "late" ? (
        <div className="toolbar" role="group" aria-label="Message language">
          {languages.map(([id, label]) => (
            <button key={id} type="button" className={`btn ${language === id ? "primary" : "secondary"}`} aria-pressed={language === id} onClick={() => setLanguage(id)}>
              {label}
            </button>
          ))}
        </div>
      ) : (
        <label className="field">
          Your message
          <textarea dir="auto" rows={3} maxLength={900} value={words} onChange={(e) => setWords(e.target.value)} />
          <small>{"{name}"} becomes each customer’s name.</small>
        </label>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {mode === "late" && due && rows.length === 0 && <p className="empty">Nobody is late.</p>}
      {rows.length > 0 && (
        <>
          <p role="status">
            {opened.length} of {rows.filter((row) => row.url).length} opened. You press Send in WhatsApp each time.
          </p>
          <ul className="followups">
            {rows.map((row) => (
              <li key={row.id}>
                <span>
                  <strong dir="auto">{row.name}</strong>
                  <br />
                  <small>{row.about}</small>
                </span>
                {row.url ? (
                  <a
                    className={`btn ${opened.includes(row.id) ? "quiet" : "secondary"}`}
                    href={row.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      if (opened.includes(row.id)) return;
                      setOpened([...opened, row.id]);
                      if (mode === "late") onReminded(row.id);
                    }}
                  >
                    {opened.includes(row.id) ? <Check size={15} aria-hidden /> : <MessageCircle size={15} aria-hidden />}
                    {opened.includes(row.id) ? "Opened" : "Open in WhatsApp"}
                  </a>
                ) : (
                  <small>No phone number</small>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
