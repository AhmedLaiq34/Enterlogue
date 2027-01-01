import assert from "node:assert/strict";
import test from "node:test";
import { api, sendJson } from "../lib/api.ts";
import { loadSession, register, signIn, signOut } from "../lib/session.ts";

const body = { user: {}, shop: null, shops: [], capabilities: [], csrf_token: "page-proof" };
const serve = (t, replies) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (path, options) => {
    calls.push({ path, method: options.method ?? "GET", headers: options.headers });
    const [status, reply] = replies[path];
    return status === 204 ? new Response(null, { status }) : Response.json(reply, { status });
  });
  return calls;
};

test("a session sends its proof with changes only, and never a bearer token", async (t) => {
  const calls = serve(t, { "/api/session": [200, body], "/api/x": [200, {}] });
  await loadSession();
  await api("", "/api/x");
  await api("", "/api/x", sendJson("POST", {}));
  await api("shop-token", "/api/x", sendJson("POST", {}));
  assert.deepEqual(calls.slice(1).map((c) => c.headers.get("x-csrf-token")), [null, "page-proof", null]);
  assert.deepEqual(calls.slice(1).map((c) => c.headers.get("authorization")), [null, null, "Bearer shop-token"]);
});

test("no session is signed out, and another failure is not hidden", async (t) => {
  serve(t, { "/api/session": [401, { detail: "Sign in to continue." }] });
  assert.equal(await loadSession(), null);
  t.mock.restoreAll();
  serve(t, { "/api/session": [503, { detail: "The shop database is unavailable." }] });
  await assert.rejects(loadSession(), /unavailable/);
});

test("a refused cookie, a wrong password and a taken address are each explained", async (t) => {
  serve(t, { "/api/auth/login": [200, body], "/api/session": [401, { detail: "Sign in." }] });
  await assert.rejects(signIn("a@b.pk", "x"), /Allow cookies/);
  t.mock.restoreAll();
  serve(t, { "/api/auth/register": [202, {}], "/api/auth/login": [401, { detail: "The identifier or password is wrong." }] });
  await assert.rejects(signIn("a@b.pk", "x"), /password is wrong/);
  await assert.rejects(register("a@b.pk", "x", ""), /already have one/);
});

test("signing out of an ended session is not an error", async (t) => {
  serve(t, { "/api/auth/logout": [401, { detail: "Sign in again." }] });
  await signOut();
  t.mock.restoreAll();
  serve(t, { "/api/auth/logout": [204] });
  await signOut();
});
