// Hudební jádro: MusicXML -> hlasy -> provedení (varhany/klavír) -> MIDI -> zvuk -> MP3.
// Čas se počítá v dobách (čtvrťových notách).

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const EPS = 1e-6;
export const GM = { piano: 0, organ: 19 };

const kid = (el, name) => { for (const c of el.children) if (c.localName === name) return c; return null; };
const kids = (el, name) => [...el.children].filter((c) => c.localName === name);
const num = (el, name, d = 0) => { const k = el && kid(el, name); return k ? parseFloat(k.textContent) : d; };

// ---------- MusicXML -> skladba
// Vrací { title, voices: [{ staff, voice, notes: [{ t, d, midi, fermata, ids }] }], length }; ids = noty v zápisu (viz edit.js)
export const parseMusicXML = (text) => parsePages([text]);

// Spojí strany za sebe a rozvine repetice (i když začínají na jedné straně a končí na jiné).
export function parsePages(texts) {
  const pages = texts.map(readPage);
  const slotOf = pairVoices(pages);
  const measures = pages.flatMap((p, i) => p.measures.map((m) => ({ ...m, page: i })));
  const voices = new Map(), open = new Map(); // open = svázané noty: hlas/výška -> nota
  let mStart = 0;
  for (const i of playOrder(measures)) {
    const m = measures[i];
    for (const n of m.notes) {
      const slot = slotOf[m.page].get(`${n.staff}/${n.voice}`);
      const t = mStart + n.t, tieKey = `${slot.key}/${n.midi}`, prev = open.get(tieKey);
      if (n.tieStop && prev && Math.abs(prev.t + prev.d - t) < 0.01) {
        prev.d += n.d; prev.fermata = prev.fermata || n.fermata; prev.ids.push(n.id);
        if (!n.tieStart) open.delete(tieKey);
        continue;
      }
      if (!voices.has(slot.key)) voices.set(slot.key, { staff: slot.staff, voice: slot.voice, notes: [] });
      const note = { t, d: n.d, midi: n.midi, fermata: n.fermata, ids: [n.id] };
      voices.get(slot.key).notes.push(note);
      if (n.tieStart) open.set(tieKey, note);
    }
    mStart += m.len;
  }
  const list = [...voices.values()];
  for (const v of list) v.notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
  list.sort((a, b) => a.staff - b.staff || mean(b) - mean(a));
  return { title: pages[0].title, voices: list, length: mStart };
}

// Jedna strana -> takty { len, notes, forward, backward, ending }; party se skládají přes sebe.
function readPage(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("Soubor není platné MusicXML.");
  const title = doc.querySelector("work-title, movement-title")?.textContent?.trim() || "";
  const measures = [];
  let partIdx = 0;
  for (const part of doc.getElementsByTagName("part")) {
    partIdx++;
    let divisions = 1, ending = null; // ending = čísla právě otevřené prima/sekunda volty
    kids(part, "measure").forEach((m, mi) => {
      const out = (measures[mi] ??= { len: 0, notes: [], forward: false, backward: 0, ending: null });
      let cur = 0, maxCur = 0, lastStart = 0, closes = false;
      for (const el of m.children) {
        const tag = el.localName;
        if (tag === "attributes") { const dv = kid(el, "divisions"); if (dv) divisions = parseFloat(dv.textContent) || 1; }
        else if (tag === "backup") cur -= num(el, "duration") / divisions;
        else if (tag === "forward") { cur += num(el, "duration") / divisions; maxCur = Math.max(maxCur, cur); }
        else if (tag === "barline") {
          const rep = kid(el, "repeat"), end = kid(el, "ending");
          if (rep?.getAttribute("direction") === "forward") out.forward = true;
          else if (rep) out.backward = parseInt(rep.getAttribute("times"), 10) || 2;
          if (end?.getAttribute("type") === "start") ending = (end.getAttribute("number") || "").match(/\d+/g)?.map(Number) || null;
          else if (end) closes = true;
        } else if (tag === "note") {
          if (kid(el, "grace")) continue;
          const isChord = !!kid(el, "chord");
          const dur = num(el, "duration") / divisions;
          const start = isChord ? lastStart : cur;
          if (!isChord) { lastStart = cur; cur += dur; maxCur = Math.max(maxCur, cur); }
          const pitch = kid(el, "pitch");
          if (!pitch || kid(el, "rest")) continue;
          const nots = kid(el, "notations");
          const ties = kids(el, "tie").map((t) => t.getAttribute("type"));
          out.notes.push({
            id: el.id,
            staff: partIdx * 10 + (num(el, "staff", 1) | 0), voice: kid(el, "voice")?.textContent.trim() || "1",
            t: start, d: dur, midi: 12 * (num(pitch, "octave") + 1) + STEP[kid(pitch, "step").textContent.trim()] + num(pitch, "alter"),
            fermata: !!(nots && kid(nots, "fermata")), tieStart: ties.includes("start"), tieStop: ties.includes("stop"),
          });
        }
      }
      out.len = Math.max(out.len, maxCur);
      out.ending ??= ending;
      if (closes) ending = null;
    });
  }
  return { title, measures };
}

