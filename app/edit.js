// Opravy not přímo v aplikaci: úpravy MusicXML jedné strany (dokument DOM) podle id noty.
// Upravovaný takt se rozloží na hlasy (nota = začátek + délka) a po změně znovu složí,
// takže se při změně délky posunou jen další noty téhož hlasu.

const STEPS = ["C", "D", "E", "F", "G", "A", "B"];
const SHARPS = ["F", "C", "G", "D", "A", "E", "B"];
// pořadí prvků v notě podle MusicXML
const ORDER = ["grace", "cue", "chord", "pitch", "unpitched", "rest", "duration", "tie", "instrument", "footnote", "level", "voice",
  "type", "dot", "accidental", "time-modification", "stem", "notehead", "notehead-text", "staff", "beam", "notations", "lyric", "play"];
export const LENGTHS = { whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25 }; // v dobách

const kid = (el, name) => { for (const c of el?.children || []) if (c.localName === name) return c; return null; };
const kids = (el, name) => [...(el?.children || [])].filter((c) => c.localName === name);
const txt = (el, name, d = "") => kid(el, name)?.textContent.trim() ?? d;
const num = (el, name, d = 0) => { const v = parseFloat(txt(el, name)); return Number.isFinite(v) ? v : d; };
const drop = (el, ...names) => { for (const n of names) for (const k of kids(el, n)) k.remove(); };
const make = (doc, name, text, attrs = {}) => {
  const e = doc.createElementNS(doc.documentElement.namespaceURI, name);
  if (text !== undefined) e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
// vloží do noty prvek na správné místo
function put(note, el) {
  const rank = ORDER.indexOf(el.localName);
  note.insertBefore(el, [...note.children].find((c) => ORDER.indexOf(c.localName) > rank) || null);
  return el;
}
const isRest = (n) => !!kid(n, "rest");
const voiceOf = (n) => `${txt(n, "staff", "1")}/${txt(n, "voice", "1")}`;
const measureOf = (n) => n.parentNode;
const pitchIndex = (n) => { const p = kid(n, "pitch"); return num(p, "octave") * 7 + STEPS.indexOf(txt(p, "step")); };
const samePitch = (a, b) => { const p = kid(a, "pitch"), q = kid(b, "pitch"); return !!p && !!q && pitchIndex(a) === pitchIndex(b) && num(p, "alter") === num(q, "alter"); };

// ---------- načtení a uložení
// Každá nota a takt dostanou id, které Verovio přenese do obrázku. Dílky doby se zjemní,
// aby šla zapsat i šestnáctina s tečkou.
export function load(xml, page = 0, keepIds = false) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("Soubor není platné MusicXML.");
  const divs = [...doc.getElementsByTagName("divisions")];
  const k = [1, 2, 4, 8].find((f) => divs.every((d) => (parseFloat(d.textContent) * f) % 8 === 0)) || 8;
  if (k > 1) for (const el of [...divs, ...doc.getElementsByTagName("duration")]) el.textContent = String(parseFloat(el.textContent) * k);
  if (keepIds === true) return doc; // krok zpět: id už noty mají
  [...doc.getElementsByTagName("note")].forEach((n, i) => n.setAttribute("id", `p${page}n${i}`));
  [...doc.getElementsByTagName("measure")].forEach((m, i) => m.setAttribute("id", `p${page}m${i}`));
  return doc;
}
export function save(doc) {
  const s = new XMLSerializer().serializeToString(doc);
  return s.startsWith("<?xml") ? s : `<?xml version="1.0" encoding="UTF-8"?>\n${s}`;
}
export const find = (doc, id) => [...doc.getElementsByTagName("note"), ...doc.getElementsByTagName("measure")].find((n) => n.getAttribute("id") === id) || null;
const newId = (doc, note) => {
  const page = note.getAttribute("id").split("n")[0];
  let i = doc.getElementsByTagName("note").length;
  while (find(doc, `${page}n${i}`)) i++;
  return `${page}n${i}`;
};

