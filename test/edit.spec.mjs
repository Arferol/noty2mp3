import { test, expect } from "@playwright/test";

const note = (p, { voice = 1, staff = 1, dur = 1, type = "quarter", extra = "", chord = false, alter = 0 } = {}) =>
  `<note>${chord ? "<chord/>" : ""}${p === "r" ? "<rest/>" : `<pitch><step>${p[0]}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${p[1]}</octave></pitch>`}<duration>${dur}</duration><voice>${voice}</voice><type>${type}</type><staff>${staff}</staff>${extra}</note>`;
const back = (d) => `<backup><duration>${d}</duration></backup>`;
const attrs = (fifths = 0, beats = 4) => `<attributes><divisions>1</divisions><key><fifths>${fifths}</fifths></key><time><beats>${beats}</beats><beat-type>4</beat-type></time></attributes>`;
const xml = (...ms) => `<score-partwise><part-list><score-part id="P1"><part-name>x</part-name></score-part></part-list><part id="P1">${ms.map((m) => `<measure>${m}</measure>`).join("")}</part></score-partwise>`;

// Provede úpravy [[název, id, ...parametry]] a vrátí hlasy "začátek:délka:výška", vybranou notu a podezřelé takty.
const run = (page, src, ...ops) => page.evaluate(async ([src, ops]) => {
  const E = await import("/edit.js"), M = await import("/music.js");
  const doc = E.load(src);
  let last = null;
  for (const [fn, id, ...args] of ops) last = E[fn](E.find(doc, id === "last" ? last : id), ...args);
  const s = M.parsePages([E.save(doc)]);
  return { last, voices: s.voices.map((v) => v.notes.map((n) => `${n.t}:${n.d}:${n.midi}`).join(" ")), bad: E.problems([doc]).map((m) => m.measure), xml: E.save(doc), shown: E.forDisplay(doc) };
}, [src, ops]);

test.beforeEach(({ page }) => page.goto("/ukazka.jpg"));

test("výška se mění podle předznamenání a posuvka jde přepsat", async ({ page }) => {
  const src = xml(attrs(-2) + note("A4") + note("C5"));
  expect((await run(page, src, ["move", "p0n0", 1])).voices).toEqual(["0:1:70 1:1:72"]); // b
  expect((await run(page, src, ["move", "p0n0", 1], ["setAlter", "p0n0", 0])).voices).toEqual(["0:1:71 1:1:72"]); // h
  expect((await run(page, src, ["move", "p0n0", -7])).voices).toEqual(["0:1:57 1:1:72"]);
});

test("změna délky posune jen další noty téhož hlasu", async ({ page }) => {
  const src = xml(attrs() + note("C5", { dur: 2, type: "half" }) + note("D5") + note("E5") + back(4) + note("C4", { voice: 2, dur: 4, type: "whole" }), note("F5", { dur: 4, type: "whole" }));
  const r = await run(page, src, ["setLength", "p0n0", "quarter", 1]);
  expect(r.voices).toEqual(["0:1.5:72 1.5:1:74 2.5:1:76 4:4:77", "0:4:60"]);
  expect(r.bad).toEqual([1]);
  const same = await run(page, src, ["setLength", "p0n0", "quarter", 1], ["setLength", "p0n0", "half"]);
  expect(same.voices).toEqual(["0:2:72 2:1:74 3:1:76 4:4:77", "0:4:60"]);
  expect(same.bad).toEqual([]);
});

test("prodloužení nejdřív vyplní mezeru, zkrácení odstraní překryv", async ({ page }) => {
  const gap = xml(attrs() + note("C5") + "<forward><duration>1</duration></forward>" + note("D5", { dur: 2, type: "half" }));
  expect((await run(page, gap, ["setLength", "p0n0", "half"])).voices).toEqual(["0:2:72 2:2:74"]);
  const over = xml(attrs() + note("C5", { dur: 2, type: "half" }) + back(1) + note("D5"));
  expect((await run(page, over, ["setLength", "p0n0", "quarter"])).voices).toEqual(["0:1:72 1:1:74"]);
});

test("přidání, smazání a pomlka", async ({ page }) => {
  const src = xml(attrs() + note("C5") + note("D5") + note("E5"));
  const r = await run(page, src, ["insert", "p0n1", 1]);
  expect(r.voices).toEqual(["0:1:72 1:1:74 2:1:74 3:1:76"]); expect(r.last).toBe("p0n3");
  expect((await run(page, src, ["insert", "p0n0", -1], ["move", "last", -1])).voices).toEqual(["0:1:71 1:1:72 2:1:74 3:1:76"]);
  const d = await run(page, src, ["remove", "p0n1"]);
  expect(d.voices).toEqual(["0:1:72 1:1:76"]); expect(d.last).toBe("p0n2");
  expect((await run(page, src, ["toggleRest", "p0n1"])).voices).toEqual(["0:1:72 2:1:76"]);
  expect((await run(page, src, ["toggleRest", "p0n1"], ["toggleRest", "p0n1"])).voices).toEqual(["0:1:72 1:1:72 2:1:76"]);
});