// Pořadí, v jakém takty zazní: repetice i prima/sekunda volta.
function playOrder(ms) {
  const order = [];
  let start = 0, pass = 1;
  for (let i = 0; i < ms.length;) {
    const m = ms[i];
    // po opuštění volt začíná nový úsek
    if (pass > 1 && !m.ending && ms[i - 1]?.ending && i > start) { start = i; pass = 1; }
    if (m.forward && i !== start) { start = i; pass = 1; }
    // při opakování vynechat volty pro jiný průchod
    if (pass > 1 && m.ending && !m.ending.includes(pass)) { i++; continue; }
    order.push(i);
    if (m.backward) {
      let passes = m.backward;
      if (m.ending) for (let k = i; k < ms.length && ms[k].ending && !(k > i && ms[k].forward); k++) passes = Math.max(passes, ...ms[k].ending);
      passes = Math.min(passes, 8);
      if (pass < passes) { pass++; i = start; continue; }
      start = i + 1; pass = 1;
    }
    i++;
  }
  return order;
}

// Ke každému hlasu na každé straně najde společný hlas celé skladby. Strany se mohou lišit
// počtem hlasů: osnovy se párují shora, osamocený hlas ve spodní osnově je bas, jinde vrchní hlas.
function pairVoices(pages) {
  const layouts = pages.map((p) => {
    const staves = new Map(); // osnova -> hlas -> výšky
    for (const m of p.measures) for (const n of m.notes) {
      if (!staves.has(n.staff)) staves.set(n.staff, new Map());
      const vs = staves.get(n.staff);
      if (!vs.has(n.voice)) vs.set(n.voice, []);
      vs.get(n.voice).push(n);
    }
    return [...staves].sort((a, b) => a[0] - b[0]).map(([staff, vs]) => ({
      staff, voices: [...vs].sort((a, b) => mean({ notes: b[1] }) - mean({ notes: a[1] })).map(([v]) => v),
    }));
  });
  const nStaves = Math.max(0, ...layouts.map((l) => l.length));
  const nVoices = Array.from({ length: nStaves }, (_, s) => Math.max(...layouts.map((l) => l[s]?.voices.length || 0)));
  const model = layouts.find((l) => l.length === nStaves);
  return layouts.map((l) => {
    const map = new Map();
    l.forEach(({ staff, voices }, s) => voices.forEach((voice, v) => {
      const bottom = s > 0 && s === nStaves - 1 && v === voices.length - 1;
      const rank = bottom ? nVoices[s] - 1 : v;
      map.set(`${staff}/${voice}`, { key: `${s}/${rank}`, staff: model[s].staff, voice: String(rank + 1) });
    }));
    return map;
  });
}

const mean = (v) => v.notes.reduce((a, n) => a + n.midi, 0) / v.notes.length;

// Popis rozpoznané sazby pro uživatele.
export function describe(score) {
  const staves = new Set(score.voices.map((v) => v.staff)).size;
  const notes = score.voices.reduce((a, v) => a + v.notes.length, 0);
  return { staves, voices: score.voices.length, notes, beats: score.length };
}

// Který hlas hraje pedál: u 3+ osnov celá spodní osnova, u 2 osnov nejnižší hlas spodní osnovy
// (jen když spodní osnova má aspoň dva hlasy – jinak by v manuálu chyběl tenor).
function pedalVoices(score) {
  const staves = [...new Set(score.voices.map((v) => v.staff))].sort((a, b) => a - b);
  const low = staves[staves.length - 1];
  const onLow = score.voices.filter((v) => v.staff === low);
  if (staves.length >= 3) return new Set(onLow);
  if (staves.length === 2 && onLow.length >= 2) {
    return new Set([onLow.reduce((a, b) => (mean(a) <= mean(b) ? a : b))]);
  }
  return new Set();
}