// Dílky na dobu, předznamenání a takt platné v daném taktu.
function context(measure, staff = "1") {
  const c = { divisions: 1, fifths: 0, beats: 0 };
  for (const m of kids(measure.parentNode, "measure")) {
    for (const a of kids(m, "attributes")) {
      c.divisions = num(a, "divisions", c.divisions);
      for (const k of kids(a, "key")) if (!k.getAttribute("number") || k.getAttribute("number") === staff) c.fifths = num(k, "fifths", c.fifths);
      const t = kid(a, "time");
      if (t) c.beats = txt(t, "beats").split("+").reduce((s, b) => s + (+b || 0), 0) * 4 / num(t, "beat-type", 4);
    }
    if (m === measure) break;
  }
  return c;
}
const keyAlter = (fifths, step) => (fifths > 0 ? (SHARPS.indexOf(step) < fifths ? 1 : 0) : SHARPS.indexOf(step) >= 7 + fifths ? -1 : 0);

// ---------- takt <-> hlasy
// { head, tail, voices: hlas -> [{ t, d, notes, pre }] }; pre = prvky stojící těsně před notou (pokyny, přírazy)
function readMeasure(m) {
  const out = { head: [], tail: [], voices: new Map() };
  let cur = 0, pre = [], last = null, started = false;
  for (const el of [...m.children]) {
    const tag = el.localName;
    if (tag === "backup") { cur -= num(el, "duration"); started = true; }
    else if (tag === "forward") { cur += num(el, "duration"); started = true; }
    else if (tag === "note" && !kid(el, "grace")) {
      started = true;
      if (kid(el, "chord") && last) { last.notes.push(el); continue; }
      last = { t: cur, d: num(el, "duration"), notes: [el], pre };
      pre = []; cur += last.d;
      const v = voiceOf(el);
      if (!out.voices.has(v)) out.voices.set(v, []);
      out.voices.get(v).push(last);
    } else if (tag === "barline" && el.getAttribute("location") !== "left" && started) out.tail.push(el);
    else if (!started && tag !== "note") out.head.push(el);
    else pre.push(el);
  }
  out.tail.unshift(...pre);
  for (const v of out.voices.values()) v.sort((a, b) => a.t - b.t);
  return out;
}
function writeMeasure(m, model) {
  const doc = m.ownerDocument, step = (name, d) => { const e = make(doc, name); e.append(make(doc, "duration", String(d))); m.append(e); };
  const all = [...model.voices.values()].flat();
  const len = Math.max(0, ...all.map((e) => e.t + e.d));
  while (m.firstChild) m.firstChild.remove();
  m.append(...model.head);
  let cur = 0;
  const go = (t) => { if (t < cur) step("backup", cur - t); else if (t > cur) step("forward", t - cur); cur = t; };
  for (const events of model.voices.values()) for (const e of events) {
    go(e.t);
    e.notes.forEach((n, i) => { drop(n, "chord"); if (i) put(n, make(doc, "chord")); });
    m.append(...e.pre, ...e.notes);
    cur += e.d;
  }
  go(len);
  m.append(...model.tail);
}
// Najde notu v rozloženém taktu a po úpravě takt zase složí.
function editEvent(note, fn) {
  const m = measureOf(note), model = readMeasure(m), events = model.voices.get(voiceOf(note));
  const i = events?.findIndex((e) => e.notes.includes(note)) ?? -1;
  if (i < 0) return null;
  const r = fn(events, i, model);
  writeMeasure(m, model);
  return r;
}
const unbeam = (events) => events.forEach((e) => e.notes.forEach((n) => drop(n, "beam")));
// Změní délku noty a posune další noty hlasu. Mezeru za notou nejdřív vyplní, překryv nejdřív odstraní.
function resize(events, i, d) {
  const e = events[i], next = events[i + 1], delta = d - e.d;
  const slack = next ? next.t - (e.t + e.d) : 0;
  const shift = delta > 0 ? Math.max(0, delta - Math.max(0, slack)) : Math.min(0, delta + Math.max(0, -slack));
  for (const x of events.slice(i + 1)) x.t += shift;
  e.d = d;
}

