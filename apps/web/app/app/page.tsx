"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  ClipboardList,
  LayoutDashboard,
  LibraryBig,
  LogOut,
  MessageCircle,
  ReceiptText,
  Undo2,
  BarChart3,
  Store,
  Wallet,
  BookOpenText,
  FileClock,
  Sparkles,
  UserPlus,
  UserCog,
  Users,
} from "lucide-react";
import Adjust, { pendingTask } from "../../components/Adjust";
import Customers from "../../components/Customers";
import Speak from "../../components/Speak";
import Capture from "../../components/Capture";
import OtherEntries from "../../components/OtherEntries";
import Overview from "../../components/Overview";
import Reports from "../../components/Reports";
import Statements from "../../components/Statements";
import { ReceiptActions, type Task } from "../../components/Receipt";
import { Balances } from "../../components/Balances";
import { Catalogue } from "../../components/Catalogue";
import { AskPanel } from "../../components/AskPanel";
import Drafts from "../../components/Drafts";
import Leads from "../../components/Leads";
import People from "../../components/People";
import SignIn, { Brand, ShopSetup } from "../../components/SignIn";
import { api, type Catalog, type Summary } from "../../lib/api";
import { errorMessage } from "../../lib/errorMessage";
import { Access, chooseShop, loadSession, signOut, type Session } from "../../lib/session";

const pages = [
  {
    id: "overview",
    name: "Overview",
    heading: "Shop overview",
    icon: LayoutDashboard,
  },
  { id: "speak", name: "Speak once", heading: "Speak once", icon: Sparkles },
  { id: "customers", name: "Customers", heading: "Customers and dues", icon: Users },
  { id: "leads", name: "Leads", heading: "Leads", icon: UserPlus },
  { id: "capture", name: "New entry", heading: "New entry", icon: ReceiptText },
  {
    id: "entries",
    name: "Other entries",
    heading: "Other entries",
    icon: ClipboardList,
  },
  { id: "drafts", name: "Open drafts", heading: "Open drafts", icon: FileClock },
  {
    id: "catalogue",
    name: "Catalogue",
    heading: "Shop catalogue",
    icon: LibraryBig,
  },
  {
    id: "balances",
    name: "Balances",
    heading: "Ledger balances",
    icon: Wallet,
  },
  {
    id: "statements",
    name: "Statements",
    heading: "Party statements",
    icon: BookOpenText,
  },
  {
    id: "reports",
    name: "Reports",
    heading: "Reports",
    icon: BarChart3,
  },
  {
    id: "adjust",
    name: "Returns and corrections",
    heading: "Returns and corrections",
    icon: Undo2,
  },
  {
    id: "questions",
    name: "Ask Enterlogue",
    heading: "Ask Enterlogue",
    icon: MessageCircle,
  },
  {
    id: "people",
    name: "Shop and people",
    heading: "Shop and people",
    icon: UserCog,
  },
] as const;
type View = (typeof pages)[number]["id"];
// The pages that only write, and what writing there takes.
const needs: Partial<Record<View, string>> = {
  speak: "ledger.post", // its one approval posts the whole message
  capture: "entry.draft",
  entries: "entry.draft",
  drafts: "entry.draft",
  adjust: "ledger.post",
  questions: "model.use",
};
// Signed in with a shop token, there is no session and every page is shown; the service refuses what it must.
type Shop = { token: string; session: Session | null; catalog: Catalog; summary: Summary };
const sessionKey = "enterlogue.shop-token";

async function readShop(token: string, session: Session | null): Promise<Shop> {
  const [catalog, summary] = await Promise.all([
    api<Catalog>(token, "/api/catalog"),
    api<Summary>(token, "/api/summary"),
  ]);
  return { token, session, catalog, summary };
}
function storedToken() {
  try {
    return sessionStorage.getItem(sessionKey);
  } catch {
    return null;
  }
}

