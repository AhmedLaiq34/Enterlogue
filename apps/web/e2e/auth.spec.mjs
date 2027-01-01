// Accounts: sign up, name a shop, invite someone to read it, and sign out again.
import { expect, open, test } from "./fixtures.mjs";

const PASSWORD = "doodh aur chai 42";
let made = 0;
const phone = () => `0300${String(Date.now()).slice(-5)}${String(made++).padStart(2, "0")}`;

async function signUp(page, identifier) {
  await page.getByLabel("Email or phone number").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
}
async function signInAs(page, identifier, password = PASSWORD) {
  await page.getByLabel("Email or phone number").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("an owner signs up, stays signed in, and invites someone who can only read", async ({ page, browser }) => {
  const owner = phone();
  const reader = phone();
  await page.goto("/app");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await signUp(page, owner);
  await page.getByLabel("Shop name").fill("Aslam Traders");
  await page.getByRole("button", { name: "Create shop" }).click();
  await expect(page.getByRole("heading", { name: "Shop overview" })).toBeVisible();
  await expect(page.getByRole("complementary")).toContainText("Aslam Traders");

  // A change made under the session, then the session after a reload.
  await open(page, "Catalogue");
  await page.getByLabel("Product name").fill("Chai patti");
  await page.getByLabel("Base unit").fill("packet");
  await page.getByLabel("Sale price (PKR)").fill("250");
  await page.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByText("Added Chai patti to the catalogue.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("complementary")).toContainText("Aslam Traders");

  await open(page, "Shop and people");
  await page.getByRole("button", { name: "Make an invitation link" }).click();
  const link = await page.getByRole("region", { name: "People" }).locator("code").textContent();

  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(link);
  await expect(guest.getByText("You were invited")).toBeVisible();
  expect(guest.url()).not.toContain("invite");
  await signUp(guest, reader);
  await guest.getByRole("button", { name: "Join shop" }).click();
  await expect(guest.getByRole("complementary")).toContainText("Reading only");
  for (const hidden of ["Speak once", "New entry", "Other entries", "Returns and corrections", "Ask Enterlogue"])
    await expect(guest.getByRole("navigation").getByRole("button", { name: hidden })).toHaveCount(0);
  await open(guest, "Catalogue");
  await expect(guest.getByRole("row", { name: /Chai patti/ })).toBeVisible();
  await expect(guest.getByRole("button", { name: "Add product" })).toHaveCount(0);

  await page.reload();
  await open(page, "Shop and people");
  const row = page.getByRole("region", { name: "People" }).getByRole("listitem").filter({ hasText: reader });
  await row.getByRole("button", { name: "Remove" }).click();
  await row.getByRole("button", { name: "Yes, remove" }).click();
  await expect(row).toHaveCount(0);
  await guest.reload();
  await expect(guest.getByRole("complementary")).toHaveCount(0);
  await context.close();

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await signInAs(page, owner, "not the password");
  await expect(page.getByRole("alert").filter({ hasText: "wrong" })).toBeVisible();
  await signInAs(page, owner);
  await expect(page.getByRole("complementary")).toContainText("Aslam Traders"); // the only shop opens by itself
});

test("staff write an entry and the owner approves it", async ({ page, browser }) => {
  const owner = phone();
  const helper = phone();
  await page.goto("/app");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await signUp(page, owner);
  await page.getByLabel("Shop name").fill("Aslam Traders");
  await page.getByRole("button", { name: "Create shop" }).click();
  await open(page, "Shop and people");
  await page.getByRole("button", { name: "Staff: write entries" }).click();
  await page.getByRole("button", { name: "Make an invitation link" }).click();
  const link = await page.getByRole("region", { name: "People" }).locator("code").textContent();

  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(link);
  await signUp(guest, helper);
  await guest.getByRole("button", { name: "Join shop" }).click();
  await expect(guest.getByRole("complementary")).toContainText("Staff");
  await expect(guest.getByRole("navigation").getByRole("button", { name: "Speak once" })).toHaveCount(0);
  // Written by the helper through the page's own session, then left for the owner.
  const { csrf_token } = await (await guest.request.get("/api/session")).json();
  const made = await guest.request.post("/api/entries", {
    headers: { "X-CSRF-Token": csrf_token, Origin: "http://127.0.0.1:3765" },
    data: { kind: "opening", tenders: [{ tender: "cash", amount_paisa: 100000 }] },
  });
  expect(made.ok(), await made.text()).toBeTruthy();
  await open(guest, "Open drafts");
  await guest.getByRole("button", { name: "Open", exact: true }).click();
  await expect(guest.getByText("The owner approves it from Open drafts.")).toBeVisible();
  await expect(guest.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await context.close();

  await open(page, "Open drafts");
  await expect(page.getByRole("listitem").filter({ hasText: "Opening balances" })).toContainText(`by ${helper}`);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("button", { name: /^Approve revision/ }).click();
  await expect(page.getByRole("heading", { name: "Opening balances recorded" })).toBeVisible();
});
