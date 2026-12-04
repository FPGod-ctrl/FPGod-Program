# Adviser swap JD -> Tristan Biro on the PACK COPY of an SOA, Fact Find or Risk Checklist.
# Standing rule (Tristan, 1 Dec 2026): "co-signer on everything to be me". Tristan countersigns
# every pack, so any firm document written under Joshua Davidson (JD) gets his details swapped to
# Tristan's on the pack copy. Never run it on SharePoint or on the working copy of the client folder.
# Wording as used on the Wackett, Cronje, Robertson, Lee, Leong and McColl packs (Nov 2026).
#
# Usage: python -E -P -X utf8 legacy/packs/swap_adviser.py soa|ff|rc <src.docx> <out.docx>
#   soa = Statement of Advice: cover page (Prepared by, P, E, licensee text box), sign-off and
#         Authority to Proceed blocks, FSG Part Two version line
#   ff  = Fact Find: XPLAN "Adviser:" header and the adviser signature block
#   rc  = Risk Checklist: the "Advisor:" name cell (often "Joshua  Davidson", double space)
# The script stops (assert) if a required line is missing or any JD detail is left afterwards.
import re, sys, docx
from docx.oxml.ns import qn

KIND, SRC, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
assert KIND in ('soa', 'ff', 'rc'), KIND
W = lambda t: qn('w:' + t)

SOA = [  # (old, new, required)
    ('Joshua Davidson and Legacy Risk Advice Pty Ltd 1296611, ABN 22 655 978 046, are Authorised Representatives of:',
     'Tristan Biro is a Sub-Authorised Representative (No 1313019) of Legacy Risk Advice Pty Ltd, ABN 22 655 978 046, a Corporate Authorised Representative (No 1296611) of:', True),
    (' Authorised Representative of Legacy Risk Advice Pty Ltd (CAR #1296611)',
     ' Sub-Authorised Representative (No 1313019) of Legacy Risk Advice Pty Ltd (CAR #1296611)', True),
    ('Joshua Davidson', 'Tristan Biro', True),
    ('0402 287 081', '0406 824 597', True),
    ('josh@legacyriskadvice.com.au', 'Tristan@legacyriskadvice.com.au', True),
    ('Part Two version 8.3', 'Part Two version 8.0', False),  # match Tristan's FSG in the pack
]
FF = [
    ('Adviser: Davidson, Joshua (ID: 1833892)', 'Adviser: Biro, Tristan', True),
    (' Authorised Representative of Legacy Risk Advice Pty Ltd (CAR #1296611)',
     ' Sub-Authorised Representative (No 1313019) of Legacy Risk Advice Pty Ltd (CAR #1296611)', True),
    ('Joshua Davidson', 'Tristan Biro', True),
]

d = docx.Document(SRC)
roots = [d.element.body]
for s in d.sections:
    for hf in (s.header, s.footer, s.first_page_header, s.first_page_footer, s.even_page_header, s.even_page_footer):
        if hf is not None and hf._element is not None and hf._element not in roots:
            roots.append(hf._element)
# innermost paragraphs only (text boxes and nested tables put w:p inside w:p; mc:Fallback copies included)
paras = [p for r in roots for p in r.iter(W('p')) if not any(True for _ in p.iterdescendants(W('p')))]
ptext = lambda p: ''.join(t.text or '' for t in p.iter(W('t')))


def replace_in_p(p, old, new):
    ts = list(p.iter(W('t'))); full = ''.join(t.text or '' for t in ts)
    i = full.find(old)
    if i < 0:
        return 0
    j, pos, spans = i + len(old), 0, []
    for t in ts:
        L = len(t.text or ''); spans.append((t, pos, pos + L)); pos += L
    hit = [s for s in spans if s[2] > i and s[1] < j]
    (t0, a0, _), (tl, al, _) = hit[0], hit[-1]
    tail = (tl.text or '')[j - al:]
    t0.text = (t0.text or '')[:i - a0] + new + (tail if tl is t0 else '')
    t0.set(qn('xml:space'), 'preserve')
    for t, a, b in hit[1:]:
        t.text = tail if t is tl else ''
        if t is tl:
            t.set(qn('xml:space'), 'preserve')
    return 1 + replace_in_p(p, old, new)


if KIND == 'rc':
    n = 0
    for p in paras:
        ts = list(p.iter(W('t')))
        if ts and re.fullmatch(r'\s*Joshua\s+Davidson\s*', ptext(p)):
            ts[0].text = 'Tristan Biro'
            for t in ts[1:]:
                t.text = ''
            n += 1
    assert n >= 1, 'Risk Checklist: no "Joshua Davidson" adviser cell found'
    print(f'{n:>2}x Risk Checklist adviser -> Tristan Biro')
else:
    for old, new, req in (SOA if KIND == 'soa' else FF):
        c = sum(replace_in_p(p, old, new) for p in paras if old in ptext(p))
        assert c >= 1 or not req, f'required line not found: {old}'
        print(f'{c:>2}x {old[:70]!r} -> {new[:50]!r}')

txt = '\n'.join(ptext(p) for p in paras)
for bad in ('Davidson', '1833892', 'josh@', '0402 287', 'Part Two version 8.3'):
    assert bad not in txt, f'JD detail left in the document: {bad}'
d.core_properties.last_modified_by = 'Tristan Biro'
d.save(OUT)
print('saved', OUT)
