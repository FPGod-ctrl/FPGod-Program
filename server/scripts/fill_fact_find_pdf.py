"""Fill Legacy Risk Advice's Personal Insurance Fact Find (fillable PDF) from JSON.

    python server/scripts/fill_fact_find_pdf.py <data.json> <out.pdf> [--master <path>]

Default master: legacy/drop/initial-meeting-build/fact-find/templates/
"Personal Insurance Fact Find - master.pdf" (gitignored, local only). The master
is never changed; the output is a filled copy that stays fillable.

JSON shape. Every key is optional. Per-client values are [client1, client2]
(or [client1] for a single client). Money may be written "$270,000", "270000"
or 270000; it is shown as 270,000 under the form's ($) headings. "TBC" in any
field is highlighted yellow; a TBC in a money column leaves that total blank.

  clients        ["Jane", "John"]               preferred names (1 = single client)
  full_names     ["Jane Mary Citizen", "John Citizen"]
  date           "11 November 2026"             meeting date (cover page)
  adviser        "Tristan Biro"                 default Tristan Biro
  reason         text   "What brings you here?" (page 2)

  about          {"dob": [..], "gender": [..], "marital_status": [..],
                  "country_residence": [..]}    preferred_name/full_name default from clients/full_names
  contact        {"home_address", "postal_address", "home_phone", "c1_mobile",
                  "c2_mobile", "c1_email", "c2_email", "preferred_contact"}   strings
  dependants     [[name, age_or_dob, relationship, notes], ...]        max 5

  family         {"who_relies", "worries", "insurance_purpose"}       text boxes (s02)

  income         {"salary_wages": [c1, c2], "self_employment": [..],
                  "investment_rental": [..], "other": [..]}   annual gross; totals added
  expenses       {"total_monthly", "essential_monthly", "lifestyle_monthly"}
  debts          [[type, owner, balance, repayment_per_month], ...]   max 5; totals added
  assets         [[description, owner, value], ...]                   max 5; total added

  work           {"employment_status", "occupation", "employer", "industry",
                  "years_role", "years_industry", "hours_week", "qualification",
                  "retirement_age", "income_stability", "sick_leave",
                  "other_leave"}                each [c1, c2]
  duties         [c1, c2]     hazardous [c1, c2]
  overseas_travel text        work_changes text

  health         {"smoker": ["No", "Yes"], "height", "weight", "alcohol", "gp"}  each [c1, c2]
  conditions     [c1, c2]     medications [c1, c2]     claims_history [c1, c2]

  policies       [[insured, cover_type, sum_insured, insurer, premium_pa, funded_by], ...]  max 5
  super_cover    [[insured, fund, cover_types, total_sum_insured], ...]                     max 3
  keep_or_change text

  seeking        {"life": ["Yes", "note"], "tpd": ["NotYet", ""], "ip": [..], "trauma": [..]}
  needs          {"life":   {"debts", "income", "education", "funeral", "emergency", "offset"},
                  "tpd":    {"debts", "care", "income", "reserve", "offset"},
                  "ip":     {"income", "other_income", "benefit_period"},
                  "trauma": {"medical", "income", "home", "debts"}}   each [c1, c2]; totals added
  budget         {"annual", "max_super", "max_personal"}
  ranking        {"life": [1, 2], "tpd": [..], "ip": [..], "trauma": [..]}   1-4

  general_notes  text  (s09)
  authority      [{"provider", "product", "reference", "member_numbers"},  client 1
                  {...}]                                                      client 2
                 full name, DOB and address on the authority pages come from
                 full_names / about.dob / contact.home_address.
  fields         {"<raw field name>": value}    escape hatch, applied last

Never filled: declaration ticks, signatures, signing dates (the client does
these), the practice-logo buttons, and anything to do with a Tax File Number.
A single client gets the Client 2 authority page (page 20) removed.

Prints a JSON report: fields filled, TBC fields, totals left blank, warnings.
"""
import argparse
import json
import re
import sys
from pathlib import Path

import pymupdf

REPO = Path(__file__).resolve().parents[2]
DEFAULT_MASTER = REPO / 'legacy/drop/initial-meeting-build/fact-find/templates/Personal Insurance Fact Find - master.pdf'
YELLOW = (1.0, 0.95, 0.4)
TFN_RE = re.compile(r'\b(tfn|tax file)\b', re.I)