// ---------- ligatury
const voiceEvents = (note) => kids(measureOf(note).parentNode, "measure").flatMap((m) => readMeasure(m).voices.get(voiceOf(note)) || []);
function neighborEvent(note, dir) {
  const ev = voiceEvents(note), i = ev.findIndex((e) => e.notes.includes(note));
  return i < 0 ? null : ev[i + dir] || null;
}
const hasTie = (n, type) => kids(n, "tie").some((t) => t.getAttribute("type") === type);
function setTie(n, type, on) {
  const nots = kid(n, "notations");
  for (const t of [...kids(n, "tie"), ...kids(nots, "tied")]) if (t.getAttribute("type") === type) t.remove();
  if (!on) return;
  put(n, make(n.ownerDocument, "tie", undefined, { type }));
  (nots || put(n, make(n.ownerDocument, "notations"))).append(make(n.ownerDocument, "tied", undefined, { type }));
}
function tiePartner(n, dir) {
  if (!hasTie(n, dir > 0 ? "start" : "stop")) return null;
  return neighborEvent(n, dir)?.notes.find((x) => samePitch(n, x) && hasTie(x, dir > 0 ? "stop" : "start")) || null;
}
// všechny noty svázané ligaturou s touto (včetně jí)
function tieChain(n) {
  const out = [n];
  for (const dir of [-1, 1]) for (let x = tiePartner(n, dir); x && !out.includes(x); x = tiePartner(x, dir)) out.push(x);
  return out;
}
function untie(n) {
  const a = tiePartner(n, -1), b = tiePartner(n, 1);
  if (a) setTie(a, "start", false);
  if (b) setTie(b, "stop", false);
  setTie(n, "start", false); setTie(n, "stop", false);
}

