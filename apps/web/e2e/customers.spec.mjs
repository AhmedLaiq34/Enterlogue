import { createDraft, expect, open, PURCHASE, resolveIssues, signIn, summary, test } from "./fixtures.mjs";

const MESSAGE =
  "Aslam ko 2 bottle doodh becha 150 rupay each, sab udhaar. Danish naya customer hai, number 0300 1234567, " +
  "kal call karna. Dukaan ka kiraya 200 cash diya";

async function speak(page, shop) {
  await signIn(page, shop.owner);
  await createDraft(page, PURCHASE);
  await resolveIssues(page);
  await page.getByRole("button", { name: /^Approve revision/ }).click();
  await expect(page.getByRole("heading", { name: "Purchase recorded" })).toBeVisible();
  await open(page, "Speak once");
  await page.getByLabel("What happened").fill(MESSAGE);
  await page.getByRole("button", { name: "Read my message" }).click();
  await expect(page.getByRole("table", { name: "What will change" })).toBeVisible();
}

test("one message and one approval update stock, money and customers", async ({ page, shop }) => {
  await speak(page, shop);
  const before = await summary(page, shop.owner);

  const said = page.getByRole("region", { name: "Everything you said" });
  const changes = page.getByRole("table", { name: "What will change" });
  await expect(said.getByRole("listitem", { name: "New customer: Danish" })).toContainText("+923001234567");
  await expect(said.getByRole("listitem", { name: "Sale: Sold to Aslam" })).toContainText("PKR 300.00 on credit");
  await expect(changes.getByRole("row", { name: /Aslam owes you/ })).toContainText("PKR 300.00");
  await expect(changes.getByRole("row", { name: /Stock/ })).toBeVisible();
  expect(await summary(page, shop.owner)).toEqual(before);

  // Leaving a part out takes its change away; putting it back restores it.
  const rent = said.getByRole("listitem", { name: "Expense: Rent" });
  await rent.getByRole("button", { name: "Leave out" }).click();
  await expect(changes.getByRole("row", { name: /^Cash/ })).toHaveCount(0);
  await rent.getByRole("button", { name: "Put back" }).click();
  await expect(changes.getByRole("row", { name: /^Cash/ })).toBeVisible();

  await page.getByRole("button", { name: "Approve all" }).click();
  const recorded = page.getByRole("region", { name: "Recorded" });
  await expect(recorded.getByRole("heading", { name: "Everything is recorded" })).toBeVisible();
  for (const line of ["Sale", "Expense", "New customer", "Call"])
    await expect(recorded.getByRole("listitem").filter({ hasText: line }).first()).toBeVisible();
  const after = await summary(page, shop.owner);
  expect(after.receivable_paisa - before.receivable_paisa).toBe(30000);
  expect(after.cash_paisa - before.cash_paisa).toBe(-20000);

  await open(page, "Customers");
  await expect(page.getByRole("region", { name: "Follow-ups to do" })).toContainText("Danish");
  await expect(page.getByRole("row", { name: /Aslam/ })).toContainText("PKR 300.00");
});

test("a sale is corrected inside the message before the approval", async ({ page, shop }) => {
  await speak(page, shop);
  const sale = page.getByRole("listitem", { name: "Sale: Sold to Aslam" });
  await sale.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("button", { name: "Approve all" })).toBeDisabled();
  await expect(sale.getByRole("button", { name: /^Approve revision/ })).toHaveCount(0);
  await sale.getByLabel(/^Quantity/).fill("3");
  for (const box of await sale.getByRole("checkbox").all()) await box.check();
  await sale.getByRole("button", { name: "Save revision" }).click();
  await expect(sale.getByText(/Revision 2 saved/)).toBeVisible();
  await sale.getByRole("button", { name: "Close" }).click();
  await expect(sale).toContainText("PKR 450.00 on credit");
  await page.getByRole("button", { name: "Approve all" }).click();
  await expect(page.getByRole("heading", { name: "Everything is recorded" })).toBeVisible();
  expect((await summary(page, shop.owner)).receivable_paisa).toBe(45000);
});

test("a lost reply is checked after a reload and recorded once", async ({ page, shop }) => {
  await speak(page, shop);
  await page.route("**/api/assist/approve", async (route) => {
    await route.fetch(); // the service records it, and the reply is lost
    await route.abort();
  });
  await page.getByRole("button", { name: "Approve all" }).click();
  await expect(page.getByRole("button", { name: "Check this approval" })).toBeEnabled();
  const books = await summary(page, shop.owner);
  await page.unroute("**/api/assist/approve");

  await page.reload();
  await open(page, "Speak once");
  await page.getByRole("button", { name: "Check this approval" }).click();
  await expect(page.getByText("Nothing was recorded twice.")).toBeVisible();
  expect(await summary(page, shop.owner)).toEqual(books);
});

test("a customer's details, reminder and follow-up", async ({ page, shop }) => {
  const headers = { Authorization: `Bearer ${shop.owner}` };
  const { parties } = await (await page.request.get("/api/catalog", { headers })).json();
  const aslam = parties.find((party) => party.name === "Aslam").id;
  const draft = await (
    await page.request.post("/api/entries", {
      headers,
      data: { kind: "opening", party_id: aslam, amount_paisa: 4500000 },
    })
  ).json();
  await page.request.post(`/api/drafts/${draft.id}/confirm`, { headers, data: { version: 1, key: "debt" } });

  await signIn(page, shop.owner);
  await open(page, "Customers");
  await page.getByRole("button", { name: "Aslam", exact: true }).click();
  const reminder = page.getByRole("region", { name: "Payment reminder" });
  await expect(reminder).toContainText("mein aap ka baqaya PKR 45,000 hai");
  await expect(reminder).toContainText("Add a phone number");
  await page.getByLabel("Phone", { exact: true }).fill("0300 1234567");
  await page.getByLabel("Credit limit (PKR)").fill("40000");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(reminder.getByRole("link", { name: "Open in WhatsApp" })).toHaveAttribute(
    "href",
    /^https:\/\/wa\.me\/923001234567\?text=/,
  );
  await expect(page.getByText("Over limit")).toBeVisible();
  await reminder.getByRole("button", { name: "English" }).click();
  await expect(reminder).toContainText("Your balance at Browser test shop is PKR 45,000.");

  await page.getByLabel("Follow-up note").fill("Pays after the wedding");
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await expect(page.getByRole("region", { name: "Follow-ups", exact: true })).toContainText("Pays after the wedding");
  await page.getByRole("button", { name: "Open statement" }).click();
  await expect(page.getByRole("heading", { name: "Party statements" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Party statement" })).toContainText("Aslam");
});
