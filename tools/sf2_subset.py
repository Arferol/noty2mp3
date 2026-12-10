"""Vyřízne ze SoundFontu (SF2) jen vybrané presety (bank:program) a uloží menší SF2.

Použití: python3 sf2_subset.py vstup.sf2 vystup.sf2 0:0 0:19 0:52
"""
import struct
import sys

GEN_INSTRUMENT, GEN_SAMPLE_ID = 41, 53


def chunks(data, off, end):
    while off < end:
        cid, size = data[off:off + 4], struct.unpack_from("<I", data, off + 4)[0]
        yield cid, off + 8, size
        off += 8 + size + (size & 1)


def read(path):
    d = open(path, "rb").read()
    assert d[:4] == b"RIFF" and d[8:12] == b"sfbk"
    lists = {}
    for cid, off, size in chunks(d, 12, len(d)):
        if cid == b"LIST":
            lists[d[off:off + 4]] = (off + 4, off + size)
    info = d[lists[b"INFO"][0] - 4 - 8: lists[b"INFO"][1]]  # celý LIST INFO beze změny
    sdta = {cid: d[o:o + s] for cid, o, s in chunks(d, *lists[b"sdta"])}
    pdta = {cid: d[o:o + s] for cid, o, s in chunks(d, *lists[b"pdta"])}
    return info, sdta, pdta


def recs(blob, size):
    return [blob[i:i + size] for i in range(0, len(blob), size)]


