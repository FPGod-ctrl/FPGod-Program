# Brief: mine anonymised client files for LinkedIn discussion themes

Context: Legacy Risk Advice is a Melbourne personal risk insurance advice practice (life, TPD, trauma, income protection). Australian context. The batch files contain text from client SOA Notes, initial meeting notes and SOAs, already anonymised (names replaced with [Client], each client tagged `######## CLIENT C0123 ########`). Some partner first names may have slipped through: NEVER repeat any person's name.

Goal: find recurring problems, gaps and "action items" the advisers found in clients' EXISTING insurance and financial position before advice. These will become anonymous, general-information LinkedIn carousels (e.g. "expensive default cover through super that doesn't match the person's situation", "TPD defined as any occupation for a specialist", "no income protection despite a mortgage", "stepped premiums ballooning", "multiple super funds each charging premiums", "cover not updated after a baby/new house", "no will / no binding nomination", "indemnity vs agreed value", "group cover lost on changing jobs", "underinsured relative to debt").

Read the batch files assigned to you in full (use Read with offset/limit; the files are ~350KB each). For each recurring theme return:
- theme name (short, plain English)
- count: how many distinct clients in your batches show it (give the client IDs, e.g. C0123, so counts can be de-duplicated; IDs only, nothing else identifying)
- 1-2 composite, de-identified illustrations, generalised enough that no client could be recognised (broad age band like "late 30s", broad occupation like "health professional", rounded figures; no suburbs, employers, insurer+exact-premium combos, or health conditions tied to a person)
- what typically fixed it / the discussion point an adviser would raise (general, not a product recommendation)

Rules:
- Do not output health/medical details about any individual. Health themes may be described only in aggregate (e.g. "loadings or exclusions from past conditions made replacement harder").
- Do not invent. If a theme appears once, say so. Separate what the files show from your interpretation.
- Australian English, no em dashes.
- Do not write to any file outside the scratchpad. Never open the SharePoint folder.

Return a compact structured list (aim for 10-20 themes), most common first, plus a short "surprising or post-worthy observations" section.
