"""Fill a COPY of the firm's Change of Servicing Rights template (house template,
has a logo: fill it, never rebuild it).

    python server/scripts/fill_cosr.py <data.json>

JSON:
  docx       path of the copy to fill in place (never the SharePoint template)
  date       "27/10/2026"  the build date
  insurer    "TAL"
  policies   ["1234567", ...]
  name       "Jane Citizen"   the policy owner and life insured
  dob        "5 June 1982"
  address    "1 EXAMPLE ST, SUBURB VIC 3000"

Only the client fields are filled: the date, "<Insurer> Policy services", the
policy number line, the life insured, date of birth and address. The adviser
block is left exactly as the firm has it. Each placeholder must be found once,
otherwise nothing is saved and the script exits non-zero.
"""
import json
import re
import sys

import docx


def unmark(r):
    """The template highlights its placeholders yellow; a filled field is not one."""
    r.font.highlight_color = None


def set_text(p, text):
    """Rewrite a whole paragraph, keeping the first run's formatting.
    Placeholders are split across runs, so per-run replacing fails."""
    if not p.runs:
        p.add_run(text)
        return
    p.runs[0].text = text
    unmark(p.runs[0])
    for r in p.runs[1:]:
        r.text = ''


def replace_in_runs(p, token, value):
    """Replace inside the one run holding the whole token (keeps bold labels)."""
    for r in p.runs:
        if token in r.text:
            r.text = r.text.replace(token, value)
            unmark(r)
            return True
    return False


def main():
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    d = docx.Document(data['docx'])
    pols = [str(x).strip() for x in data.get('policies') or [] if str(x).strip()]
    hits = {k: 0 for k in ('date', 'insurer', 'policy', 'name', 'dob', 'address')}

    for p in d.paragraphs:
        t = p.text
        s = t.strip()
        if re.fullmatch(r'_+/_+/_+', s):
            set_text(p, data['date'])
            hits['date'] += 1
        elif s.lower().startswith('xxxxxx policy services'):
            set_text(p, f"{data['insurer']} Policy services")
            hits['insurer'] += 1
        elif s.startswith('Re:') and 'Servicing Rights for Policy number' in t:
            label = 'Policy numbers' if len(pols) > 1 else 'Policy number'
            nums = ', '.join(pols) or '[ADVISER TO CONFIRM]'
            if not replace_in_runs(p, 'xxxxxxx', nums):
                set_text(p, f'Re:  Servicing Rights for {label}: {nums}')
            hits['policy'] += 1
        elif s.startswith('LIFE INSURED'):
            tail = t[t.index('LIFE INSURED') + len('LIFE INSURED'):]
            set_text(p, data['name'].upper() + tail)
            hits['name'] += 1
        elif s.startswith('Date of Birth:') and 'xxxxxx' in t:
            if not replace_in_runs(p, 'xxxxxx', data.get('dob') or '[ADVISER TO CONFIRM]'):
                set_text(p, t.replace('xxxxxx', data.get('dob') or '[ADVISER TO CONFIRM]'))
            hits['dob'] += 1
        elif s.startswith('Address:') and 'xxxxxx' in t:
            if not replace_in_runs(p, 'xxxxxx', data.get('address') or '[ADVISER TO CONFIRM]'):
                set_text(p, t.replace('xxxxxx', data.get('address') or '[ADVISER TO CONFIRM]'))
            hits['address'] += 1

    wrong = {k: v for k, v in hits.items() if v != 1}
    if wrong:
        sys.exit(f'Template did not match (expected each field once): {wrong}')
    d.save(data['docx'])
    print('filled', data['docx'])


if __name__ == '__main__':
    main()