TOP_KEYS = {
    'clients', 'full_names', 'date', 'adviser', 'reason', 'about', 'contact', 'dependants',
    'family', 'income', 'expenses', 'debts', 'assets', 'work', 'duties', 'hazardous',
    'overseas_travel', 'work_changes', 'health', 'conditions', 'medications', 'claims_history',
    'policies', 'super_cover', 'keep_or_change', 'seeking', 'needs', 'budget', 'ranking',
    'general_notes', 'authority', 'fields',
}
ABOUT = {'full_name', 'preferred_name', 'dob', 'gender', 'marital_status', 'country_residence'}
CONTACT = {'home_address', 'postal_address', 'home_phone', 'c1_mobile', 'c2_mobile',
           'c1_email', 'c2_email', 'preferred_contact'}
FAMILY = {'who_relies': 's02_who_relies', 'worries': 's02_worries',
          'insurance_purpose': 's02_insurance_purpose'}
INCOME = {'salary_wages', 'self_employment', 'investment_rental', 'other'}
EXPENSES = {'total_monthly', 'essential_monthly', 'lifestyle_monthly'}
WORK = {'employment_status', 'occupation', 'employer', 'industry', 'years_role', 'years_industry',
        'hours_week', 'qualification', 'retirement_age', 'income_stability', 'sick_leave', 'other_leave'}
HEALTH = {'smoker', 'height', 'weight', 'alcohol', 'gp'}
COVERS = ('life', 'tpd', 'ip', 'trauma')
NEEDS = {
    'life': (['debts', 'income', 'education', 'funeral', 'emergency'], ['offset']),
    'tpd': (['debts', 'care', 'income', 'reserve'], ['offset']),
    'ip': (['income'], ['other_income']),
    'trauma': (['medical', 'income', 'home', 'debts'], []),
}
BUDGET = {'annual', 'max_super', 'max_personal'}
AUTH = {'provider': 'provider_name', 'product': 'product_name', 'reference': 'reference',
        'member_numbers': 'member_numbers'}


class Fill:
    def __init__(self, doc):
        self.doc = doc
        self.widgets = {}
        for page in doc:
            for w in page.widgets():
                self.widgets.setdefault(w.field_name, []).append((page.number, w.xref))
        self.values = {}       # field -> value (str/int/bool)
        self.warnings = []

    def set(self, name, value):
        if name not in self.widgets:
            raise SystemExit(f'Unknown field: {name}')
        if value is None or value == '':
            return
        if isinstance(value, str) and TFN_RE.search(value):
            raise SystemExit(f'Refusing to write Tax File Number content into {name}')
        self.values[name] = value


def per_client(fill, value, key, n_clients):
    if value is None:
        return [None, None]
    if not isinstance(value, list):
        raise SystemExit(f'{key}: expected [client1, client2], got {value!r}')
    if len(value) > 2:
        raise SystemExit(f'{key}: more than two clients')
    if n_clients == 1 and len(value) == 2 and value[1] not in (None, ''):
        fill.warnings.append(f'{key}: single client, Client 2 value ignored')
        value = value[:1]
    return (list(value) + [None, None])[:2]


def check_keys(obj, allowed, where):
    if obj is None:
        return {}
    if not isinstance(obj, dict):
        raise SystemExit(f'{where}: expected an object')
    bad = set(obj) - set(allowed)
    if bad:
        raise SystemExit(f'{where}: unknown key(s) {sorted(bad)}; allowed {sorted(allowed)}')
    return obj


def money(v):
    """Return int for a plain amount, None for blank, or the original string (e.g. TBC)."""
    if v is None or v == '':
        return None
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, (int, float)):
        return int(round(v))
    s = str(v).strip()
    neg = s.startswith('-') or (s.startswith('(') and s.endswith(')'))
    core = re.sub(r'[\s$,()\-]', '', s)
    if re.fullmatch(r'\d+(\.\d+)?', core):
        n = int(round(float(core)))
        return -n if neg else n
    return s