test("akord: přidání tónu i smazání spodního", async ({ page }) => {
  const src = xml(attrs() + note("C5") + note("E5", { chord: true }) + note("D5"));
  expect((await run(page, src, ["addToChord", "p0n0"])).voices).toEqual(["0:1:72 0:1:76 0:1:79 1:1:74"]);
  expect((await run(page, src, ["remove", "p0n0"])).voices).toEqual(["0:1:76 1:1:74"]);
});

test("ligatura přes takt: spojení, společná výška, zrušení", async ({ page }) => {
  const src = xml(attrs() + note("C5", { dur: 4, type: "whole" }), note("C5", { dur: 4, type: "whole" }));
  expect((await run(page, src, ["toggleTie", "p0n0"])).voices).toEqual(["0:8:72"]);
  expect((await run(page, src, ["toggleTie", "p0n0"], ["move", "p0n1", 1])).voices).toEqual(["0:8:74"]);
  expect((await run(page, src, ["toggleTie", "p0n0"], ["toggleTie", "p0n0"])).voices).toEqual(["0:4:72 4:4:72"]);
});

test("repetice a pokyny v upraveném taktu zůstanou", async ({ page }) => {
  const rep = `<barline location="right"><repeat direction="backward"/></barline>`;
  const r = await run(page, xml(attrs() + note("C5") + "<direction><direction-type><words>rit.</words></direction-type></direction>" + note("D5") + rep), ["remove", "p0n1"]);
  expect(r.voices).toEqual(["0:1:72 1:1:72"]); expect(r.xml).toContain("rit.");
});

test("odchylky od předznamenání jsou v notách vidět", async ({ page }) => {
  const signs = (x) => [...x.matchAll(/<accidental>(.*?)<\/accidental>/g)].map((m) => m[1]);
  const r = await run(page, xml(attrs(1) + note("F4", { alter: 1 }) + note("F4") + note("F4") + note("F4", { alter: 1 })));
  expect(signs(r.shown)).toEqual(["natural", "sharp"]); expect(signs(r.xml)).toEqual([]);
});

test("podezřelé takty: předtaktí a rozdělený takt nevadí", async ({ page }) => {
  const full = note("C5", { dur: 4, type: "whole" }), q = note("C5");
  const src = xml(attrs() + q, full, full, q + q + q, q, full, q + q + q + q + q, full, full, q + q + q);
  expect((await run(page, src)).bad).toEqual([7]);
});

test("v aplikaci: klepnout na notu, opravit, vrátit zpět", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => crossOriginIsolated);
  const buffer = Buffer.from(xml(attrs() + note("C5") + note("D5") + note("E5") + note("F5"), note("G5", { dur: 4, type: "whole" })));
  await page.setInputFiles("#file", { name: "pisen.musicxml", mimeType: "application/xml", buffer });
  const heads = page.locator("#pages g.note g.notehead"), name = page.locator("#edName");
  await heads.nth(1).click();
  await expect(name).toHaveText("Nota d², čtvrťová");
  await page.click("[data-do=up]"); await expect(name).toHaveText("Nota e², čtvrťová");
  await page.keyboard.press("ArrowUp"); await expect(name).toHaveText("Nota f², čtvrťová");
  await page.click("[data-len=half]");
  await expect(page.locator("#odd .chip")).toHaveText(["takt 1"]);
  await page.click("[data-do=remove]"); await expect(name).toHaveText("Nota e², čtvrťová");
  await expect(heads).toHaveCount(4);
  await page.keyboard.press("Control+z"); await expect(heads).toHaveCount(5);
  await page.click("#edUndo"); await expect(page.locator("#odd")).toBeHidden();
  await expect(name).toHaveText("Nota f², čtvrťová");
  await page.click("#edRedo"); await expect(name).toHaveText("Nota f², půlová");
  await page.click("#edUndo");
  // přehrát odsud: druhá nota začíná po jedné době
  await expect(page.locator("#edPlay")).toBeEnabled();
  await page.click("#edPlay");
  expect(await page.evaluate(() => document.querySelector("#player").currentTime)).toBeGreaterThan(0.8);
  // stažený soubor obsahuje opravu
  const [zip] = await Promise.all([page.waitForEvent("download"), page.click("#dlZip")]);
  const text = (await (await zip.createReadStream()).toArray()).join("");
  expect(text.match(/<step>.<\/step>/g).join("").replace(/<\/?step>/g, "")).toBe("CFEFG");
});
