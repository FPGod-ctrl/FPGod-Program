"""Build the application details sheet (.docx) from JSON, in the house layout
(.claude/skills/application-details/references/sheet-layout.md): Word, A4
portrait, Arial 10, grid tables, red C00000, the check list first.

    python server/scripts/build_application_details.py <data.json> <out.docx>

JSON:
  title         "Citizen - Application Details"
  prepared      "27/10/2026"
  insurer       "TAL Accelerated Protection"
  adviser       "Josh Davidson"
  lodging       "03/11/2026"
  lodging_note  "(today + 7 days)"  optional
  people        ["Jane Citizen", "John Citizen"]   one value column each
  checks        ["Quote 123 is 64 days old. Requote before lodging.", ...]
                empty -> "No issues found on <prepared>."
  sections      [{"title": "Personal", "rows": [["Full name", "Jane Citizen", "John Citizen"], ...]}, ...]

Cells reading "NOT FOUND - ask client" are written in red.
"""
import json
import sys

import docx
from docx.enum.section import WD_ORIENT
from docx.enum.text import WD_TAB_ALIGNMENT
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor

RED = RGBColor(0xC0, 0x00, 0x00)


def run(p, text, bold=False, red=False, size=None):
    r = p.add_run(text)
    r.bold = bold
    if red:
        r.font.color.rgb = RED
    if size:
        r.font.size = Pt(size)
    return r


def main():
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    out = sys.argv[2]
    d = docx.Document()
    sec = d.sections[0]
    sec.orientation = WD_ORIENT.PORTRAIT
    sec.page_width, sec.page_height = Mm(210), Mm(297)
    for side in ('left_margin', 'right_margin', 'top_margin', 'bottom_margin'):
        setattr(sec, side, Mm(15))
    normal = d.styles['Normal']
    normal.font.name = 'Arial'
    normal.font.size = Pt(10)
    normal.element.rPr.rFonts.set(qn('w:eastAsia'), 'Arial')
    normal.paragraph_format.space_after = Pt(2)

    # Top block: the right-hand items sit on a right tab at the margin.
    def top_line():
        q = d.add_paragraph()
        q.paragraph_format.tab_stops.add_tab_stop(Mm(180), WD_TAB_ALIGNMENT.RIGHT)
        return q

    p = top_line()
    run(p, data.get('title', 'Application Details'), bold=True, size=14)
    run(p, f"\tPrepared {data.get('prepared', '')}")
    p = top_line()
    run(p, f"Insurer: {data.get('insurer') or 'NOT FOUND - ask client'}")
    run(p, f"\tAdviser on application: {data.get('adviser', 'Josh Davidson')}")
    p = d.add_paragraph()
    run(p, f"Checks assume lodging on {data.get('lodging', '')} {data.get('lodging_note', '')}".rstrip())

    # The check list, first and red.
    p = d.add_paragraph()
    p.paragraph_format.space_before = Pt(8)
    run(p, 'Check before lodging', bold=True, red=True, size=11)
    checks = [c for c in data.get('checks') or [] if str(c).strip()]
    if not checks:
        checks = [f"No issues found on {data.get('prepared', '')}."]
    for c in checks:
        q = d.add_paragraph(style='List Bullet')
        run(q, str(c), red=True)

    people = data.get('people') or ['Client']
    for s in data.get('sections') or []:
        h = d.add_paragraph()
        h.paragraph_format.space_before = Pt(10)
        run(h, s.get('title', ''), bold=True, size=11)
        rows = s.get('rows') or []
        t = d.add_table(rows=1, cols=1 + len(people))
        t.style = 'Table Grid'
        hdr = t.rows[0].cells
        hdr[0].text = ''
        for i, name in enumerate(people):
            hdr[i + 1].paragraphs[0].text = ''
            run(hdr[i + 1].paragraphs[0], name, bold=True)
        for r in rows:
            cells = t.add_row().cells
            label, values = (r[0] if r else ''), list(r[1:])
            run(cells[0].paragraphs[0], str(label), bold=True)
            for i in range(len(people)):
                v = str(values[i]) if i < len(values) and values[i] is not None else 'NOT FOUND - ask client'
                lines = v.split('\n')
                para = cells[i + 1].paragraphs[0]
                for j, line in enumerate(lines):
                    if j:
                        para = cells[i + 1].add_paragraph()
                    run(para, line, red=line.startswith('NOT FOUND'))
        widths = [Mm(48)] + [Mm((180 - 48) / len(people))] * len(people)
        for row in t.rows:
            for c, w in zip(row.cells, widths):
                c.width = w

    d.save(out)
    print('built', out)


if __name__ == '__main__':
    main()
