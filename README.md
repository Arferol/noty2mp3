# Noty do MP3

Webová aplikace, která přečte notový zápis z PDF nebo fotky (kancionál, chorálník)
a zahraje ho jako **varhanní nebo klavírní doprovod**. Výsledek se dá stáhnout jako
MP3, MIDI nebo MusicXML. Všechno běží přímo v prohlížeči – nic se neinstaluje a
soubory se nikam neodesílají.

- rozpoznání not z PDF (i vícestránkového), fotky z mobilu nebo skenu
- zobrazení rozpoznaných not ke kontrole; opravy přes MuseScore (MusicXML tam a zpět)
- varhany s pedálem (nejnižší hlas, volitelně s 16′) nebo klavír
- tempo, počet slok, transpozice, zvýraznění melodie, koruny (fermaty)

## Spuštění

**Na webu:** po zapnutí GitHub Pages běží aplikace na
`https://arferol.github.io/noty2mp3/` (viz níže).

**Na vlastním počítači:** stáhněte `Noty do MP3.zip` z [Releases](../../releases),
rozbalte a spusťte `Noty do MP3.exe` (Windows) nebo `noty2mp3-linux` (Linux).
Otevře se prohlížeč s aplikací. Přes spouštěč rozpoznávání běží na více jádrech
procesoru, takže je rychlejší než na webu. Podrobnosti v [NÁVOD.txt](NÁVOD.txt).

## Jak to funguje

```
PDF / fotka ──pdf.js / canvas──► PNG ──homr (Pyodide + ONNX Runtime Web)──► MusicXML
MusicXML ──► hlasy, pedál, koruny, sloky ──► MIDI ──FluidSynth (WASM)──► zvuk ──lamejs──► MP3
MusicXML ──Verovio──► noty na obrazovce
```

- Rozpoznávání not dělá [homr](https://github.com/liebharc/homr). Jeho Python kód
  běží v [Pyodide](https://pyodide.org); neuronové sítě počítá onnxruntime-web
  v JavaScriptu. Most mezi nimi je [`python/homr_web.py`](python/homr_web.py):
  homr se spustí dvakrát – nejdřív připraví obrázky osnov, pak z výsledků sítí
  sestaví MusicXML. Výsledek je nota po notě stejný jako u původního homr.
- Modely segmentace a enkodéru jsou dynamicky kvantované (int8): 76 MB místo
  157 MB, na testovacích chorálech beze změny přesnosti.
- Zvuková banka `app/sf/varhany_klavir.sf2` je výřez z FluidR3 GM (klavír,
  varhany, sbor), vytvořený nástrojem [`tools/sf2_subset.py`](tools/sf2_subset.py).

## Struktura

| složka | obsah |
| --- | --- |
| `app/` | celá webová aplikace (statický web, zveřejňuje se na GitHub Pages) |
| `launcher/` | spouštěč v Go – místní server + otevření prohlížeče |
| `python/` | `noty2mp3.py` – verze pro příkazovou řádku; `homr_web.py` – homr bez onnxruntime |
| `tools/` | výřez zvukové banky, sestavení spouštěčů a balíčku |
| `test/` | automatické testy v prohlížeči (Playwright) |

## Testy

```
npm ci
npx playwright install chromium
npm test
```

Testují načítání PDF (včetně not vložených jako obrázek), repetice, spojování stran
a jeden celý průchod od PDF k MP3. Na GitHubu běží u každého pull requestu.

## Zapnutí GitHub Pages

1. Repozitář musí být **veřejný** (GitHub Pages pro soukromé repozitáře vyžaduje placený účet):
   Settings → General → Danger Zone → Change visibility → Public.
2. Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Workflow `Zveřejnit aplikaci na GitHub Pages` se spustí při každé změně ve složce `app/`
   (případně ručně v záložce Actions).

## Vydání balíčku pro Windows a Linux

V záložce Actions spusťte workflow `Vydat balíček pro Windows a Linux` (Run workflow,
zadejte verzi, např. `v1.0`). Sestaví spouštěče a nahraje `Noty do MP3.zip` do Releases.

## Licence

Kód je pod licencí **AGPL-3.0** (stejně jako homr, ze kterého vychází). Modely homr
byly trénovány i na datech jen pro nekomerční použití, aplikace je proto určena pro
nekomerční účely. Použité knihovny: Pyodide (MPL-2.0), NumPy, OpenCV, Pillow,
ONNX Runtime Web (MIT), Verovio (LGPL-3.0), pdf.js (Apache-2.0) s dekodéry OpenJPEG, PDFium JBIG2 a qcms
(licence v `app/lib/wasm/`), FluidSynth /
js-synthesizer (LGPL-2.1, BSD-3), FluidR3 GM (MIT), lamejs (LGPL-3.0).
