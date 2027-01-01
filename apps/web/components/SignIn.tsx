"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, Store } from "lucide-react";
import { api, sendJson } from "../lib/api";
import { errorMessage } from "../lib/errorMessage";
import { chooseShop, createShop, joinShop, register, signIn, type Session } from "../lib/session";

export function Brand() {
  return (
    <Image
      className="brand"
      src="/brand/enterlogue.svg"
      alt="Enterlogue"
      width={2150}
      height={478}
      priority
      unoptimized
    />
  );
}

function Welcome({ eyebrow, title, intro, children }: { eyebrow: string; title: ReactNode; intro: string; children: ReactNode }) {
  return (
    <div className="welcome">
      <header className="welcome-header">
        {/* The landing page is a static file outside the app router, so this is a plain link. */}
        <a href="/" aria-label="Enterlogue home">
          <Brand />
        </a>
      </header>
      <main className="welcome-layout">
        <section className="welcome-form">
          <p className="eyebrow">
            <span className="short-rule" />
            {eyebrow}
          </p>
          <h1>{title}</h1>
          <p className="welcome-intro">{intro}</p>
          {children}
        </section>
        <figure className="shop-plate">
          <div className="plate-label">
            <Store size={16} /> Kiryana ledger
          </div>
          <Image
            src="/shopfront.webp"
            alt="Illustrated kiryana shop with a green awning, produce crates and a weighing scale"
            width={1080}
            height={1080}
            priority
            unoptimized
          />
          <figcaption>
            <span>Shop books</span>
            <span>PKR · Pakistan</span>
          </figcaption>
        </figure>
      </main>
    </div>
  );
}

function Secret({
  id,
  label,
  noun,
  hint,
  icon,
  ...input
}: {
  id: string;
  label: string;
  noun: string;
  hint?: string;
  icon: ReactNode;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
  minLength?: number;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="token-input">
        {icon}
        <input
          {...input}
          id={id}
          type={visible ? "text" : "password"}
          onChange={(e) => input.onChange(e.target.value)}
          required
          maxLength={1024}
          spellCheck={false}
          aria-describedby={hint ? id + "-hint" : undefined}
        />
        <button type="button" aria-label={`${visible ? "Hide" : "Show"} ${noun}`} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {hint && <small id={id + "-hint"}>{hint}</small>}
    </div>
  );
}

function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

function Alert({ message }: { message: string }) {
  return message ? (
    <p className="error" role="alert">
      {message}
    </p>
  ) : null;
}

type Mode = "signin" | "register" | "reset" | "token";
const words = {
  signin: {
    title: <>Open your<br /><em>shop ledger.</em></>,
    intro: "Sign in to record sales, track stock and keep your khata up to date.",
    action: "Sign in",
  },
  register: {
    title: <>Start your<br /><em>shop ledger.</em></>,
    intro: "Make an account with your email or phone number. You name your shop next.",
    action: "Create account",
  },
  reset: {
    title: <>Choose a<br /><em>new password.</em></>,
    intro: "Contact Enterlogue support for a one-time reset code, then enter it here.",
    action: "Set new password",
  },
  token: {
    title: <>Open your<br /><em>shop ledger.</em></>,
    intro: "Enter the shop token you were given during shop setup.",
    action: "Open workspace",
  },
};

