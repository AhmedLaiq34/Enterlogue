"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Copy, UserPlus } from "lucide-react";
import { api, sendJson } from "../lib/api";
import { errorMessage } from "../lib/errorMessage";
import { chooseShop, roleNames, signOut, useCan, type Session } from "../lib/session";

interface Member {
  actor_id: string;
  identifier: string | null;
  role: keyof typeof roleNames;
  since: string;
}
interface Invitation {
  id: string;
  label: string | null;
  role: "staff" | "viewer";
  expires_at: string;
  revoked_at: string | null;
  used_at: string | null;
}
type Made = { code: string; expires_at: string };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

function Members({ me }: { me: string }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [label, setLabel] = useState("");
  const [role, setRole] = useState<"staff" | "viewer">("viewer");
  const [made, setMade] = useState<Made | null>(null);
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null); // asked once more before it is done
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [people, open] = await Promise.all([
      api<Member[]>("", "/api/members"),
      api<Invitation[]>("", "/api/invitations"),
    ]);
    setMembers(people);
    setInvitations(open.filter((item) => !item.used_at && !item.revoked_at && new Date(item.expires_at) > new Date()));
  }, []);
  useEffect(() => {
    load().catch((cause) => setError(errorMessage(cause)));
  }, [load]);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const link = made && `${location.origin}/app#invite=${made.code}`;
  return (
    <section className="card stack" aria-label="People">
      <div className="card-head">
        <h2 className="section-title">People who can see this shop</h2>
        <UserPlus size={22} aria-hidden />
      </div>
      {members && (
        <ul className="followups">
          {members.map((member) => (
            <li key={member.actor_id}>
              <div>
                <strong>{member.identifier ?? "Shop token"}</strong>
                <br />
                <small>
                  {roleNames[member.role]} · since {day(member.since)}
                </small>
              </div>
              {member.actor_id !== me && member.identifier && (
                <button
                  type="button"
                  className={`btn ${removing === member.actor_id ? "primary" : "secondary"}`}
                  disabled={busy}
                  onClick={() =>
                    removing === member.actor_id
                      ? void run(async () => {
                          await api("", `/api/members/${member.actor_id}`, { method: "DELETE" });
                          setRemoving(null);
                        })
                      : setRemoving(member.actor_id)
                  }
                >
                  {removing === member.actor_id ? "Yes, remove" : "Remove"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            setMade(await api<Made>("", "/api/invitations", sendJson("POST", { label: label.trim() || null, role })));
            setCopied(false);
            setLabel("");
          });
        }}
      >
        <div className="toolbar" role="group" aria-label="What they may do">
          {(
            [
              ["viewer", "Read only"],
              ["staff", "Staff: write entries"],
            ] as const
          ).map(([id, name]) => (
            <button key={id} type="button" className={`btn ${role === id ? "primary" : "secondary"}`} aria-pressed={role === id} onClick={() => setRole(id)}>
              {name}
            </button>
          ))}
        </div>
        <label className="field">
          Invite someone
          <input dir="auto" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Who is it for? e.g. Accountant" />
          <small>
            {role === "staff"
              ? "They see the books and write sales, payments and follow-ups. Nothing counts until you approve it in Open drafts."
              : "They can see everything and change nothing."}
          </small>
        </label>
        <div>
          <button type="submit" className="btn primary" disabled={busy}>
            Make an invitation link
          </button>
        </div>
      </form>
      {made && link && (
        <div className="notice stack" role="status">
          <p>Send this link to one person. It works once, until {day(made.expires_at)}, and is not shown again.</p>
          <code className="mono">{link}</code>
          <div>
            <button
              type="button"
              className="btn secondary"
              onClick={() =>
                navigator.clipboard.writeText(link).then(
                  () => setCopied(true),
                  () => setError("Could not copy. Select the link and copy it."),
                )
              }
            >
              <Copy size={15} aria-hidden /> {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        </div>
      )}
      {invitations.length > 0 && (
        <>
          <h3>Waiting to be used</h3>
          <ul className="followups">
            {invitations.map((item) => (
              <li key={item.id}>
                <span>
                  <span dir="auto">{item.label ?? "Invitation"}</span> · {roleNames[item.role]} · until {day(item.expires_at)}
                </span>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => void run(() => api("", `/api/invitations/${item.id}`, { method: "DELETE" }))}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export default function People({
  session,
  onSession,
  onSignedOut,
  onNewShop,
}: {
  session: Session;
  onSession: (session: Session) => Promise<void>;
  onSignedOut: () => void;
  onNewShop: () => void;
}) {
  const owner = useCan("members.manage");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setInfo("");
    try {
      await work();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  function changePassword(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api("", "/api/account/password", sendJson("POST", { current, new: next }));
      setCurrent("");
      setNext("");
      setInfo("Your password is changed.");
    });
  }
  return (
    <div className="stack">
      {owner && <Members me={session.user.id} />}
      <section className="card stack" aria-label="Your shops">
        <h2 className="section-title">Your shops</h2>
        <ul className="followups">
          {session.shops.map((shop) => (
            <li key={shop.id}>
              <span>
                <strong dir="auto">{shop.name}</strong> · {roleNames[shop.role]}
              </span>
              {shop.id === session.shop?.id ? (
                <span className="badge">Open now</span>
              ) : (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => void run(async () => onSession(await chooseShop(shop.id)))}
                >
                  Open
                </button>
              )}
            </li>
          ))}
        </ul>
        <div>
          <button type="button" className="btn secondary" disabled={busy} onClick={onNewShop}>
            Add or join a shop
          </button>
        </div>
      </section>
      <section className="card stack" aria-label="Your account">
        <h2 className="section-title">Your account</h2>
        <p>Signed in as {session.user.identifier}.</p>
        <form className="stack" onSubmit={changePassword}>
          <input type="hidden" autoComplete="username" value={session.user.identifier} readOnly />
          <div className="fields">
            <label className="field">
              Current password
              <input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
            </label>
            <label className="field">
              New password
              <input type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={next} onChange={(e) => setNext(e.target.value)} />
              <small>At least 10 characters.</small>
            </label>
          </div>
          <div className="toolbar">
            <button type="submit" className="btn primary" disabled={busy}>
              Change password
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await signOut(true);
                  onSignedOut();
                })
              }
            >
              Sign out on every device
            </button>
          </div>
        </form>
        {info && (
          <p className="notice" role="status">
            {info}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
