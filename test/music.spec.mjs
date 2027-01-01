import { test, expect } from "@playwright/test";

const note = (p, { voice = 1, staff = 1, dur = 4, tie = "" } = {}) =>
  `<note><pitch><step>${p[0]}</step><octave>${p[1]}</octave></pitch><duration>${dur}</duration>${tie && `<tie type="${tie}"/>`}<voice>${voice}</voice><staff>${staff}</staff></note>`;
const back = "<backup><duration>4</duration></backup>";
const rep = (dir) => `<barline><repeat direction="${dir}"/></barline>`;
const end = (type, n) => `<barline><ending type="${type}" number="${n}"/></barline>`;
const xml = (...ms) => `<score-partwise><part id="P1">${ms.map((m) => `<measure>${m}</measure>`).join("")}</part></score-partwise>`;
const parse = (page, ...pages) => page.evaluate(async (t) => (await import("/music.js")).parsePages(t), pages);
const NAMES = { 60: "C4", 72: "C5", 74: "D5", 76: "E5", 77: "F5", 79: "G5" };
const melody = (s) => s.voices[0].notes.map((n) => NAMES[n.midi]).join(" ");

test.beforeEach(({ page }) => page.goto("/ukazka.jpg"));

test("bez repetic se nic nemění", async ({ page }) => {
  const s = await parse(page, xml(note("C5"), note("D5")));
  expect(melody(s)).toBe("C5 D5"); expect(s.length).toBe(8);
});

test("repetice od začátku i od znaménka", async ({ page }) => {
  expect(melody(await parse(page, xml(note("C5"), note("D5") + rep("backward"), note("E5"))))).toBe("C5 D5 C5 D5 E5");
  const s = await parse(page, xml(note("C5"), rep("forward") + note("D5"), note("E5") + rep("backward"), note("F5")));
  expect(melody(s)).toBe("C5 D5 E5 D5 E5 F5");
  expect(s.voices[0].notes.map((n) => n.t)).toEqual([0, 4, 8, 12, 16, 20]);
});

test("prima a sekunda volta", async ({ page }) => {
  const s = await parse(page, xml(note("C5"), end("start", 1) + note("D5") + end("stop", 1) + rep("backward"),
    end("start", 2) + note("E5") + end("stop", 2), note("F5"), note("G5") + rep("backward")));
  expect(melody(s)).toBe("C5 D5 C5 E5 F5 G5 F5 G5");
});

test("volta bez repetice nezahodí noty", async ({ page }) => {
  expect(melody(await parse(page, xml(note("C5"), end("start", 1) + note("D5") + end("stop", 1), end("start", 2) + note("E5") + end("stop", 2))))).toBe("C5 D5 E5");
});

test("repetice přes dvě strany", async ({ page }) => {
  expect(melody(await parse(page, xml(note("C5"), rep("forward") + note("D5")), xml(note("E5") + rep("backward"), note("F5"))))).toBe("C5 D5 E5 D5 E5 F5");
});

test("ligatura přes takt i přes stranu je jedna nota", async ({ page }) => {
  const s = await parse(page, xml(note("C5", { tie: "start" })), xml(note("C5", { tie: "stop" })));
  expect(s.voices[0].notes).toMatchObject([{ t: 0, d: 8 }]);
});

test("strany s různým počtem hlasů se nepomíchají", async ({ page }) => {
  const three = xml(note("C5") + back + note("C4", { voice: 5, staff: 2 }) + back + note("C3", { voice: 6, staff: 2 }));
  const four = xml(note("D5") + back + note("G4", { voice: 2 }) + back + note("D4", { voice: 5, staff: 2 }) + back + note("D3", { voice: 6, staff: 2 }));
  const two = xml(note("E5") + back + note("E3", { voice: 5, staff: 2 }));
  const s = await parse(page, three, four, two);
  expect(s.voices.map((v) => [v.staff, v.notes.map((n) => [n.t, n.midi])])).toEqual([
    [11, [[0, 72], [4, 74], [8, 76]]],
    [11, [[4, 67]]],
    [12, [[0, 60], [4, 62]]],
    [12, [[0, 48], [4, 50], [8, 52]]],
  ]);
});