// ---------- provedení
// settings: { instrument: 'organ'|'piano', tempo, verses, pedal16, transpose, melody, fermata, gap }
export function perform(score, s) {
  const fermataFactor = s.fermata ?? 1.75;
  // koruny napříč všemi hlasy: konec -> (začátek, prodloužení)
  const spans = new Map();
  for (const v of score.voices) for (const n of v.notes) if (n.fermata) {
    const end = Math.round((n.t + n.d) * 1000) / 1000;
    const extra = n.d * (fermataFactor - 1);
    const old = spans.get(end);
    if (!old || old.extra < extra) spans.set(end, { start: n.t, end: n.t + n.d, extra });
  }
  const sp = [...spans.values()];
  const retime = (t, d) => {
    let shift = 0, ext = 0;
    for (const f of sp) {
      if (f.end <= t + EPS) shift += f.extra;
      else if (f.start - EPS <= t && Math.abs(t + d - f.end) < EPS) ext += f.extra;
    }
    return [t + shift, d + ext];
  };
  let len = 0;
  for (const v of score.voices) for (const n of v.notes) { const [t, d] = retime(n.t, n.d); len = Math.max(len, t + d); }

  const organ = s.instrument === "organ";
  const pedal = organ ? pedalVoices(score) : new Set();
  const top = score.voices[0]; // nejvyšší hlas horní osnovy = melodie
  const gap = s.gap ?? 2;
  const events = []; // { t, d, midi, vel, ch }
  for (let k = 0; k < Math.max(1, s.verses | 0); k++) {
    const base = k * (len + gap);
    for (const v of score.voices) {
      const isPedal = pedal.has(v), isMel = s.melody && v === top && score.voices.length > 1;
      for (const n of v.notes) {
        const [t, d] = retime(n.t, n.d);
        const midi = n.midi + (s.transpose | 0);
        // u varhan krátce oddělit opakované tóny, ať se neslijí
        const dd = Math.max(0.05, d - (organ ? Math.min(0.12, d * 0.08) : 0));
        events.push({ t: base + t, d: dd, midi, vel: isMel ? 112 : isPedal ? 92 : 84, ch: isPedal ? 1 : isMel ? 2 : 0 });
        if (isPedal && s.pedal16 && midi - 12 >= 21) events.push({ t: base + t, d: dd, midi: midi - 12, vel: 76, ch: 1 });
      }
    }
  }
  const program = organ ? GM.organ : GM.piano;
  return {
    events, tempo: s.tempo, at: (t) => retime(t, 0)[0], // kdy v provedení (první sloka) zazní doba t
    beats: Math.max(1, s.verses | 0) * (len + gap) - gap,
    programs: { 0: program, 1: program, 2: program },
    volumes: { 0: s.melody ? 92 : 110, 1: 112, 2: 127 },
  };
}

// ---------- MIDI (Standard MIDI File, formát 0)
export function toMidi(perf) {
  const TPQ = 480;
  const ev = [];
  for (const [ch, prog] of Object.entries(perf.programs)) ev.push({ tick: 0, ord: 0, bytes: [0xc0 | ch, prog] });
  for (const [ch, vol] of Object.entries(perf.volumes || {})) ev.push({ tick: 0, ord: 0, bytes: [0xb0 | ch, 7, vol] });
  for (const e of perf.events) {
    const a = Math.round(e.t * TPQ), b = Math.max(a + 1, Math.round((e.t + e.d) * TPQ));
    const note = Math.max(0, Math.min(127, e.midi));
    ev.push({ tick: a, ord: 2, bytes: [0x90 | e.ch, note, e.vel] });
    ev.push({ tick: b, ord: 1, bytes: [0x80 | e.ch, note, 0] }); // vypnutí před zapnutím ve stejný okamžik
  }
  ev.sort((x, y) => x.tick - y.tick || x.ord - y.ord);
  const usPerBeat = Math.round(60000000 / perf.tempo);
  const data = [0x00, 0xff, 0x51, 0x03, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255];
  const vlq = (n) => { const o = [n & 0x7f]; while ((n >>= 7)) o.unshift((n & 0x7f) | 0x80); return o; };
  let last = 0;
  for (const e of ev) { data.push(...vlq(e.tick - last), ...e.bytes); last = e.tick; }
  data.push(...vlq(TPQ * 2), 0xff, 0x2f, 0x00);
  const len = data.length;
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (TPQ >> 8) & 255, TPQ & 255,
    0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...data,
  ]);
}

