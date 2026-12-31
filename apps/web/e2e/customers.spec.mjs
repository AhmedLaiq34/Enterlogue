import { createDraft, expect, open, PURCHASE, resolveIssues, signIn, summary, test } from "./fixtures.mjs";

const MESSAGE =
  "Aslam ko 2 bottle doodh becha 150 rupay each, sab udhaar. Danish naya customer hai, number 0300 1234567, " +
  "kal call karna. Dukaan ka kiraya 200 cash diya";

test("one message fills the books and the customer records", async ({ page, shop }) => {
  await signIn(page, shop.owner);
  await createDraft(page, PURCHASE);
  await resolveIssues(page);
  await page.getByRole("button", { name: /^Approve revision/ }).click();
  await expect(page.getByRole("heading", { name: "Purchase recorded" })).toBeVisible();
  const before = await summary(page, shop.owner);

  await open(page, "Speak once");
  await page.getByLabel("What happened").fill(MESSAGE);
  await page.getByRole("button", { name: "Make the cards" }).click();
  await expect(page.getByText("4 cards to check.")).toBeVisible();

  // The sale and the expense prepared themselves, and nothing is posted yet.
  await expect(page.getByRole("heading", { name: "Review draft" })).toBeVisible();
  const expense = page.getByRole("region", { name: "Entry review" });
  await expect(expense.getByRole("heading", { name: "Expense" })).toBeVisible();
  expect(await summary(page, shop.owner)).toEqual(before);

  // The follow-up waits for the new customer.
  const followup = page.getByRole("region", { name: "Follow-up" });
  await expect(followup.getByRole("button", { name: "Save follow-up" })).toBeDisabled();
  await page.getByRole("button", { name: "Add customer" }).click();
  await expect(page.getByText("Danish is saved.")).toBeVisible();
  await followup.getByRole("button", { name: "Save follow-up" }).click();
  await expect(followup.getByRole("status")).toContainText("It is in Customers.");

  await expense.getByRole("button", { name: /^Approve revision/ }).click();
  await expect(page.getByRole("region", { name: "Posted entry" })).toBeVisible();
  await resolveIssues(page);
  await page.getByRole("button", { name: /^Approve revision/ }).click();
  await expect(page.getByRole("heading", { name: "Sale recorded" })).toBeVisible();
  const after = await summary(page, shop.owner);
  expect(after.receivable_paisa - before.receivable_paisa).toBe(30000);
  expect(after.cash_paisa - before.cash_paisa).toBe(-20000);

  await open(page, "Customers");
  await expect(page.getByRole("region", { name: "Follow-ups to do" })).toContainText("Danish");
  await expect(page.getByRole("row", { name: /Aslam/ })).toContainText("PKR 300.00");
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