// ---------- úpravy (vracejí id noty, která má být vybraná, nebo null, když to nejde)
function setPitch(n, step, octave, alter) {
  const p = kid(n, "pitch");
  while (p.firstChild) p.firstChild.remove();
  const doc = n.ownerDocument;
  p.append(make(doc, "step", step));
  if (alter) p.append(make(doc, "alter", String(alter)));
  p.append(make(doc, "octave", String(octave)));
  drop(n, "accidental");
}
// o stupně nahoru/dolů, posuvky podle předznamenání
export function move(n, steps) {
  if (isRest(n) || !kid(n, "pitch")) return null;
  const i = pitchIndex(n) + steps;
  if (i < 7 || i > 8 * 7) return null; // C1–C8
  const step = STEPS[i % 7], alter = keyAlter(context(measureOf(n), txt(n, "staff", "1")).fifths, step);
  for (const x of tieChain(n)) setPitch(x, step, Math.floor(i / 7), alter);
  return n.id;
}
export function setAlter(n, alter) {
  const p = kid(n, "pitch");
  if (!p) return null;
  const step = txt(p, "step"), octave = num(p, "octave");
  for (const x of tieChain(n)) setPitch(x, step, octave, alter);
  return n.id;
}
function writeLength(n, type, dots, d) {
  drop(n, "type", "dot");
  kid(n, "rest")?.removeAttribute("measure");
  const doc = n.ownerDocument;
  put(n, make(doc, "type", type));
  for (let i = 0; i < dots; i++) put(n, make(doc, "dot"));
  kid(n, "duration").textContent = String(d);
}
export function setLength(n, type, dots = 0) {
  const { divisions } = context(measureOf(n)), tm = kid(n, "time-modification");
  let d = LENGTHS[type] * (2 - 0.5 ** dots) * divisions;
  if (tm) d = d * num(tm, "normal-notes", 1) / num(tm, "actual-notes", 1);
  if (!Number.isInteger(d)) return null;
  return editEvent(n, (events, i) => {
    resize(events, i, d);
    for (const x of events[i].notes) writeLength(x, type, dots, d);
    unbeam(events);
    return n.id;
  });
}
function toRest(events, i) {
  const e = events[i], n = e.notes[0];
  drop(n, "pitch", "unpitched", "accidental", "stem", "notehead", "notations", "lyric", "tie");
  put(n, make(n.ownerDocument, "rest"));
  e.notes.slice(1).forEach((x) => x.remove());
  e.notes = [n];
  unbeam(events);
  return n.id;
}
// nota <-> pomlka
export function toggleRest(n) {
  if (!isRest(n)) {
    for (const x of chordOf(n)) untie(x);
    return editEvent(n, toRest);
  }
  const src = [neighborEvent(n, -1), neighborEvent(n, 1)].flatMap((e) => e?.notes || []).find((x) => kid(x, "pitch"));
  drop(n, "rest");
  const p = put(n, src ? kid(src, "pitch").cloneNode(true) : make(n.ownerDocument, "pitch"));
  if (!src) { p.append(make(n.ownerDocument, "step", "B"), make(n.ownerDocument, "octave", "4")); return move(n, 0); }
  return n.id;
}
const chordOf = (n) => { for (const v of readMeasure(measureOf(n)).voices.values()) for (const e of v) if (e.notes.includes(n)) return e.notes; return [n]; };
// Smaže notu; další noty hlasu se přisunou. Vrací notu, která zůstane vybraná ("" = v hlasu už žádná není).
export function remove(n) {
  untie(n);
  const around = neighborEvent(n, 1) || neighborEvent(n, -1);
  return editEvent(n, (events, i, model) => {
    const e = events[i];
    if (e.notes.length > 1) {
      e.notes = e.notes.filter((x) => x !== n);
      return e.notes[0].id;
    }
    if (kid(n, "time-modification")) return toRest(events, i); // triola by se rozpadla
    unbeam(events);
    resize(events, i, 0);
    const next = events[i + 1];
    if (next) next.pre.unshift(...e.pre); else model.tail.unshift(...e.pre);
    events.splice(i, 1);
    return around?.notes[0].id || "";
  });
}
function copyNote(n) {
  const c = n.cloneNode(true);
  c.setAttribute("id", newId(n.ownerDocument, n));
  drop(c, "chord", "tie", "beam", "notations", "lyric", "accidental", "time-modification");
  return c;
}
// Přidá stejně dlouhou notu před (dir = -1) nebo za (dir = 1) vybranou.
export function insert(n, dir) {
  const { divisions } = context(measureOf(n)), tm = kid(n, "time-modification");
  if (dir > 0) { const b = tiePartner(n, 1); if (b) { setTie(b, "stop", false); setTie(n, "start", false); } }
  else { const a = tiePartner(n, -1); if (a) { setTie(a, "start", false); setTie(n, "stop", false); } }
  return editEvent(n, (events, i) => {
    const e = events[i], c = copyNote(n);
    let d = e.d;
    if (tm || !LENGTHS[txt(c, "type")]) { d = divisions; writeLength(c, "quarter", 0, d); }
    const rest = events.slice(dir > 0 ? i + 1 : i), prev = events[dir > 0 ? i : i - 1];
    const from = prev ? prev.t + prev.d : 0, gap = rest.length ? Math.max(0, rest[0].t - from) : Infinity;
    const shift = Math.max(0, d - gap);
    for (const x of rest) x.t += shift;
    const t = dir > 0 ? from : rest[0].t - d;
    events.splice(dir > 0 ? i + 1 : i, 0, { t, d, notes: [c], pre: [] });
    unbeam(events);
    return c.getAttribute("id");
  });
}
// Přidá do akordu tón o tercii výš (nad nejvyšší).
export function addToChord(n) {
  if (!kid(n, "pitch")) return null;
  const id = editEvent(n, (events, i) => {
    const e = events[i], top = e.notes.reduce((a, b) => (pitchIndex(b) > pitchIndex(a) ? b : a)), c = copyNote(top);
    const tm = kid(top, "time-modification");
    if (tm) put(c, tm.cloneNode(true));
    e.notes.push(c);
    return c.getAttribute("id");
  });
  return id && (move(find(n.ownerDocument, id), 2) || id);
}
export function toggleFermata(n) {
  const nots = kid(n, "notations") || put(n, make(n.ownerDocument, "notations"));
  if (kid(nots, "fermata")) drop(nots, "fermata");
  else nots.append(make(n.ownerDocument, "fermata"));
  return n.id;
}
const tieTarget = (n) => neighborEvent(n, 1)?.notes.find((x) => samePitch(n, x)) || null;
// Spojí notu ligaturou s další stejně vysokou notou, nebo ligaturu zruší.
export function toggleTie(n) {
  const next = tieTarget(n);
  if (!next && !hasTie(n, "start")) return null;
  const on = !(next && hasTie(n, "start") && hasTie(next, "stop"));
  setTie(n, "start", on && !!next);
  if (next) setTie(next, "stop", on);
  return n.id;
}