def subset(src, dst, wanted):
    info, sdta, pdta = read(src)
    phdr, pbag, pmod, pgen = recs(pdta[b"phdr"], 38), recs(pdta[b"pbag"], 4), recs(pdta[b"pmod"], 10), recs(pdta[b"pgen"], 4)
    inst, ibag, imod, igen = recs(pdta[b"inst"], 22), recs(pdta[b"ibag"], 4), recs(pdta[b"imod"], 10), recs(pdta[b"igen"], 4)
    shdr = recs(pdta[b"shdr"], 46)
    smpl = sdta[b"smpl"]

    def bag(b):
        return struct.unpack("<HH", b)

    # --- vybrané presety
    sel_p = [i for i in range(len(phdr) - 1)
             if (struct.unpack_from("<H", phdr[i], 22)[0], struct.unpack_from("<H", phdr[i], 20)[0]) in wanted]
    used_inst, used_smp = [], []

    def add(lst, x):
        if x not in lst:
            lst.append(x)
        return lst.index(x)

    for p in sel_p:
        b0, b1 = struct.unpack_from("<H", phdr[p], 24)[0], struct.unpack_from("<H", phdr[p + 1], 24)[0]
        for b in range(b0, b1):
            g0, g1 = bag(pbag[b])[0], bag(pbag[b + 1])[0]
            for g in range(g0, g1):
                op, amt = struct.unpack("<HH", pgen[g])
                if op == GEN_INSTRUMENT:
                    add(used_inst, amt)
    for i in used_inst:
        b0, b1 = struct.unpack_from("<H", inst[i], 20)[0], struct.unpack_from("<H", inst[i + 1], 20)[0]
        for b in range(b0, b1):
            g0, g1 = bag(ibag[b])[0], bag(ibag[b + 1])[0]
            for g in range(g0, g1):
                op, amt = struct.unpack("<HH", igen[g])
                if op == GEN_SAMPLE_ID:
                    add(used_smp, amt)
    # stereo páry: přidat i propojené vzorky
    k = 0
    while k < len(used_smp):
        s = used_smp[k]
        link, typ = struct.unpack_from("<HH", shdr[s], 42)
        if typ in (2, 4, 8) and link < len(shdr) - 1:
            add(used_smp, link)
        k += 1

    # --- nová data vzorků
    new_smpl, new_shdr = bytearray(), []
    for s in used_smp:
        name = shdr[s][:20]
        start, end, ls, le, rate = struct.unpack_from("<IIIII", shdr[s], 20)
        pitch, corr = shdr[s][40], shdr[s][41]
        link, typ = struct.unpack_from("<HH", shdr[s], 42)
        base = len(new_smpl) // 2
        new_smpl += smpl[start * 2:end * 2] + b"\0" * 92  # 46 nulových vzorků za každým
        nl = used_smp.index(link) if link in used_smp else 0
        new_shdr.append(name + struct.pack("<IIIII", base, base + end - start, base + ls - start, base + le - start, rate)
                        + bytes([pitch, corr]) + struct.pack("<HH", nl, typ))
    new_shdr.append(b"EOS".ljust(20, b"\0") + b"\0" * 26)

    # --- nové nástroje
    n_inst, n_ibag, n_imod, n_igen = [], [], [], []
    for i in used_inst:
        n_inst.append(inst[i][:20] + struct.pack("<H", len(n_ibag)))
        b0, b1 = struct.unpack_from("<H", inst[i], 20)[0], struct.unpack_from("<H", inst[i + 1], 20)[0]
        for b in range(b0, b1):
            g0, g1 = bag(ibag[b])[0], bag(ibag[b + 1])[0]
            m0, m1 = bag(ibag[b])[1], bag(ibag[b + 1])[1]
            n_ibag.append(struct.pack("<HH", len(n_igen), len(n_imod)))
            n_imod += imod[m0:m1]
            for g in range(g0, g1):
                op, amt = struct.unpack("<HH", igen[g])
                if op == GEN_SAMPLE_ID:
                    amt = used_smp.index(amt)
                n_igen.append(struct.pack("<HH", op, amt))
    n_inst.append(b"EOI".ljust(20, b"\0") + struct.pack("<H", len(n_ibag)))
    n_ibag.append(struct.pack("<HH", len(n_igen), len(n_imod)))
    n_imod.append(b"\0" * 10)
    n_igen.append(b"\0" * 4)

    # --- nové presety
    n_phdr, n_pbag, n_pmod, n_pgen = [], [], [], []
    for p in sel_p:
        n_phdr.append(phdr[p][:24] + struct.pack("<H", len(n_pbag)) + phdr[p][26:])
        b0, b1 = struct.unpack_from("<H", phdr[p], 24)[0], struct.unpack_from("<H", phdr[p + 1], 24)[0]
        for b in range(b0, b1):
            g0, g1 = bag(pbag[b])[0], bag(pbag[b + 1])[0]
            m0, m1 = bag(pbag[b])[1], bag(pbag[b + 1])[1]
            n_pbag.append(struct.pack("<HH", len(n_pgen), len(n_pmod)))
            n_pmod += pmod[m0:m1]
            for g in range(g0, g1):
                op, amt = struct.unpack("<HH", pgen[g])
                if op == GEN_INSTRUMENT:
                    amt = used_inst.index(amt)
                n_pgen.append(struct.pack("<HH", op, amt))
    n_phdr.append(b"EOP".ljust(20, b"\0") + b"\0" * 4 + struct.pack("<H", len(n_pbag)) + b"\0" * 12)
    n_pbag.append(struct.pack("<HH", len(n_pgen), len(n_pmod)))
    n_pmod.append(b"\0" * 10)
    n_pgen.append(b"\0" * 4)

    def ck(cid, body):
        return cid + struct.pack("<I", len(body)) + body + (b"\0" if len(body) & 1 else b"")

    def lst(kind, body):
        return ck(b"LIST", kind + body)

    pd = b"".join(ck(c, b"".join(v)) for c, v in [
        (b"phdr", n_phdr), (b"pbag", n_pbag), (b"pmod", n_pmod), (b"pgen", n_pgen),
        (b"inst", n_inst), (b"ibag", n_ibag), (b"imod", n_imod), (b"igen", n_igen), (b"shdr", new_shdr)])
    body = b"sfbk" + info + lst(b"sdta", ck(b"smpl", bytes(new_smpl))) + lst(b"pdta", pd)
    open(dst, "wb").write(b"RIFF" + struct.pack("<I", len(body)) + body)
    names = [phdr[p][:20].rstrip(b"\0").decode("latin1") for p in sel_p]
    print("presety:", names, "| nástrojů:", len(used_inst), "| vzorků:", len(used_smp),
          f"| {len(new_smpl) / 1e6:.1f} MB vzorků")


if __name__ == "__main__":
    wanted = {tuple(int(x) for x in a.split(":")) for a in sys.argv[3:]}
    subset(sys.argv[1], sys.argv[2], wanted)
