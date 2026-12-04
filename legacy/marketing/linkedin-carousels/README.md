# LinkedIn carousels

Legacy-branded LinkedIn carousels (1080x1350 PDF), in the style of JD's "Cover through super" carousel: navy and light-blue cover slide, numbered light slides, a five-minute check, and a navy takeaway with the general advice warning.

## Make or edit a carousel

1. Edit `carousels.json`. Each carousel has a `slug`, a `title` and its `slides`. Slide types:
   - `cover`: kicker, line1, line2 (shown in light blue), sub, swipe
   - `point`: kicker, title, bullets, optional callout, source. Use `**bold**` for bold text.
   - `check`: kicker, title, items (up to 5)
   - `takeaway`: title, body, cta (the general advice warning is added automatically)
2. Run `python -E -P -X utf8 build.py [slug ...]`. Leave out the slugs to rebuild them all.
3. The PDFs go to `out/`. Copy them to Downloads for posting.

Writing rules: Australian English, no em dashes, curly quotes. Never put client details on a slide. Examples are composites with rounded figures, labelled "Illustrative example". JD signs off before anything is posted, and the licensee/AR placeholder on the last slide must be filled in.

The logos (`logo-*-sm.png`) are copied from SharePoint Marketing and are gitignored.

## Find new themes from client files (mining/)

This is how the first 7 carousels were found (November 2026: 1,292 clients, about 320 files with real content).

1. Build the inventory `docs.csv` into the work folder (`%TEMP%\lra-mining`, or set `LRA_MINING_DIR`). Use PowerShell `Get-ChildItem -Recurse` over the SharePoint `Clients` folder, filtered to SOA Notes, meeting notes and SOAs, and export the columns FullName, Length and LastWriteTime.
2. Run `python -E -P -X utf8 mining/extract.py`. It reads SharePoint only, and writes about 26 text batches into the work folder.
3. Have agents read the batches using `mining/brief.md`.
4. **Delete the work folder afterwards.** The name scrubbing only removes surnames, so the batches still contain partners' names, addresses, card details and TFN labels. Never put them in the repo or post them anywhere.

Two cautions:
- Repeated template text such as "does not have a will" and "declined a needs analysis" is boilerplate. It isn't evidence about any client.
- Keyword counts are unreliable, so use de-duplicated client counts from the agents instead.