def build(data, fill):
    bad = set(data) - TOP_KEYS
    if bad:
        raise SystemExit(f'Unknown top-level key(s): {sorted(bad)}')
    clients = data.get('clients') or []
    n = len(clients) or len(data.get('full_names') or []) or 1
    if n > 2:
        raise SystemExit('At most two clients')
    full = (list(data.get('full_names') or []) + [None, None])[:2]
    pc = lambda v, k: per_client(fill, v, k, n)

    # Cover and intro
    fill.set('cover_prepared_for', ' & '.join(x for x in full if x))
    fill.set('cover_date', data.get('date'))
    fill.set('cover_adviser', data.get('adviser') or 'Tristan Biro')
    fill.set('intro_reason_for_advice', data.get('reason'))

    # 01 About you
    about = check_keys(data.get('about'), ABOUT, 'about')
    about.setdefault('full_name', full)
    about.setdefault('preferred_name', clients or None)
    for k in ABOUT:
        for i, v in enumerate(pc(about.get(k), f'about.{k}')):
            fill.set(f's01_{k}_c{i+1}', v)
    contact = check_keys(data.get('contact'), CONTACT, 'contact')
    for k, v in contact.items():
        if n == 1 and k.startswith('c2_') and v:
            fill.warnings.append(f'contact.{k}: single client, ignored')
            continue
        fill.set(f's01_{k}', v)
    deps = data.get('dependants') or []
    if len(deps) > 5:
        fill.warnings.append(f'{len(deps)} dependants; the form has 5 rows, the rest go in General notes')
    for i, row in enumerate(deps[:5], 1):
        for col, v in zip(('name', 'age', 'relationship', 'notes'), row):
            fill.set(f's01_dep{i}_{col}', v)

    # 02 Family
    for k, f in FAMILY.items():
        fill.set(f, check_keys(data.get('family'), FAMILY, 'family').get(k))

    # 03 Financial position
    inc = check_keys(data.get('income'), INCOME, 'income')
    for k in INCOME:
        for i, v in enumerate(pc(inc.get(k), f'income.{k}')):
            fill.set(f's03_income_{k}_c{i+1}', money(v))
    exp = check_keys(data.get('expenses'), EXPENSES, 'expenses')
    for k, v in exp.items():
        fill.set(f's03_expenses_{k}', money(v))
    debts = data.get('debts') or []
    if len(debts) > 5:
        fill.warnings.append(f'{len(debts)} debts; the form has 5 rows')
    for i, row in enumerate(debts[:5], 1):
        t, o, b, r = (list(row) + [None] * 4)[:4]
        fill.set(f's03_debt{i}_type', t); fill.set(f's03_debt{i}_owner', o)
        fill.set(f's03_debt{i}_balance', money(b)); fill.set(f's03_debt{i}_repayment', money(r))
    assets = data.get('assets') or []
    if len(assets) > 5:
        fill.warnings.append(f'{len(assets)} assets; the form has 5 rows')
    for i, row in enumerate(assets[:5], 1):
        d, o, v = (list(row) + [None] * 3)[:3]
        fill.set(f's03_asset{i}_description', d); fill.set(f's03_asset{i}_owner', o)
        fill.set(f's03_asset{i}_value', money(v))

    # 04 Work
    work = check_keys(data.get('work'), WORK, 'work')
    for k in WORK:
        name = {'years_role': 'years_role', 'years_industry': 'years_industry'}.get(k, k)
        for i, v in enumerate(pc(work.get(k), f'work.{k}')):
            fill.set(f's04_{name}_c{i+1}', v)
    for key, suffix in (('duties', 'duties'), ('hazardous', 'hazardous')):
        for i, v in enumerate(pc(data.get(key), key)):
            fill.set(f's04_c{i+1}_{suffix}', v)
    fill.set('s04_overseas_travel', data.get('overseas_travel'))
    fill.set('s04_work_changes', data.get('work_changes'))

    # 05 Health
    health = check_keys(data.get('health'), HEALTH, 'health')
    for k in HEALTH:
        for i, v in enumerate(pc(health.get(k), f'health.{k}')):
            if k == 'smoker' and v not in (None, ''):
                v = {'y': 'Yes', 'yes': 'Yes', 'n': 'No', 'no': 'No'}.get(str(v).strip().lower(), v)
                if v not in ('Yes', 'No'):
                    raise SystemExit(f'health.smoker must be Yes or No, got {v!r}')
            fill.set(f's05_{k}_c{i+1}', v)
    for key in ('conditions', 'medications', 'claims_history'):
        for i, v in enumerate(pc(data.get(key), key)):
            fill.set(f's05_c{i+1}_{key}', v)

    # 06 Current cover
    pols = data.get('policies') or []
    if len(pols) > 5:
        fill.warnings.append(f'{len(pols)} policies; the form has 5 rows, the rest go in General notes')
    for i, row in enumerate(pols[:5], 1):
        ins, ct, si, insurer, prem, fund = (list(row) + [None] * 6)[:6]
        fill.set(f's06_policy{i}_insured', ins); fill.set(f's06_policy{i}_cover_type', ct)
        fill.set(f's06_policy{i}_sum_insured', money(si)); fill.set(f's06_policy{i}_insurer', insurer)
        fill.set(f's06_policy{i}_premium', money(prem)); fill.set(f's06_policy{i}_funded_by', fund)
    sup = data.get('super_cover') or []
    if len(sup) > 3:
        fill.warnings.append(f'{len(sup)} super funds with cover; the form has 3 rows')
    for i, row in enumerate(sup[:3], 1):
        ins, fund, ct, si = (list(row) + [None] * 4)[:4]
        fill.set(f's06_super{i}_insured', ins); fill.set(f's06_super{i}_fund', fund)
        fill.set(f's06_super{i}_cover_types', ct); fill.set(f's06_super{i}_sum_insured', money(si))
    fill.set('s06_keep_or_change', data.get('keep_or_change'))

    # 07 What you want to protect
    seeking = check_keys(data.get('seeking'), COVERS, 'seeking')
    for c, v in seeking.items():
        choice, note = (list(v) + [None, None])[:2] if isinstance(v, list) else (v, None)
        if choice not in (None, ''):
            choice = {'yes': 'Yes', 'notyet': 'NotYet', 'not yet': 'NotYet', 'no': 'NotYet'}.get(
                str(choice).strip().lower())
            if not choice:
                raise SystemExit(f'seeking.{c}: use "Yes" or "NotYet"')
            fill.set(f's07_seek_{c}', choice)
        fill.set(f's07_seek_{c}_notes', note)
    needs = check_keys(data.get('needs'), COVERS, 'needs')
    for c, block in needs.items():
        plus, minus = NEEDS[c]
        allowed = plus + minus + (['benefit_period'] if c == 'ip' else [])
        block = check_keys(block, allowed, f'needs.{c}')
        for k, v in block.items():
            for i, x in enumerate(pc(v, f'needs.{c}.{k}')):
                fill.set(f's07_{c}_{k}_c{i+1}', x if k == 'benefit_period' else money(x))

    # 08 Budget and ranking
    budget = check_keys(data.get('budget'), BUDGET, 'budget')
    for k, v in budget.items():
        fill.set(f's08_budget_{k}', money(v))
    ranking = check_keys(data.get('ranking'), COVERS, 'ranking')
    for c, v in ranking.items():
        for i, x in enumerate(pc(v, f'ranking.{c}')):
            if x not in (None, ''):
                if str(x) not in ('1', '2', '3', '4'):
                    raise SystemExit(f'ranking.{c}: 1-4 only')
                fill.set(f's08_rank_{c}_c{i+1}', str(x))

    # 09 General notes, 10 declaration names
    fill.set('s09_general_notes', data.get('general_notes'))
    for i in range(n):
        fill.set(f's10_c{i+1}_name', full[i])

    # 11 / 12 Authority to disclose
    auth = data.get('authority') or []
    dob = pc(about.get('dob'), 'about.dob')
    for i in range(n):
        sec = f's{11 + i}'
        fill.set(f'{sec}_full_name', full[i])
        fill.set(f'{sec}_dob', dob[i])
        fill.set(f'{sec}_address', (contact.get('home_address') or '').replace('\n', ', ') or None)
        fill.set(f'{sec}_name', full[i])
        a = check_keys(auth[i] if i < len(auth) else None, AUTH, f'authority[{i}]')
        for k, f in AUTH.items():
            fill.set(f'{sec}_{f}', a.get(k))

    for k, v in (data.get('fields') or {}).items():
        if re.search(r'signature|declaration|logo', k):
            raise SystemExit(f'fields.{k}: signatures, declaration ticks and logos are left to the client/firm')
        fill.set(k, money(v) if isinstance(v, (int, float)) else v)
    return n


