// Keeping a shop's records: catalogue changes, low stock, bills, drafts, leads, groups and reminder rounds.
import { readFile } from "node:fs/promises";
import { createDraft, expect, open, PURCHASE, resolveIssues, SALE, signIn, test } from "./fixtures.mjs";

test("a product is edited, runs low, and is retired and brought back", async ({ page, shop }) => {
  await signIn(page, shop.owner);
  await open(page, "Catalogue");
  await page.getByLabel("Product name").fill("Table fan");
  await page.getByLabel("Base unit").fill("piece");
  await page.getByLabel("Sale price (PKR)").fill("5000");
  await page.getByRole("button", { name: "Add product" }).click();
  await page.getByRole("button", { name: "Edit Table fan" }).click();
  await expect(page.getByLabel("Base unit")).toBeDisabled();
  await page.getByLabel("Product name").fill("Pedestal fan");
  await page.getByLabel(/^Tell me when stock falls to/).fill("3");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved Pedestal fan.")).toBeVisible();
  await open(page, "Overview");
  await expect(page.getByRole("region", { name: "Running low" })).toContainText("0 piece left, reorder at 3");

  await open(page, "Catalogue");
  await page.getByRole("button", { name: "Retire Pedestal fan" }).click();
  await page.getByRole("button", { name: "Yes, retire Pedestal fan" }).click();
  await expect(page.getByRole("button", { name: "Edit Pedestal fan" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show retired" }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Bring back" }).click();
  await expect(page.getByRole("button", { name: "Edit Pedestal fan" })).toBeVisible();
});

test("a sale makes a PDF bill, and an unfinished one waits in the drafts", async ({ page, shop }) => {
  await signIn(page, shop.owner);
  await createDraft(page, PURCHASE);
  await resolveIssues(page);
  await page.getByRole("button", { name: /^Approve revision/ }).click();
  await expect(page.getByRole("heading", { name: "Purchase recorded" })).toBeVisible();
  await page.getByRole("button", { name: "Start new entry" }).click();
  await createDraft(page, SALE);
  await expect(page.getByRole("heading", { name: "Review draft" })).toBeVisible();
  await page.reload(); // left without approving

  await open(page, "Open drafts");
  const waiting = page.getByRole("listitem").filter({ hasText: SALE });
  await waiting.getByRole("button", { name: "Open" }).click();
  await resolveIssues(page);
  await page.getByRole("button", { name: /^Approve revision/ }).click();
  await expect(page.getByRole("heading", { name: "Sale recorded" })).toBeVisible();
  await page.getByRole("button", { name: "Back to drafts" }).click();
  await expect(page.getByText("No open drafts.")).toBeVisible();

  await open(page, "Balances");
  await page.getByRole("row", { name: /Sale/ }).getByRole("button").click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF bill" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^bill-[0-9A-F]{8}\.pdf$/);
  const pdf = await readFile(await file.path());
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pdf.length).toBeGreaterThan(20_000); // the picture is in it
});

test("a payment and an expense are opened from the drafts, and a draft is discarded", async ({ page, shop }) => {
  const headers = { Authorization: `Bearer ${shop.owner}` };
  const post = async (path, data) => (await page.request.post(path, { headers, data })).json();
  const cash = (amount_paisa) => [{ tender: "cash", amount_paisa }];
  await post("/api/entries", { kind: "expense", category: "rent", amount_paisa: 500, payments: cash(500), note: "Kiraya" });
  await post("/api/entries", { kind: "expense", category: "fees", amount_paisa: 700, payments: cash(700), note: "Fee" });
  await signIn(page, shop.owner);
  await open(page, "Open drafts");
  await page.getByRole("listitem").filter({ hasText: "Kiraya" }).getByRole("button", { name: "Open" }).click();
  await page.getByRole("button", { name: /^Approve revision/ }).click();
  await expect(page.getByRole("heading", { name: "Expense recorded" })).toBeVisible();
  await page.getByRole("button", { name: "Back to drafts" }).click();
  const fee = page.getByRole("listitem").filter({ hasText: "Fee" });
  await fee.getByRole("button", { name: "Discard" }).click();
  await fee.getByRole("button", { name: "Yes, discard" }).click();
  await expect(page.getByText("No open drafts.")).toBeVisible();
});

test("a lead becomes a customer, joins a group and is messaged", async ({ page, shop }) => {
  await signIn(page, shop.owner);
  await open(page, "Leads");
  await page.getByLabel("Lead’s name").fill("Hira Traders");
  await page.getByLabel("Phone").fill("0300 1234567");
  await page.getByLabel("What they want").fill("2 batteries");
  await page.getByRole("button", { name: "Add lead" }).click();
  await expect(page.getByRole("region", { name: "New", exact: true })).toContainText("2 batteries");
  await page.getByLabel("Stage of Hira Traders").selectOption("quoted");
  await expect(page.getByRole("region", { name: "Price given" })).toContainText("Hira Traders");
  await page.getByLabel("Stage of Hira Traders").selectOption("won");
  await page.getByRole("button", { name: "Make customer" }).click();
  await expect(page.getByRole("region", { name: "Became a customer" })).toContainText("Hira Traders");

  await open(page, "Customers");
  await page.getByRole("button", { name: "Hira Traders" }).click();
  await page.getByLabel("Groups").fill("Dealers");
  await page.getByRole("button", { name: "Save details" }).click();
  await page.getByLabel("Group", { exact: true }).selectOption("Dealers");
  await expect(page.getByRole("button", { name: "Aslam", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Message customers" }).click();
  await page.getByRole("button", { name: "Write my own message" }).click();
  await page.getByLabel("Your message").fill("Salam {name}, naya stock aa gaya");
  const link = page.getByRole("region", { name: "Message customers" }).getByRole("link", { name: "Open in WhatsApp" });
  await expect(link).toHaveAttribute("href", "https://wa.me/923001234567?text=Salam%20Hira%20Traders%2C%20naya%20stock%20aa%20gaya");
});