// ---------- zvuk (FluidSynth ve WebAssembly)
// Vyrenderuje MIDI do stereo PCM zvukovou bankou sf2 (ArrayBuffer). onProgress(0..1)
export async function renderAudio(sf2, midi, perf, organ, onProgress, rate = 44100) {
  await JSSynth.waitForReady();
  const synth = new JSSynth.Synthesizer();
  synth.init(rate);
  try {
    const id = await synth.loadSFont(sf2.slice(0));
    for (const [ch, prog] of Object.entries(perf.programs)) synth.midiProgramSelect(+ch, id, 0, prog);
    synth.setGain(organ ? 0.35 : 0.6);
    if (synth.setReverb) synth.setReverb(organ ? 0.85 : 0.5, organ ? 0.25 : 0.4, 0.9, organ ? 0.75 : 0.35);
    await synth.addSMFDataToPlayer(midi.buffer.slice(midi.byteOffset, midi.byteOffset + midi.byteLength));
    await synth.playPlayer();
    const seconds = (perf.beats * 60) / perf.tempo + 3;
    const total = Math.ceil(seconds * rate);
    const L = new Float32Array(total), R = new Float32Array(total);
    const block = 4096; const bl = new Float32Array(block), br = new Float32Array(block);
    for (let o = 0; o < total; o += block) {
      synth.render([bl, br]);
      const n = Math.min(block, total - o);
      L.set(bl.subarray(0, n), o); R.set(br.subarray(0, n), o);
      if ((o / block) % 64 === 0) { onProgress?.(o / total); await new Promise((r) => setTimeout(r, 0)); }
    }
    // jemné doznění na konci, ať zvuk neutne
    const fade = Math.min(total, rate);
    for (let i = 0; i < fade; i++) { const g = i / fade; L[total - 1 - i] *= g; R[total - 1 - i] *= g; }
    normalize(L, R);
    onProgress?.(1);
    return { L, R, rate };
  } finally {
    try { synth.close(); } catch { /* nic */ }
  }
}

function normalize(L, R, target = 0.89) {
  let peak = 1e-9;
  for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const g = target / peak;
  for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
}

// ---------- MP3 (lamejs)
export async function toMp3(audio, onProgress, kbps = 160) {
  const enc = new lamejs.Mp3Encoder(2, audio.rate, kbps);
  const toI16 = (f, o, n) => { const a = new Int16Array(n); for (let i = 0; i < n; i++) { const v = f[o + i]; a[i] = v < -1 ? -32768 : v > 1 ? 32767 : v * 32767; } return a; };
  const chunks = []; const step = 1152 * 40;
  for (let o = 0; o < audio.L.length; o += step) {
    const n = Math.min(step, audio.L.length - o);
    const buf = enc.encodeBuffer(toI16(audio.L, o, n), toI16(audio.R, o, n));
    if (buf.length) chunks.push(new Uint8Array(buf));
    if ((o / step) % 20 === 0) { onProgress?.(o / audio.L.length); await new Promise((r) => setTimeout(r, 0)); }
  }
  const end = enc.flush(); if (end.length) chunks.push(new Uint8Array(end));
  onProgress?.(1);
  return new Blob(chunks, { type: "audio/mpeg" });
}

// Má sazba hlas, který může hrát pedál?
export function hasPedal(score) { return pedalVoices(score).size > 0; }

// ---------- ZIP (bez komprese) pro MIDI + MusicXML
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function makeZip(files) { // files: [{ name, data: Uint8Array|string }]
  const enc = new TextEncoder(); const parts = []; const central = []; let off = 0;
  const u16 = (v) => [v & 255, (v >> 8) & 255], u32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const name = enc.encode(f.name), crc = crc32(data);
    const head = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
    parts.push(new Uint8Array([0x50, 0x4b, 3, 4, ...head]), name, data);
    central.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...head, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
    off += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const end = new Uint8Array([0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(off), ...u16(0)]);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

// ---------- WAV (16 bit, stereo) pro přehrávání v prvku <audio> – na iOS spolehlivější než WebAudio
export function toWav(audio) {
  const n = audio.L.length, bytes = 44 + n * 4;
  const buf = new ArrayBuffer(bytes), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, bytes - 8, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, audio.rate, true); v.setUint32(28, audio.rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, n * 4, true);
  const pcm = new Int16Array(buf, 44, n * 2);
  for (let i = 0, j = 0; i < n; i++) {
    let l = audio.L[i], r = audio.R[i];
    l = l < -1 ? -1 : l > 1 ? 1 : l; r = r < -1 ? -1 : r > 1 ? 1 : r;
    pcm[j++] = l * 32767; pcm[j++] = r * 32767;
  }
  return new Blob([buf], { type: "audio/wav" });
}
