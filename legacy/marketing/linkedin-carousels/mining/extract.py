"""Needs SP/docs.csv first (see README). Read-only extraction of client advice docs into anonymised text batches.
Reads SharePoint (never writes there). Output goes to scratchpad/corpus/."""
import csv, re, os, sys, datetime, json
from collections import defaultdict
import docx, pymupdf

# Work folder is OUTSIDE the repo: it holds client text. Delete it when done.
SP = os.environ.get("LRA_MINING_DIR", os.path.join(os.environ["TEMP"], "lra-mining"))
os.makedirs(SP, exist_ok=True)
OUT = os.path.join(SP, "corpus"); os.makedirs(OUT, exist_ok=True)
CUTOFF = datetime.datetime.now() - datetime.timedelta(days=365 * 4)
CLIENTS = "\\Clients\\"

KW = re.compile(r"super|premium|stepped|level|existing|replac|cancel|insurer|policy|cover|"
                r"income protection|waiting period|benefit period|trauma|TPD|any occ|own occ|"
                r"agreed|indemnity|loading|exclusion|underinsur|default|group|employer|retire|"
                r"debt|mortgage|cost|expensive|afford|duplicate|lapse|rollover|cash ?flow", re.I)

def clean(t, names):
    for n in names:
        if len(n) > 2:
            t = re.sub(r"\b" + re.escape(n) + r"\b", "[Client]", t, flags=re.I)
    t = re.sub(r"\b\d{3}[ -]?\d{3}[ -]?\d{3}\b", "[num]", t)        # TFN-like / phone-like
    t = re.sub(r"\b\d{8,}\b", "[num]", t)
    t = re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+", "[email]", t)
    t = re.sub(r"\b\d{1,2}/\d{1,2}/(19|20)\d{2}\b", "[date]", t)
    return re.sub(r"\n{3,}", "\n\n", t)

def text_of(p):
    try:
        if p.lower().endswith(".docx"):
            d = docx.Document(p)
            parts = [x.text for x in d.paragraphs]
            for tb in d.tables:
                for r in tb.rows:
                    cells = []
                    for c in r.cells:
                        if c.text not in cells: cells.append(c.text)
                    parts.append(" | ".join(cells))
            return "\n".join(parts)
        doc = pymupdf.open(p)
        return "\n".join(pg.get_text() for pg in doc)
    except Exception as e:
        return ""

def filt(t, limit):
    paras = [x.strip() for x in t.split("\n") if x.strip()]
    keep = [x for x in paras if KW.search(x)]
    s = "\n".join(keep)
    return s[:limit]

rows = list(csv.DictReader(open(os.path.join(SP, "docs.csv"), encoding="utf-8-sig")))
by = defaultdict(list)
for r in rows:
    fn = r["FullName"]
    if "New Client Folder" in fn or "Testclient" in fn: continue
    try: dt = datetime.datetime.strptime(r["LastWriteTime"], "%d/%m/%Y %I:%M:%S %p")
    except ValueError: continue
    if dt < CUTOFF: continue
    client = fn.split(CLIENTS, 1)[1].split("\\", 1)[0]
    name = os.path.basename(fn)
    kind = ("soanotes" if re.search("SOA Notes", name, re.I) else
            "notes" if re.search("Meeting|Client Details|Initial|File Note", name, re.I) else "soa")
    by[client].append((kind, dt, fn))

ids = {}
batch, bsize, bno = [], 0, 1
BMAX = 350_000
def flush():
    global batch, bsize, bno
    if batch:
        open(os.path.join(OUT, f"batch_{bno:02d}.txt"), "w", encoding="utf-8").write("\n".join(batch))
        bno += 1; batch, bsize = [], 0

for i, client in enumerate(sorted(by)):
    cid = f"C{i+1:04d}"; ids[cid] = client
    names = re.findall(r"[A-Za-z][A-Za-z'\-]+", client)
    names = [n for n in names if n.lower() not in ("and",)]
    picks = {}
    for kind, dt, fn in by[client]:
        if kind not in picks or dt > picks[kind][0] or (fn.endswith(".docx") and picks[kind][1].endswith(".pdf") and abs((dt-picks[kind][0]).days) < 30):
            picks[kind] = (dt, fn)
    chunks = []
    for kind, lim, full in (("soanotes", 9000, True), ("notes", 9000, True), ("soa", 9000, False)):
        if kind in picks:
            dt, fn = picks[kind]
            t = text_of(fn)
            t = (t.strip()[:lim] if full else filt(t, lim))
            if len(t) > 200:
                chunks.append(f"--- {kind.upper()} ({dt:%Y-%m}) ---\n{clean(t, names)}")
    if not chunks: continue
    block = f"\n\n######## CLIENT {cid} ########\n" + "\n".join(chunks)
    batch.append(block); bsize += len(block)
    if bsize > BMAX: flush()
    if i % 100 == 0: print(i, file=sys.stderr, flush=True)
flush()
json.dump(ids, open(os.path.join(SP, "id_map_PRIVATE.json"), "w"), indent=0)
print("clients", len(by), "batches", bno - 1)
