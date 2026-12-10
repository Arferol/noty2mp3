"""Spouští homr (https://github.com/liebharc/homr, AGPL-3.0) bez onnxruntime.

Neuronové sítě (segmentace, enkodér a dekodér) počítá vyměnitelný asynchronní
"backend" – v prohlížeči je to onnxruntime-web v JavaScriptu. Zbytek homr běží
beze změny. Rozpoznání probíhá ve dvou průchodech:
  1) homr připraví obrázky osnov (volání transformeru se jen zaznamenají),
  2) backend je rozpozná a homr z výsledků sestaví MusicXML.

Backend musí mít asynchronní metody:
  segnet(batch: float32 [B,3,320,320]) -> uint8 [B,320,320]  (argmax tříd)
  tromr(x: float32 [1,1,H,W]) -> dict se seznamy indexů tokenů pro
        rhythm, pitch, lift, position, articulation, slur a seznamem attention
"""
import sys
import types
import xml.etree.ElementTree as ET


def _install_stubs():
    """V prohlížeči nejsou onnxruntime, rapidocr, pypdfium2 ani requests –
    homr je jen importuje, my je nepoužijeme."""
    for name in ["onnxruntime", "rapidocr", "pypdfium2", "requests"]:
        if name in sys.modules:
            continue
        try:
            __import__(name)
        except ImportError:
            mod = types.ModuleType(name)
            mod.RapidOCR = object
            mod.InferenceSession = object
            mod.get_available_providers = lambda: ["CPUExecutionProvider"]
            mod.set_default_logger_severity = lambda *_: None
            sys.modules[name] = mod


_install_stubs()

import cv2  # noqa: E402
import numpy as np  # noqa: E402

from homr import color_adjust  # noqa: E402
from homr import main as hm  # noqa: E402
from homr import staff_parsing  # noqa: E402
from homr.autocrop import autocrop_with_offset  # noqa: E402
from homr.music_xml_generator import XmlGeneratorArguments, generate_xml  # noqa: E402
from homr.resize import resize_image  # noqa: E402
from homr.segmentation import inference_segnet  # noqa: E402
from homr.system_repair import repair_systems  # noqa: E402
from homr.transformer.configs import Config  # noqa: E402
from homr.transformer.vocabulary import EncodedSymbol, is_upper_or_has_no_position  # noqa: E402

WIN = 320
BATCH = 4


async def _segnet_async(preprocessed, backend, progress):
    """Stejný výpočet jako homr.segmentation.inference_segnet.inference."""
    step = WIN  # main.get_predictions volá extract(step_size=320)
    image_org = cv2.cvtColor(preprocessed, cv2.COLOR_GRAY2BGR)
    image = np.transpose(image_org, (2, 0, 1)).astype(np.float32)
    _, h, w = image.shape
    coords = []
    for y_loop in range(0, max(h, WIN), step):
        y = min(y_loop, h - WIN)
        for x_loop in range(0, max(w, WIN), step):
            x = min(x_loop, w - WIN)
            coords.append((y, x))
    data = []
    for i in range(0, len(coords), BATCH):
        batch = np.stack([inference_segnet.extract_patch(image, y, x, WIN) for y, x in coords[i:i + BATCH]])
        out = await backend.segnet(batch)
        data.extend(list(out))
        await progress("segment", min(i + BATCH, len(coords)), len(coords))
    merged = inference_segnet.merge_patches(data, (int(image_org.shape[0]), int(image_org.shape[1])), WIN, step)
    return tuple((merged == k).astype(np.uint8) for k in (4, 5, 1, 2, 3))  # staff, symbols, stems, notehead, clefs


def _symbols_from_tokens(tok, config):
    inv = {
        "rhythm": {v: k for k, v in config.rhythm_vocab.items()},
        "pitch": {v: k for k, v in config.pitch_vocab.items()},
        "lift": {v: k for k, v in config.lift_vocab.items()},
        "articulation": {v: k for k, v in config.articulation_vocab.items()},
        "slur": {v: k for k, v in config.slur_vocab.items()},
        "position": {v: k for k, v in config.position_vocab.items()},
    }
    symbols = []
    for i in range(len(tok["rhythm"])):
        def word(head):
            t = inv[head][int(tok[head][i])]
            return t
        symbols.append(EncodedSymbol(
            rhythm=word("rhythm"), pitch=word("pitch"), lift=word("lift"),
            articulation=word("articulation"), slur=word("slur"), position=word("position"),
            coordinates=np.asarray(tok["attention"][i]),
        ))
    return symbols


def _to_tromr_input(image):
    """Stejné jako homr.transformer.staff2score.ConvertToArray."""
    arr = np.array(image) / 255
    arr = arr[np.newaxis, np.newaxis, :, :]
    return ((arr - 0.7931) / 0.1738).astype(np.float32)


async def _noop_progress(*_):
    return None


async def recognize(image_path, backend, progress=None):
    """Rozpozná noty na obrázku a vrátí MusicXML jako text."""
    progress = progress or _noop_progress
    config = hm.ProcessingConfig(False, False, False, False, -1, False, False, False, False)

    # --- segmentace (stejná příprava obrázku jako homr.main.load_and_preprocess_predictions)
    image = cv2.imread(image_path)
    if image is None:
        raise ValueError("Obrázek se nepodařilo načíst")
    image, _ = autocrop_with_offset(image)
    image = resize_image(image)
    preprocessed = color_adjust.apply_clahe(image)
    seg = await _segnet_async(preprocessed, backend, progress)
    original_inference = inference_segnet.inference
    inference_segnet.inference = lambda *a, **k: seg
    try:
        multi_staffs, image, debug, _title, _, to_input = hm.detect_staffs_in_image(image_path, config)
    finally:
        inference_segnet.inference = original_inference
    multi_staffs = repair_systems(debug, multi_staffs)
    if not multi_staffs:
        raise ValueError("Na obrázku jsem nenašel žádné notové osnovy")

    # --- 1. průchod: zaznamenat vstupy transformeru
    transformer_config = Config()
    requests = []

    def record(staff, staff_image, config):
        requests.append((staff_image, staff.is_grandstaff))
        return []

    original_tromr = staff_parsing.parse_staff_tromr
    staff_parsing.parse_staff_tromr = record
    try:
        staff_parsing.parse_staffs(debug, multi_staffs, image, config=transformer_config,
                                   page_to_input_image=to_input)
    finally:
        staff_parsing.parse_staff_tromr = original_tromr

    # --- rozpoznání osnov backendem
    answers = []
    for i, (staff_image, is_grandstaff) in enumerate(requests):
        await progress("staff", i, len(requests))
        tok = await backend.tromr(_to_tromr_input(staff_image))
        symbols = _symbols_from_tokens(tok, transformer_config)
        if not is_grandstaff:
            symbols = [s for s in symbols if is_upper_or_has_no_position(s.position)]
        answers.append(symbols)
    await progress("staff", len(requests), len(requests))

    # --- 2. průchod: homr sestaví výsledek z hotových odpovědí
    queue = list(answers)

    def replay(staff, staff_image, config):
        return queue.pop(0)

    staff_parsing.parse_staff_tromr = replay
    try:
        result_staffs = staff_parsing.parse_staffs(debug, multi_staffs, image, config=transformer_config,
                                                   page_to_input_image=to_input)
    finally:
        staff_parsing.parse_staff_tromr = original_tromr

    xml = generate_xml(XmlGeneratorArguments(), result_staffs, "")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(xml, encoding="unicode")
