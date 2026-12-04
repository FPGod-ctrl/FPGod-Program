"""Finish a built Initial Meeting Notes (.docx) the way the meeting-notes skill
says the generator cannot (references/json-schema.md, Known limits):

    python legacy/drop/initial-meeting-build/finish_cds.py <cds.json> <notes.docx>

1. Header: writes each value BESIDE its own label on the template's header
   lines (client block, and the Spouse Details block when `header.spouse` is
   given), instead of a separate paragraph underneath. A long Employer/self
   value goes to its own line. TBC is highlighted yellow.
2. Single client (no `header.spouse`): deletes the Spouse Details block.
   Couple: deletes the `Family / partner/ dependants:` heading.
3. Deletes every section heading the JSON did not fill: Insurance needs,
   Goals, the repeated second block, Outcome of meeting, and any other empty
   label, with the blank paragraphs that follow it.

JSON: the same file the generator read, plus
  "header": {"client": {"Name": ..., "DOB": ..., "Address": ..., "Mobile": ...,
             "Email": ..., "Smoker": ..., "Sex": ..., "Speciality": ...,
             "Employer/self": ...}, "spouse": {...same keys...}}
"""
import json
import re
import sys

import docx
from docx.enum.text import WD_COLOR_INDEX

LINES = [['Name', 'DOB', 'Address'], ['Mobile', 'Email', 'Smoker'], ['Sex', 'Speciality', 'Employer/self']]
LONG = 45  # an Employer/self value longer than this goes on its own line

# Every heading the template carries below the header, in order. Sections the
# JSON fills are kept; the rest are removed.
TEMPLATE_LABELS = ['Referred from', 'About the client', 'What is important to you', 'Reasons for seeking advice',
                   'Current Insurance', 'Financial circumstances', 'Family', 'Super', 'Estate Planning', 'Health',
                   'Height', 'Hobbies', 'UNDERWRITING', 'Insurance needs', 'Goals', 'Existing cover',
                   'Outcome of meeting']

norm = lambda s: re.sub(r'[^a-z0-9]', '', s.lower())


def add_value(p, text, bold=False):
    for part in filter(None, re.split(r'(\bTBC\b)', text)):
        r = p.add_run(part)
        r.bold = bold
        if part == 'TBC':
            r.font.highlight_color = WD_COLOR_INDEX.YELLOW


def fill_header_line(p, keys, values):
    for r in list(p.runs):
        r._r.getparent().remove(r._r)
    for i, k in enumerate(keys):
        v = values.get(k, 'TBC')
        if i:
            if k == 'Employer/self' and len(v) > LONG:
                p.add_run().add_break()
            else:
                p.add_run('   ')
        add_value(p, k, bold=True)
        p.add_run(': ')
        add_value(p, v)


def remove(p):
    p._p.getparent().remove(p._p)


def main():
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    path = sys.argv[2]
    d = docx.Document(path)
    paras = d.paragraphs
    header = data.get('header') or {}
    spouse = header.get('spouse')

    # Header lines are the paragraphs whose text starts "Name:" / "Mobile:" / "Sex:"
    # before "Referred from".
    stop = next(i for i, p in enumerate(paras) if norm(p.text).startswith('referredfrom'))
    starts = [i for i in range(stop) if norm(paras[i].text).startswith(('name', 'mobile', 'sex'))]
    blocks = [starts[i:i + 3] for i in range(0, len(starts), 3)]
    if header.get('client') and blocks:
        for idx, keys in zip(blocks[0], LINES):
            fill_header_line(paras[idx], keys, header['client'])
    spouse_head = next((i for i in range(stop) if norm(paras[i].text) == 'spousedetails'), None)
    if spouse and len(blocks) > 1:
        for idx, keys in zip(blocks[1], LINES):
            fill_header_line(paras[idx], keys, spouse)
    elif spouse_head is not None and len(blocks) > 1:
        for i in range(spouse_head, blocks[1][-1] + 1):
            remove(paras[i])

    # Any generated "Name: ..." value paragraph from an older JSON shape is not
    # used: the header is now filled in place.

    # Sections: keep the first occurrence of each label the JSON filled; drop the rest.
    filled = [norm(s['label']) for s in data.get('sections', [])]
    if spouse:
        filled = [f for f in filled if f != 'family']
    paras = d.paragraphs
    body_start = next(i for i, p in enumerate(paras) if norm(p.text).startswith('referredfrom'))
    used = set()
    drop = False
    for p in paras[body_start:]:
        t = norm(p.text)
        is_label = p.runs and p.runs[0].bold and any(t.startswith(norm(l)) for l in TEMPLATE_LABELS)
        if is_label:
            key = next(norm(l) for l in TEMPLATE_LABELS if t.startswith(norm(l)))
            keep = any(key.startswith(f) or f.startswith(key) for f in filled) and key not in used
            used.add(key)
            drop = not keep
        if drop:
            remove(p)

    d.save(path)
    print('finished', path)


if __name__ == '__main__':
    main()
