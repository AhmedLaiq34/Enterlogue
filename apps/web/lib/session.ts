// Signing in with a password. The session itself is a cookie this page cannot read; an empty shop token tells
// api() to use it. A shop token given on the sign-in page still works and has no session.
import { createContext, useContext } from "react";
import { api, ApiError, sendJson, setCsrfToken } from "./api.ts";

export interface ShopRole {
  id: string;
  name: string;
  role: "owner" | "staff" | "viewer";
}
export interface Session {
  user: { id: string; identifier: string; kind: "email" | "phone"; display_name: string | null };
  shop: ShopRole | null;
  shops: ShopRole[];
  capabilities: string[];
  csrf_token: string;
  expires_at: string;
}

// The token that proves a request came from this page. It is kept in api.ts's memory, never in storage.
function keep(session: Session) {
  setCsrfToken(session.csrf_token);
  return session;
}

export async function loadSession(): Promise<Session | null> {
  try {
    return keep(await api<Session>("", "/api/session"));
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401) return null;
    throw cause;
  }
}

export async function signIn(identifier: string, password: string): Promise<Session> {
  await api("", "/api/auth/login", sendJson("POST", { identifier, password }));
  const session = await loadSession();
  if (!session) throw new Error("Sign-in was not kept. Allow cookies for this site and sign in again.");
  return session;
}

// Registering answers the same whether or not the address is taken, so signing in is what tells them apart.
export async function register(identifier: string, password: string, name: string, code = ""): Promise<Session> {
  await api("", "/api/auth/register", sendJson("POST", {
    identifier,
    password,
    display_name: name.trim() || null,
    signup_code: code.trim() || null,
  }));
  try {
    return await signIn(identifier, password);
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401)
      throw new Error("Could not open that account. If you already have one, sign in with its password.");
    throw cause;
  }
}

export async function signOut(everywhere = false) {
  try {
    await api("", "/api/auth/logout", sendJson("POST", { all: everywhere }));
  } catch (cause) {
    if (!(cause instanceof ApiError && cause.status === 401)) throw cause; // 401: it had already ended
  }
  setCsrfToken("");
}

const change = async (path: string, body: unknown) => keep(await api<Session>("", path, sendJson("POST", body)));
export const createShop = (name: string) => change("/api/shops", { name });
export const chooseShop = (id: string) => change("/api/session/shop", { shop_id: id });
export const joinShop = (code: string) => change("/api/invitations/accept", { code });

// What this person may do, so that a viewer is not shown forms the service would refuse. The service decides.
export const Access = createContext<(capability: string) => boolean>(() => true);
export const roleNames = { owner: "Owner", staff: "Staff", viewer: "Can read, not change" };
export const useCan = (capability: string) => useContext(Access)(capability);
