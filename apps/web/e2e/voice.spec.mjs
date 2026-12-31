// The browser's test microphone beeps once a second; the words come from here, not from a model.
import { expect, open, signIn, test } from "./fixtures.mjs";

test.use({
  launchOptions: {
    executablePath: process.env.CHROME_BIN || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

const picture = (page) => page.locator("canvas.voice-bars").evaluate((board) => board.toDataURL());

test("a voice note shows the voice, can be discarded, and is sent when it stops", async ({ page, shop }) => {
  let sent = 0;
  let fail = true;
  await page.route("**/api/transcribe", (route) => {
    sent += 1;
    return fail
      ? route.fulfill({ status: 503, json: { detail: "Try again soon." } })
      : route.fulfill({ json: { text: "Aslam ko 2 bottle doodh becha" } });
  });
  await signIn(page, shop.owner);
  await open(page, "New entry");
  await page.getByRole("button", { name: "Voice entry" }).click();
  const note = page.getByRole("group", { name: "Voice note" });

  await page.getByRole("button", { name: "Tap to speak" }).click();
  await expect(note.getByRole("timer")).toHaveText("0:01");
  const early = await picture(page);
  await expect.poll(() => picture(page)).not.toBe(early);
  await note.getByRole("button", { name: "Discard recording" }).click();
  await expect(note).toHaveCount(0);
  expect(sent).toBe(0);

  await page.getByRole("button", { name: "Tap to speak" }).click();
  await expect(note.getByRole("timer")).toHaveText("0:01");
  await note.getByRole("button", { name: "Stop and use recording" }).click();
  // A failure keeps the note, to play or send again.
  await expect(page.getByRole("alert").filter({ hasText: "Try again soon." })).toBeVisible();
  await expect(note.locator(".voice-shape i")).toHaveCount(48);
  await note.getByRole("button", { name: "Play your voice note" }).click();
  await expect(note.getByRole("button", { name: "Pause" })).toBeVisible();
  fail = false;
  await note.getByRole("button", { name: "Use this recording" }).click();
  await expect(page.getByRole("textbox")).toHaveValue("Aslam ko 2 bottle doodh becha");
  await expect(note.getByRole("button", { name: "Use this recording" })).toHaveCount(0);
  expect(sent).toBe(2);
});
