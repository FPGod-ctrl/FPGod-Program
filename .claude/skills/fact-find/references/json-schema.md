# Tooling: fill_fact_find_pdf.py

Only on the repo machine. The rules in `SKILL.md` apply whatever tooling is used.

## Run

```
python -E -P -X utf8 server/scripts/fill_fact_find_pdf.py <data.json> <out.pdf> [--master <path>]
```

Default master: `legacy/drop/initial-meeting-build/fact-find/templates/Personal Insurance Fact Find - master.pdf` (gitignored, local only; a copy of `SOA Tool\Personal Insurance Fact Find-1.pdf` in SharePoint and of `Desktop\Legacy Files`). The unused wealth form sits beside it as `Client Fact Find - master.pdf`.

Data file: `legacy/file-notes/<slug>-ff.json`. Needs pymupdf.

## JSON shape

The full shape, with every key, is the docstring at the top of the script (the Workbench feeds that docstring to its AI writer, so the two never drift). In short:

```
clients, full_names, date, adviser, reason
about{dob,gender,marital_status,country_residence}   contact{home_address,...}   dependants[[name,age,relationship,notes]]
family{who_relies,worries,insurance_purpose}
income{salary_wages,self_employment,investment_rental,other}   expenses{total_monthly,essential_monthly,lifestyle_monthly}
debts[[type,owner,balance,repayment]]   assets[[description,owner,value]]
work{employment_status,occupation,...}   duties[]   hazardous[]   overseas_travel   work_changes
health{smoker,height,weight,alcohol,gp}   conditions[]   medications[]   claims_history[]
policies[[insured,cover_type,sum_insured,insurer,premium,funded_by]]   super_cover[[insured,fund,cover_types,sum_insured]]   keep_or_change
seeking{life:["Yes","note"],...}   needs{life{...},tpd{...},ip{...},trauma{...}}   budget{annual,max_super,max_personal}   ranking{life:[1,2],...}
general_notes   authority[{provider,product,reference,member_numbers}, ...]   fields{raw_name: value}
```

Per-client values are `[client1, client2]`. Unknown keys stop the run with an error (catches typos).

## Report

Printed as JSON: `fields_filled`, `tbc` (field names), `totals_left_blank`, `warnings` (single-client values ignored, too many rows, text that may overflow).

## Known limits

| Limit | Effect | What to do |
|---|---|---|
| Fixed rows: 5 dependants, 5 debts, 5 assets, 5 policies, 3 super funds | Extra rows are dropped with a warning | Put them in `general_notes` |
| `TBC` in a money column | That total is left blank | Name it in the handover |
| Single-line boxes | Newlines become ", "; very long text is shrunk by the viewer | Keep cells short; detail in the big boxes |
| Big text boxes do not scroll when printed | Overflowing text is cut off on paper | Check the rendered pages |
| Totals are written by the filler, not Acrobat | If someone edits a figure in Acrobat later, Acrobat recalculates; other viewers may not | Rebuild from JSON after changes |
| Money is stored as plain digits | Acrobat's own sums keep working | None |
| Data file and PDF are overwritten on rebuild | Hand edits in the PDF are lost | Edit the JSON and rebuild |
