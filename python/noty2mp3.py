#!/usr/bin/env python3
"""noty2mp3 – převede notový zápis v PDF (nebo fotce) na MusicXML, MIDI a MP3.

Postup:  PDF -> obrázek -> rozpoznání not (homr) -> MusicXML -> MIDI -> WAV (FluidSynth) -> MP3 (ffmpeg)

Zvládne jednohlasou melodii i vícehlasou sazbu (např. chorálník: dvě osnovy,
v každé dva hlasy). U varhan se nejnižší hlas hraje jako pedál.

Příklady:
    python3 noty2mp3.py pisen.pdf                         # klavír
    python3 noty2mp3.py choral.pdf --varhany --tempo 66   # varhanní doprovod s pedálem
    python3 noty2mp3.py choral.pdf --varhany --sloky 3    # doprovod na 3 sloky

Závislosti (Fedora):
    sudo dnf install poppler-utils fluidsynth fluid-soundfont-gm ffmpeg
    pip install homr onnxruntime music21
"""
import argparse
import copy
import shutil
import subprocess
import sys
from pathlib import Path

from music21 import converter, instrument, note, stream, tempo

SOUNDFONTS = [
    "/usr/share/soundfonts/FluidR3_GM.sf2",       # Fedora
    "/usr/share/sounds/sf2/FluidR3_GM.sf2",       # Debian/Ubuntu
    "/usr/share/soundfonts/default.sf2",
]
GM_PIANO, GM_CHURCH_ORGAN = 0, 19
EPS = 1e-6


def run(cmd):
    print("»", " ".join(str(c) for c in cmd))
    subprocess.run(cmd, check=True)


def pdf_to_images(pdf: Path, outdir: Path) -> list[Path]:
    """Každou stránku PDF převede na PNG (300 DPI)."""
    prefix = outdir / pdf.stem
    run(["pdftoppm", "-r", "300", "-png", pdf, prefix])
    return sorted(outdir.glob(f"{pdf.stem}*.png"))


def recognize(image: Path) -> Path:
    """Rozpozná noty na obrázku pomocí homr, vrátí cestu k MusicXML."""
    run(["homr", image])
    xml = image.with_suffix(".musicxml")
    if not xml.exists():
        sys.exit(f"Rozpoznání selhalo pro {image}")
    return xml


def merge_pages(scores):
    """Spojí rozpoznané stránky za sebe (osnovu po osnově)."""
    score = scores[0]
    for extra in scores[1:]:
        for target, src in zip(score.parts, extra.parts):
            for m in src.getElementsByClass("Measure"):
                target.append(m)
    return score


def collect_voices(score):
    """Vrátí seznam hlasů; každý hlas = (číslo osnovy, [(offset, nota/akord), ...])."""
    voices = []
    for si, part in enumerate(score.parts):
        by_voice = {}
        for m in part.stripTies().getElementsByClass("Measure"):
            containers = list(m.voices) or [m]
            for v in containers:
                vid = getattr(v, "id", "1") if v is not m else "1"
                base = float(m.offset) + (float(v.offset) if v is not m else 0.0)
                for n in v.notes:
                    by_voice.setdefault(str(vid), []).append((base + float(n.offset), n))
        for vid in sorted(by_voice):
            voices.append((si, sorted(by_voice[vid], key=lambda x: x[0])))
    return voices


def mean_pitch(events):
    ps = [p.midi for _, n in events for p in n.pitches]
    return sum(ps) / len(ps) if ps else 999


def fermata_spans(voices, factor):
    """Najde místa s korunou napříč všemi hlasy -> [(začátek, konec, prodloužení)]."""
    spans = {}
    for _, events in voices:
        for off, n in events:
            if any(type(e).__name__ == "Fermata" for e in n.expressions):
                end = off + float(n.quarterLength)
                extra = float(n.quarterLength) * (factor - 1)
                key = round(end, 3)
                if key not in spans or spans[key][2] < extra:
                    spans[key] = (off, end, extra)
    return sorted(spans.values(), key=lambda s: s[1])


def retime(off, ql, spans):
    """Posune notu o součet prodloužení všech korun před ní; noty končící
    spolu s korunou prodlouží."""
    shift = sum(x for _, end, x in spans if end <= off + EPS)
    end_extra = sum(x for start, end, x in spans if start - EPS <= off < end - EPS and abs(off + ql - end) < EPS)
    return off + shift, ql + end_extra