def totals(fill):
    """Work out the read-only totals the form's JavaScript would calculate."""
    blank = []

    def tot(name, plus, minus=()):
        vals = [fill.values.get(f) for f in plus] + [fill.values.get(f) for f in minus]
        if all(v is None for v in vals):
            return
        if any(isinstance(v, str) for v in vals):
            blank.append(name)
            return
        fill.values[name] = sum(fill.values.get(f) or 0 for f in plus) - sum(fill.values.get(f) or 0 for f in minus)

    for c in (1, 2):
        tot(f's03_income_total_c{c}', [f's03_income_{k}_c{c}' for k in ('salary_wages', 'self_employment', 'investment_rental', 'other')])
        for cover, (plus, minus) in NEEDS.items():
            tot(f's07_{cover}_total_c{c}', [f's07_{cover}_{k}_c{c}' for k in plus], [f's07_{cover}_{k}_c{c}' for k in minus])
    tot('s03_debt_total_balance', [f's03_debt{i}_balance' for i in range(1, 6)])
    tot('s03_debt_total_repayment', [f's03_debt{i}_repayment' for i in range(1, 6)])
    tot('s03_asset_total_value', [f's03_asset{i}_value' for i in range(1, 6)])
    return blank


def write(doc, fill):
    tbc = []
    for name, value in fill.values.items():
        for pno, xref in fill.widgets[name]:
            page = doc[pno]
            w = next(x for x in page.widgets() if x.xref == xref)
            t = w.field_type_string
            if t == 'RadioButton':
                w.field_value = (w.on_state() == value)
                w.update()
                continue
            if t == 'ComboBox':
                if value not in w.choice_values:
                    raise SystemExit(f'{name}: {value!r} not in {w.choice_values}')
                w.field_value = value
                w.update()
                continue
            if t != 'Text':
                raise SystemExit(f'{name}: cannot fill a {t}')
            is_num = isinstance(value, int)
            shown = f'{value:,}' if is_num else str(value)
            if isinstance(value, str) and value.strip().upper().startswith('TBC'):
                w.fill_color = YELLOW
                tbc.append(name)
            multiline = bool(w.field_flags & 4096)
            if not multiline:
                shown = re.sub(r'\s*\n\s*', ', ', shown.strip())
            width = w.rect.width - 4
            if not multiline and len(shown) * w.text_fontsize * 0.5 > width:
                w.text_fontsize = 0          # let the viewer shrink long single-line text
            if multiline and shown.count('\n') * w.text_fontsize * 1.25 > w.rect.height:
                fill.warnings.append(f'{name}: text may overflow the box; check the page')
            w.field_value = shown
            w.update()
            if is_num:
                # Store plain digits so the form's own Acrobat sums still work;
                # the appearance already shows 270,000.
                doc.xref_set_key(xref, 'V', pymupdf.get_pdf_str(str(value)))
    return tbc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('data')
    ap.add_argument('out')
    ap.add_argument('--master', default=str(DEFAULT_MASTER))
    a = ap.parse_args()
    master, out = Path(a.master), Path(a.out)
    if out.resolve() == master.resolve():
        raise SystemExit('Refusing to overwrite the master')
    if 'Legacy - Documents' in str(out.resolve()):
        raise SystemExit('Refusing to write into the SharePoint library')
    data = json.loads(Path(a.data).read_text(encoding='utf-8'))
    doc = pymupdf.open(master)
    fill = Fill(doc)
    n = build(data, fill)
    blank = totals(fill)
    tbc = write(doc, fill)
    if n == 1:
        doc.delete_page(19)                  # Client 2 authority to disclose
    out.parent.mkdir(parents=True, exist_ok=True)
    doc.save(out, garbage=3, deflate=True)
    print(json.dumps({
        'out': str(out), 'clients': n, 'fields_filled': len(fill.values),
        'tbc': sorted(set(tbc)), 'totals_left_blank': blank, 'warnings': fill.warnings,
    }, indent=2))


if __name__ == '__main__':
    main()