// ---------- co je vybráno
// Přibližné místo noty v původním obrázku; homr ho zapisuje jako komentář.
function imagePos(n) {
  const c = [...n.childNodes].find((x) => x.nodeType === 8 && /imgpos/.test(x.data));
  const pos = c?.data.match(/(-?\d+)\s*,\s*(-?\d+)/);
  return pos ? [+pos[1], +pos[2]] : null;
}
// Sousední nota téhož hlasu (i přes takt).
export const step = (n, dir) => neighborEvent(n, dir)?.notes[0].id || null;
export function describe(n) {
  const p = kid(n, "pitch"), m = measureOf(n);
  const next = p && tieTarget(n);
  return {
    measure: kids(m.parentNode, "measure").indexOf(m) + 1,
    rest: !p, name: p ? pitchName(txt(p, "step"), num(p, "alter"), num(p, "octave")) : "pomlka",
    alter: p ? num(p, "alter") : null, type: txt(n, "type"), dots: kids(n, "dot").length,
    fermata: !!kid(kid(n, "notations"), "fermata"), tied: !!next && hasTie(n, "start") && hasTie(next, "stop"), canTie: !!next,
    at: imagePos(n),
  };
}
// České názvy tónů: h¹, b, fis, es, As…
export function pitchName(step, alter, octave) {
  let s = step === "B" ? "h" : step.toLowerCase();
  if (alter > 0) s += "is".repeat(alter);
  else if (alter < 0) s = step === "B" ? (alter === -1 ? "b" : "heses") : /[AE]/.test(step) ? `${s}s${"es".repeat(-alter - 1)}` : s + "es".repeat(-alter);
  if (octave >= 4) return s + ["¹", "²", "³", "⁴", "⁵"][octave - 4];
  if (octave === 3) return s;
  return s[0].toUpperCase() + s.slice(1) + ["₂", "₁", ""][Math.max(0, octave)];
}

// Svislý rozsah not taktu v původním obrázku (pro výřez originálu).
export function imageSpan(measure) {
  const ys = [...measure.getElementsByTagName("note")].map((n) => imagePos(n)?.[1]).filter((y) => y !== undefined);
  return ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
}

// Takty, kde nesedí délky: hlasy končí různě, překrývají se, nebo takt neodpovídá označení taktu.
// Vrací [{ id, measure, note }]. Neúplné takty (předtaktí, rozdělený takt na konci řádku) nevadí.
export function problems(docs) {
  const list = docs.flatMap((doc, page) => [...doc.getElementsByTagName("part")].flatMap((part) => kids(part, "measure").map((m, i) => {
    const { divisions, beats } = context(m), voices = [...readMeasure(m).voices.values()];
    const ends = voices.map((v) => v.at(-1).t + v.at(-1).d), len = Math.max(0, ...ends);
    const off = voices.some((v, k) => ends[k] !== len || v[0].t > 0 || v.some((e, j) => j && e.t !== v[j - 1].t + v[j - 1].d));
    return { id: m.id, page, measure: i + 1, note: voices[0]?.[0].notes[0].id, off, len: len / divisions, beats };
  })));
  const same = (a, b) => Math.abs(a - b) < 0.01;
  const odd = list.filter((m, i) => {
    if (!m.note || !m.beats || m.off || same(m.len, m.beats)) return false;
    if (m.len > m.beats) return true;
    const a = list[i - 1], b = list[i + 1];
    return !(!a || !b || same(a.len + m.len, m.beats) || same(b.len + m.len, m.beats));
  });
  // když nesedí velká část taktů, není to chyba čtení, ale zápis (píseň bez taktů, hlasy jen v části taktu)
  const few = (l) => (l.length <= Math.max(2, list.length / 3) ? l : []);
  const bad = new Set([...few(odd), ...few(list.filter((m) => m.note && m.off))]);
  return list.filter((m) => bad.has(m));
}

// ---------- sazba
// Kopie pro Verovio: bez názvu partu a s doplněnými posuvkami (homr zapisuje jen výšku tónu,
// takže by odchylky od předznamenání nebyly v notách vidět).
export function forDisplay(doc) {
  const copy = doc.cloneNode(true);
  for (const p of copy.getElementsByTagName("part-name")) p.textContent = "";
  for (const m of copy.getElementsByTagName("measure")) {
    const state = new Map(), keys = new Map();
    const events = [...readMeasure(m).voices.values()].flat().sort((a, b) => a.t - b.t);
    for (const e of events) for (const n of e.notes) {
      const p = kid(n, "pitch");
      if (!p) continue;
      const staff = txt(n, "staff", "1"), name = txt(p, "step"), key = `${staff}/${name}${txt(p, "octave")}`, alter = num(p, "alter");
      if (!keys.has(staff)) keys.set(staff, context(m, staff).fifths);
      const now = state.get(key) ?? keyAlter(keys.get(staff), name);
      if (hasTie(n, "stop")) continue;
      if (alter !== now && !kid(n, "accidental")) {
        const sign = { "-2": "flat-flat", "-1": "flat", 0: "natural", 1: "sharp", 2: "double-sharp" }[alter];
        if (sign) put(n, make(copy, "accidental", sign));
      }
      state.set(key, alter);
    }
  }
  return save(copy);
}
