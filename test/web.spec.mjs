import { test, expect } from "@playwright/test";

test("po otevření běží na více jádrech a zvuky se ještě nestahují", async ({ page }) => {
  const urls = []; page.on("request", (r) => urls.push(r.url()));
  await page.goto("/");
  await page.waitForFunction(() => crossOriginIsolated);
  await page.waitForLoadState("networkidle");
  expect(urls.filter((u) => /\.sf2|\/models\/|pyodide/.test(u))).toEqual([]);
  expect(urls.filter((u) => !u.startsWith("http://127.0.0.1"))).toEqual([]);
});

test("Safari zůstane u jednoho jádra a stránka se neobnovuje", async ({ browser }) => {
  const ctx = await browser.newContext({ userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  const page = await ctx.newPage(); let loads = 0; page.on("load", () => loads++);
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.waitForTimeout(500);
  expect([loads, await page.evaluate(() => crossOriginIsolated)]).toEqual([1, false]);
  await ctx.close();
});

const XML = `<score-partwise><part id="P1"><measure><attributes><divisions>1</divisions></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;
test("varhany i klavír hrají a bez internetu aplikace funguje dál", async ({ page, context }) => {
  const banks = []; page.on("request", (r) => /\.sf2/.test(r.url()) && banks.push(r.url().split("/").pop()));
  const upload = async () => {
    await page.setInputFiles("#file", { name: "nota.musicxml", mimeType: "application/xml", buffer: Buffer.from(XML) });
    await expect(page.locator("#dlMp3")).toBeEnabled();
    await expect(page.locator("#pages svg").first()).toBeVisible();
  };
  await page.goto("/");
  await page.waitForFunction(() => crossOriginIsolated);
  await upload();
  expect(banks).toEqual(["varhany.sf2"]);
  await page.click("#instPiano");
  await expect(page.locator("#audioState")).toHaveText(/^Klavír, /);
  expect(banks).toEqual(["varhany.sf2", "klavir.sf2"]);
  await page.waitForFunction(async () => (await (await caches.open("noty2mp3-aplikace")).keys()).some((k) => k.url.includes("openjpeg.wasm?")));
  await context.setOffline(true);
  await page.reload();
  await upload();
  await expect(page.locator("#audioState")).toHaveText(/^Klavír, /);
});
