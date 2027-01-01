# Noty do MP3

Webová aplikace, která přečte notový zápis z PDF nebo fotky (kancionál, chorálník)
a zahraje ho jako **varhanní nebo klavírní doprovod**. Výsledek se dá stáhnout jako
MP3, MIDI nebo MusicXML. Všechno běží přímo v prohlížeči – nic se neinstaluje a
soubory se nikam neodesílají.

- rozpoznání not z PDF (i vícestránkového), fotky z mobilu nebo skenu
- opravy špatně přečtených not přímo v aplikaci: klepnutím na notu se změní výška, délka, posuvka,
  koruna nebo ligatura, nota se přidá či smaže; vedle je vidět stejné místo v originálu
- upozornění na takty, kde nesedí délky not; složitější úpravy jdou udělat v MuseScore (MusicXML tam a zpět)
- varhany s pedálem (nejnižší hlas, volitelně s 16′) nebo klavír
- tempo, počet slok, transpozice, zvýraznění melodie, koruny (fermaty)

## Spuštění

**Na webu:** po zapnutí GitHub Pages běží aplikace na
`https://arferol.github.io/noty2mp3/` (viz níže).

**Na vlastním počítači:** stáhněte `Noty do MP3.zip` z [Releases](../../releases),
rozbalte a spusťte `Noty do MP3.exe` (Windows) nebo `noty2mp3-linux` (Linux).
Otevře se prohlížeč s aplikací. Přes spouštěč rozpoznávání běží na více jádrech
procesoru v každém prohlížeči. Podrobnosti v [NÁVOD.txt](NÁVOD.txt).

## Jak to funguje

```
PDF / fotka ──pdf.js / canvas──► PNG ──homr (Pyodide + ONNX Runtime Web)──► MusicXML
MusicXML ──► hlasy, pedál, koruny, sloky ──► MIDI ──FluidSynth (WASM)──► zvuk ──lamejs──► MP3
MusicXML ──Verovio──► noty na obrazovce ──klepnutí, edit.js──► opravený MusicXML
```

- Rozpoznávání not dělá [homr](https://github.com/liebharc/homr). Jeho Python kód
  běží v [Pyodide](https://pyodide.org); neuronové sítě počítá onnxruntime-web
  v JavaScriptu. Most mezi nimi je [`python/homr_web.py`](python/homr_web.py):
  homr se spustí dvakrát – nejdřív připraví obrázky osnov, pak z výsledků sítí
  sestaví MusicXML. Výsledek je nota po notě stejný jako u původního homr.
- Modely segmentace a enkodéru jsou dynamicky kvantované (int8): 76 MB místo
  157 MB, na testovacích chorálech beze změny přesnosti.
- Zvukové banky `app/sf/varhany.sf2` a `app/sf/klavir.sf2` jsou výřezy z FluidR3 GM,
  každá se stáhne, až když je potřeba. Vytvořil je nástroj [`tools/sf2_subset.py`](tools/sf2_subset.py).

- Service worker [`app/sw.js`](app/sw.js) ukládá aplikaci v prohlížeči, takže po prvním
  použití jede i bez internetu a dá se přidat na plochu. V Chrome, Edge a Firefoxu také
  přidá hlavičky, se kterými rozpoznávání běží na více jádrech; při první návštěvě se
  kvůli tomu stránka jednou sama obnoví. Safari počítá na jednom jádře.
- Na web jde složka `dist/web`, kterou z `app/` připraví [`tools/web.mjs`](tools/web.mjs):
  zabalí modely a zapíše otisky souborů (`verze.json`), podle kterých se pozná nová verze.

## Struktura

| složka | obsah |
| --- | --- |
| `app/` | celá webová aplikace (statický web, zveřejňuje se na GitHub Pages) |
| `launcher/` | spouštěč v Go – místní server + otevření prohlížeče |
| `python/` | `noty2mp3.py` – verze pro příkazovou řádku; `homr_web.py` – homr bez onnxruntime |
| `tools/` | výřez zvukové banky, příprava webu, sestavení spouštěčů a balíčku |
| `test/` | automatické testy v prohlížeči (Playwright) |

## Testy

```
npm ci
npx playwright install chromium
npm test
```

Testují načítání PDF (včetně not vložených jako obrázek), repetice, spojování stran, opravy not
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
js-synthesizer (LGPL-2.1, BSD-3), FluidR3 GM (MIT), lamejs (LGPL-3.0), písma Spectral a Inter (OFL-1.1).
