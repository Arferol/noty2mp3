import { test, expect } from "@playwright/test";

// Celý průchod: PDF s notami jako obrázek -> rozpoznání -> zvuk -> MP3. Trvá i přes minutu.
test("z PDF s notami jako obrázek vznikne MP3", async ({ page }) => {
  test.setTimeout(300000);
  await page.goto("/");
  await page.waitForFunction(() => crossOriginIsolated);
  await page.setInputFiles("#file", "test/fixtures/obrazek-ccitt.pdf");
  await expect(page.locator("#dlMp3")).toBeEnabled({ timeout: 280000 });
  await expect(page.locator("#summary")).toHaveText("· 2 osnovy · 2 hlasy · 84 not");
  await expect(page.locator("#pages svg").first()).toBeVisible();
  const [mp3] = await Promise.all([page.waitForEvent("download"), page.click("#dlMp3")]);
  expect(mp3.suggestedFilename()).toBe("obrazek-ccitt.mp3");
});