export default function Home() {
  const [shop, setShop] = useState<Shop | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [invitation, setInvitation] = useState("");
  const [starting, setStarting] = useState(true);
  const [notice, setNotice] = useState("");

  async function enter(next: Session, code = invitation) {
    // A new sign-in has no shop chosen. Someone with one shop is not asked which.
    const open = !next.shop && !code && next.shops.length === 1 ? await chooseShop(next.shops[0].id) : next;
    setSession(open);
    if (!open.shop || code) {
      setSettingUp(true);
      return;
    }
    setShop(await readShop("", open));
    setSettingUp(false);
  }
  useEffect(() => {
    // After the #, so the code is not sent to the server as part of the address.
    const code = new URLSearchParams(location.hash.slice(1)).get("invite") ?? "";
    setInvitation(code);
    if (code) history.replaceState(null, "", location.pathname);
    const token = storedToken();
    (async () => {
      if (token && !code) return setShop(await readShop(token, null));
      const live = await loadSession();
      if (live) await enter(live, code);
    })()
      .catch((cause) => setNotice(errorMessage(cause)))
      .finally(() => setStarting(false));
    // Runs once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect(token: string) {
    setShop(await readShop(token, null));
    try {
      sessionStorage.setItem(sessionKey, token);
    } catch {}
  }
  function leave() {
    try {
      sessionStorage.removeItem(sessionKey);
    } catch {}
    setShop(null);
    setSession(null);
    setSettingUp(false);
    setNotice("");
  }
  async function disconnect() {
    if (session) await signOut();
    leave();
  }

  if (starting)
    return (
      <p className="opening" role="status">
        Opening Enterlogue…
      </p>
    );
  if (session && settingUp)
    return (
      <ShopSetup
        session={session}
        invitation={invitation}
        onSession={async (next) => {
          setInvitation("");
          await enter(next, "");
        }}
        onSignOut={() => void disconnect().catch((cause) => setNotice(errorMessage(cause)))}
      />
    );
  if (shop)
    return (
      <Workspace
        key={shop.session?.shop?.id ?? shop.token}
        initial={shop}
        disconnect={disconnect}
        onSession={enter}
        onSignedOut={leave}
        onNewShop={() => setSettingUp(true)}
      />
    );
  return <SignIn invited={!!invitation} notice={notice} onSession={enter} onToken={connect} />;
}

function Workspace({
  initial,
  disconnect,
  onSession,
  onSignedOut,
  onNewShop,
}: {
  initial: Shop;
  disconnect: () => Promise<void>;
  onSession: (session: Session) => Promise<void>;
  onSignedOut: () => void;
  onNewShop: () => void;
}) {
  const { session } = initial;
  const can = (capability: string) => !session || session.capabilities.includes(capability);
  const shown = pages.filter(({ id }) => (id === "people" ? !!session : can(needs[id] ?? "shop.read")));
  const [data, setData] = useState(initial);
  const [view, setView] = useState<View>("overview");
  const [spoken, setSpoken] = useState(false); // opened once, so its cards are kept while other pages are open
  const [returnToDraft, setReturnToDraft] = useState(false);
  // What was asked of a posted entry (return items, correct it). The key makes each request a new card.
  const [task, setTask] = useState<(Task & { key: number }) | null>(() => {
    const pending = pendingTask();
    return pending && { ...pending, key: 0 };
  });
  const [catalogueKind, setCatalogueKind] = useState<"product" | "party">("product");
  const [statementParty, setStatementParty] = useState({ id: "", key: 0 });
  const [refreshError, setRefreshError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const refreshId = useRef(0);
  async function refresh() {
    const version = ++refreshId.current;
    setRefreshing(true);
    try {
      const updated = await readShop(initial.token, session);
      if (version === refreshId.current) {
        setData(updated);
        setRefreshError("");
      }
    } catch (error) {
      if (version === refreshId.current)
        setRefreshError(
          "Could not refresh shop totals. " +
            (error instanceof Error ? error.message : "Try again."),
        );
      throw error;
    } finally {
      if (version === refreshId.current) setRefreshing(false);
    }
  }
  const selected = pages.find((page) => page.id === view)!;
  const mainHeading = useRef<HTMLHeadingElement>(null);
  function navigate(target: View) {
    if (target !== "catalogue") setReturnToDraft(false);
    if (target === "speak") setSpoken(true);
    setView(target);
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() =>
      mainHeading.current?.focus({ preventScroll: true }),
    );
  }
  function startTask(next: Task) {
    setTask((current) => ({ ...next, key: (current?.key ?? 0) + 1 }));
    navigate("adjust");
  }
  return (
    <Access.Provider value={can}>
    <ReceiptActions.Provider value={can("ledger.post") ? startTask : null}>
      <div className="workspace">
        <a className="skip-link" href="#main">
          Skip to workspace
        </a>
        <aside className="sidebar">
          <Brand />
          <div className="side-shop">
            <span className="shop-symbol">
              <Store size={20} />
            </span>
            <div>
              <strong dir="auto">{session?.shop?.name ?? "Shop ledger"}</strong>
              <small>
                <i />
                {session?.shop?.role === "viewer" ? "Reading only" : session?.shop?.role === "staff" ? "Staff" : "Connected"}
              </small>
            </div>
          </div>
          <p className="nav-label">Workspace</p>
          <nav aria-label="Workspace">
            {shown.map(({ id, name, icon: Icon }) => (
              <button
                type="button"
                key={id}
                aria-current={id === view ? "page" : undefined}
                className={id === view ? "nav-link active" : "nav-link"}
                onClick={() => navigate(id)}
              >
                <Icon size={18} />
                <span>{name}</span>
              </button>
            ))}
          </nav>
          <button
            className="sign-out"
            onClick={() => void disconnect().catch((cause) => setRefreshError("Could not sign out. " + errorMessage(cause)))}
          >
            <LogOut size={17} />
            {session ? "Sign out" : "Disconnect"}
          </button>
        </aside>
        <div className="workspace-body">
          <header className="topbar">
            <span>
              <Store size={16} />
              Workspace <ChevronRight size={13} />{" "}
              <strong>{selected.name}</strong>
            </span>
            <span className="top-currency">
              PKR <b>·</b> Asia/Karachi
            </span>
          </header>
          <main id="main" className="content">
            <header className="page-heading">
              <h1 tabIndex={-1} ref={mainHeading}>
                {selected.heading}
              </h1>
            </header>
            {refreshError && (
              <div className="error" role="alert">
                {refreshError}{" "}
                <button
                  className="btn quiet"
                  disabled={refreshing}
                  onClick={() => void refresh().catch(() => {})}
                >
                  Retry refresh
                </button>
              </div>
            )}
            <div hidden={view !== "overview"}>
              <Overview summary={data.summary} navigate={navigate} />
            </div>
            {spoken && (
              <div hidden={view !== "speak"}>
                <Speak active={view === "speak"} token={data.token} catalog={data.catalog} onChanged={refresh} />
              </div>
            )}
            {view === "customers" && (
              <Customers
                token={data.token}
                onStatement={(partyId) => {
                  setStatementParty((was) => ({ id: partyId, key: was.key + 1 }));
                  navigate("statements");
                }}
              />
            )}
            {view === "leads" && (
              <Leads
                token={data.token}
                customers={data.catalog.parties.filter((party) => party.role === "customer")}
                onCustomer={() => void refresh().catch(() => {})}
              />
            )}
            {view === "drafts" && (
              <Drafts session={session} token={data.token} catalog={data.catalog} onPosted={() => void refresh().catch(() => {})} />
            )}
            <div hidden={view !== "capture"}>
              <Capture
                active={view === "capture"}
                token={data.token}
                catalog={data.catalog}
                onOpenCatalogue={() => {
                  setCatalogueKind("product");
                  setReturnToDraft(true);
                  navigate("catalogue");
                }}
                onPosted={() => void refresh().catch(() => {})}
              />
            </div>
            <div hidden={view !== "entries"}>
              <OtherEntries
                token={data.token}
                catalog={data.catalog}
                onPosted={() => void refresh().catch(() => {})}
              />
            </div>
            <div hidden={view !== "catalogue"}>
              {returnToDraft && (
                <button type="button" className="btn secondary" onClick={() => navigate("capture")}>
                  Return to draft
                </button>
              )}
              <Catalogue
                kind={catalogueKind}
                setKind={setCatalogueKind}
                token={data.token}
                catalog={data.catalog}
                onChanged={refresh}
              />
            </div>
            <div hidden={view !== "balances"}>
              <Balances token={data.token} summary={data.summary} />
            </div>
            <div hidden={view !== "statements"}>
              <Statements
                key={statementParty.key}
                initialParty={statementParty.id}
                active={view === "statements"}
                token={data.token}
                parties={data.catalog.parties}
                onChanged={refresh}
              />
            </div>
            <div hidden={view !== "reports"}>
              <Reports token={data.token} active={view === "reports"} />
            </div>
            <div hidden={view !== "adjust"}>
              <Adjust
                key={task?.key}
                token={data.token}
                catalog={data.catalog}
                task={task}
                onPosted={() => void refresh().catch(() => {})}
                onDone={() => setTask(null)}
              />
            </div>
            <div hidden={view !== "questions"}>
              <AskPanel token={data.token} />
            </div>
            {view === "people" && session && (
              <People session={session} onSession={onSession} onSignedOut={onSignedOut} onNewShop={onNewShop} />
            )}
          </main>
        </div>
      </div>
    </ReceiptActions.Provider>
    </Access.Provider>
  );
}