export default function SignIn({
  invited,
  notice,
  onSession,
  onToken,
}: {
  invited: boolean;
  notice: string;
  onSession: (session: Session) => Promise<void>;
  onToken: (token: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode>(invited ? "register" : "signin");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [signupCode, setSignupCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [info, setInfo] = useState("");
  const { busy, error, setError, run } = useRun();
  useEffect(() => {
    if (mode !== "register") return;
    api<{ signup_code: boolean }>("", "/api/auth/options").then(
      (options) => setNeedsCode(options.signup_code),
      (cause) => setError(errorMessage(cause)),
    );
  }, [mode, setError]);
  async function send() {
    setInfo("");
    if (mode === "token") return onToken(token.trim());
    if (mode === "reset") {
      await api("", "/api/auth/reset", sendJson("POST", { code: code.trim(), new_password: password }));
      setCode("");
      setPassword("");
      setMode("signin");
      setInfo("Your password is changed. Sign in with the new one.");
      return;
    }
    await onSession(
      mode === "register" ? await register(identifier, password, name, signupCode) : await signIn(identifier, password),
    );
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(send);
  }
  function go(next: Mode) {
    setMode(next);
    setError("");
    setInfo("");
    setPassword("");
  }
  const link = (next: Mode, text: string) => (
    <button type="button" className="text-btn" disabled={busy} onClick={() => go(next)}>
      {text}
    </button>
  );
  const fresh = mode === "register" || mode === "reset";
  return (
    <Welcome eyebrow="Shop workspace" title={words[mode].title} intro={words[mode].intro}>
      {invited && (mode === "register" || mode === "signin") && (
        <p className="notice">You were invited to see a shop’s books. Make an account, or sign in, to join it.</p>
      )}
      <form onSubmit={submit} className="stack" aria-label={words[mode].action}>
        {(mode === "signin" || mode === "register") && (
          <label className="field">
            Email or phone number
            <input
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              placeholder="0300 1234567"
              required
            />
          </label>
        )}
        {mode === "register" && (
          <label className="field">
            Your name (optional)
            <input dir="auto" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
          </label>
        )}
        {mode === "register" && needsCode && (
          <label className="field">
            Sign-up code
            <input value={signupCode} onChange={(e) => setSignupCode(e.target.value)} autoComplete="off" maxLength={128} required />
            <small>New accounts need a code from Enterlogue for now.</small>
          </label>
        )}
        {mode === "reset" && (
          <label className="field">
            Reset code
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" maxLength={200} required />
          </label>
        )}
        {mode === "token" ? (
          <Secret
            id="shop-token"
            key="token"
            label="Shop token"
            noun="token"
            icon={<KeyRound size={18} aria-hidden />}
            value={token}
            onChange={setToken}
            autoComplete="off"
            placeholder="Enter your shop token"
          />
        ) : (
          <Secret
            id="password"
            key="password"
            label={mode === "reset" ? "New password" : "Password"}
            noun="password"
            icon={<Lock size={18} aria-hidden />}
            value={password}
            onChange={setPassword}
            autoComplete={fresh ? "new-password" : "current-password"}
            minLength={fresh ? 10 : undefined}
            hint={fresh ? "At least 10 characters." : undefined}
          />
        )}
        {(info || notice) && !error && (
          <p className="notice" role="status">
            {info || notice}
          </p>
        )}
        <Alert message={error} />
        <button className="btn primary connect" type="submit" disabled={busy}>
          {busy ? "One moment…" : words[mode].action}
          <ArrowRight size={17} aria-hidden />
        </button>
      </form>
      <div className="welcome-links">
        {mode === "signin" ? link("register", "New here? Create an account") : link("signin", mode === "register" ? "Already have an account? Sign in" : "Sign in with a password")}
        {mode === "signin" && link("reset", "Forgot your password?")}
        {mode === "signin" && link("token", "Use a shop token")}
      </div>
    </Welcome>
  );
}

// A person with no shop chosen: open one of theirs, name a new one, or join with an invitation code.
export function ShopSetup({
  session,
  invitation,
  onSession,
  onSignOut,
}: {
  session: Session;
  invitation: string;
  onSession: (session: Session) => Promise<void>;
  onSignOut: () => void;
}) {
  const [joining, setJoining] = useState(!!invitation);
  const [name, setName] = useState("");
  const [code, setCode] = useState(invitation);
  const { busy, error, setError, run } = useRun();
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => onSession(joining ? await joinShop(code.trim()) : await createShop(name)));
  }
  return (
    <Welcome
      eyebrow={session.user.display_name ?? session.user.identifier}
      title={joining ? <>Join a<br /><em>shop.</em></> : <>Name your<br /><em>shop.</em></>}
      intro={
        joining
          ? "The shop’s owner gives you a code. You can read its books; only the owner can change them."
          : "Your books start empty. Add your products, then your opening stock and cash."
      }
    >
      {session.shops.length > 0 && (
        <div className="stack" role="group" aria-label="Your shops">
          {session.shops.map((shop) => (
            <button key={shop.id} type="button" className="btn secondary" disabled={busy} onClick={() => void run(async () => onSession(await chooseShop(shop.id)))}>
              <Store size={16} aria-hidden /> Open {shop.name}
            </button>
          ))}
        </div>
      )}
      <form onSubmit={submit} className="stack" aria-label={joining ? "Join shop" : "Create shop"}>
        {joining ? (
          <label className="field">
            Invitation code
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" maxLength={128} required />
          </label>
        ) : (
          <label className="field">
            Shop name
            <input dir="auto" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </label>
        )}
        <Alert message={error} />
        <button className="btn primary connect" type="submit" disabled={busy}>
          {busy ? "One moment…" : joining ? "Join shop" : "Create shop"}
          <ArrowRight size={17} aria-hidden />
        </button>
      </form>
      <div className="welcome-links">
        <button
          type="button"
          className="text-btn"
          disabled={busy}
          onClick={() => {
            setJoining(!joining);
            setError("");
          }}
        >
          {joining ? "Create a shop instead" : "I have an invitation code"}
        </button>
        <button type="button" className="text-btn" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </Welcome>
  );
}
