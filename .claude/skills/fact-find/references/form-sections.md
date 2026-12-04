# Personal Insurance Fact Find: sections, keys and content

20 pages, 12 sections. Field names are the PDF's own (`s01_...` to `s12_...`).

| Page | Section | JSON key | What to write |
|---|---|---|---|
| 1 | Cover: Prepared for, Date, Your adviser | `full_names`, `date`, `adviser` | Full names joined with ` & ` (automatic). Meeting date `11 November 2026`. Adviser `Tristan Biro` (default). |
| 2 | What brings you here? | `reason` | Second person, motivation only, no product. |
| 3 | 01 About you: personal details | `about` (+ `clients`, `full_names`) | DOB `5 June 1982 (44)`. Gender, marital status, country of residence as said. |
| 3 | 01 Contact details | `contact` | Home address two lines in capitals (prints on one line). Postal only if different. Mobiles, emails, preferred contact. |
| 4 | 01 Dependants (5 rows) | `dependants` | `[name, age or DOB, relationship, notes]`. |
| 5 | 02 Your family and what matters to you | `family` | Who relies on them, what would worry them most, what they want insurance to do. Second person, plain words. |
| 6 | 03 Income (annual gross) | `income` | Per client. Totals added. "Other": say what it is in General notes. |
| 6 | 03 Living expenses (monthly) | `expenses` | Total, essential, lifestyle per month. |
| 7 | 03 Main debts (5 rows) | `debts` | Current balance and monthly repayment. Totals added. |
| 7 | 03 Other assets (5 rows) | `assets` | Savings, investments, super, other property equity. Total added. |
| 8 | 04 Your work | `work` | Status, occupation, employer, industry, years in role and industry, hours, qualification, retirement age, income stability, sick leave and other leave (weeks). |
| 9 | 04 Duties, hazardous activities, travel, work changes | `duties`, `hazardous`, `overseas_travel`, `work_changes` | Duties in detail (insurers rate on them). |
| 10 | 05 Health basics | `health` | Smoker Yes/No, height cm, weight kg, alcohol drinks per week, GP. |
| 10 | 05 Conditions | `conditions` | `No conditions disclosed` / the condition / `TBC`. |
| 11 | 05 Medications, previous claims / declines / exclusions / loadings | `medications`, `claims_history` | As said. |
| 12 | 06 Existing personal insurance (5 rows) | `policies` | Existing cover only, never proposed. Premium per year. Funded by (Super / Personal / Business). |
| 12 | 06 Insurance inside super (3 rows) | `super_cover` | Fund, cover types, total sum insured. |
| 12 | 06 Keep or change | `keep_or_change` | Features they value, cover to keep because of health. |
| 13 | 07 Covers seeking advice on | `seeking` | `Yes` / `NotYet` plus a short note. This is the scope of advice on this form. |
| 14 | 07 Life and TPD needs | `needs.life`, `needs.tpd` | Stated figures only. Offset subtracts. Totals added. |
| 15 | 07 Income protection and trauma needs | `needs.ip`, `needs.trauma` | IP monthly; benefit period as text (`To age 65`). Totals added. |
| 16 | 08 Budget and ranking | `budget`, `ranking` | Annual budget, max from super, max paid personally. Rank 1-4 per client. |
| 17 | 09 General notes | `general_notes` | Questions, estate planning (Will, POA), super balances, goals, overflow rows, anything else. |
| 18 | 10 Declaration | (names only) | Printed names pre-filled. Ticks, signatures and dates left for the client. |
| 19 | 11 Authority to disclose, Client 1 | `authority[0]` | Name, DOB, address pre-filled. Provider fields only when Tristan names a provider. |
| 20 | 12 Authority to disclose, Client 2 | `authority[1]` | Same. Page removed for a single client. |

## General notes lines (house pattern)

```
Will in place: Yes (last reviewed 2019). Power of Attorney: No.
Super: Alex – AustralianSuper ~$180,000; Sam – TBC.
Other income (Sam): Family Tax Benefit, amount TBC.
```