def to_playback(score, bpm, organ=False, pedal16=True, verses=1, verse_gap=2.0, fermata_factor=1.75):
    """Vytvoří verzi pro přehrání: tempo, nástroje, koruny, pedál, opakování slok."""
    voices = collect_voices(score)
    if not voices:
        sys.exit("V rozpoznaných notách nejsou žádné noty.")
    spans = fermata_spans(voices, fermata_factor)

    # který hlas je pedál: u 3+ osnov celá poslední osnova, jinak nejnižší hlas spodní osnovy
    n_staves = len(score.parts)
    if n_staves >= 3:
        pedal_ids = {i for i, (si, _) in enumerate(voices) if si == n_staves - 1}
    elif n_staves == 2 and sum(1 for si, _ in voices if si == 1) >= 2:
        lower = [(mean_pitch(ev), i) for i, (si, ev) in enumerate(voices) if si == 1]
        pedal_ids = {min(lower)[1]}
    else:
        pedal_ids = set()
    if not organ:
        pedal_ids = set()

    # délka jedné sloky (po prodloužení korun)
    length = 0.0
    for _, events in voices:
        for off, n in events:
            o, q = retime(off, float(n.quarterLength), spans)
            length = max(length, o + q)

    def make_part(name, program):
        p = stream.Part(id=name)
        inst = instrument.Instrument()
        inst.partName = name
        inst.midiProgram = program
        p.insert(0, inst)
        return p

    program = GM_CHURCH_ORGAN if organ else GM_PIANO
    manual = make_part("Manuál" if organ else "Klavír", program)
    pedal = make_part("Pedál", GM_CHURCH_ORGAN) if pedal_ids else None
    manual.insert(0, tempo.MetronomeMark(number=bpm))

    for verse in range(verses):
        base = verse * (length + verse_gap)
        for i, (_, events) in enumerate(voices):
            target = pedal if i in pedal_ids else manual
            for off, n in events:
                o, q = retime(off, float(n.quarterLength), spans)
                for p in n.pitches:
                    nn = note.Note(p, quarterLength=q)
                    nn.volume.velocity = 80
                    target.insert(base + o, nn)
                    if target is pedal and pedal16:          # 16' – oktáva pod basem
                        low = note.Note(p.transpose(-12), quarterLength=q)
                        low.volume.velocity = 70
                        target.insert(base + o, low)

    out = stream.Score()
    out.insert(0, manual)
    if pedal is not None:
        out.insert(0, pedal)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("vstup", type=Path, help="PDF, PNG nebo JPG s notami")
    ap.add_argument("--tempo", type=int, default=80, help="tempo v BPM (výchozí 80)")
    ap.add_argument("--varhany", action="store_true", help="varhanní zvuk, nejnižší hlas jako pedál")
    ap.add_argument("--bez-16", action="store_true", help="pedál bez 16' oktávy pod basem")
    ap.add_argument("--sloky", type=int, default=1, help="kolikrát píseň zahrát za sebou (počet slok)")
    ap.add_argument("--soundfont", type=Path, help="cesta k .sf2 zvukové bance")
    args = ap.parse_args()

    src = args.vstup.resolve()
    outdir = src.parent / f"{src.stem}_vystup"
    outdir.mkdir(exist_ok=True)

    # 1) PDF -> obrázky
    if src.suffix.lower() == ".pdf":
        images = pdf_to_images(src, outdir)
    else:
        img = outdir / src.name
        shutil.copy(src, img)
        images = [img]

    # 2) rozpoznání každé stránky a spojení do jedné skladby
    score = merge_pages([converter.parse(recognize(img)) for img in images])

    # 3) uložit rozpoznané noty (MusicXML – dá se otevřít a opravit v MuseScore)
    base = outdir / src.stem
    xml_out = score.write("musicxml", fp=base.with_suffix(".musicxml"))

    # 4) verze pro přehrání -> MIDI
    playback = to_playback(score, args.tempo, organ=args.varhany,
                           pedal16=not args.bez_16, verses=args.sloky)
    midi_out = playback.write("midi", fp=base.with_suffix(".mid"))
    print("MusicXML:", xml_out)
    print("MIDI:    ", midi_out)

    # 5) MIDI -> WAV -> MP3
    sf = args.soundfont or next((Path(p) for p in SOUNDFONTS if Path(p).exists()), None)
    if not sf:
        sys.exit("Nenašel jsem zvukovou banku (.sf2) – zadej ji přes --soundfont")
    wav = base.with_suffix(".wav")
    run(["fluidsynth", "-ni", "-g", "0.7", "-r", "44100", "-R", "1", "-F", wav, sf, midi_out])
    mp3 = base.with_suffix(".mp3")
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11,apad=pad_dur=2", "-ar", "44100",
         "-codec:a", "libmp3lame", "-q:a", "2", mp3])
    wav.unlink()
    print("MP3:     ", mp3)


if __name__ == "__main__":
    main()
