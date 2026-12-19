# Zeev's Cooking Book

**Started:** 2026-12-05

**Goal:** A personal Hebrew cooking book: one page per recipe, all quantities in grams and scalable by servings or units, with photos, cooking notes and feedback-driven recipe versions, built so it can later become a website or app.

## Open the book

On any phone or computer: https://cluadezeev-maker.github.io/zeevs-cooking-book/

The site is public and is rebuilt from this repository on every push. A local copy is at `outputs/site/index.html`. Each recipe has its own page with a quantity control, step timers, a notes box and a print layout.

## Add or change recipes

From the phone: the "הוספת מתכון" button opens a form that takes a link, pasted text and files and saves them straight to the home Mac. The form is served by a small receiver service (`tools/receiver.py`) that is reachable only on Zeev's private Tailscale network. The public site itself stores and sends nothing. Submissions wait privately until Zeev asks Claude to process the inbox.

Notes: the note box on each recipe page can send a short text note to a second small service on the home Mac (`tools/notes_receiver.py`, sandboxed, text only). Notes are never published or applied automatically; Claude lists them when the inbox is processed and Zeev decides what to do with each.

In conversation, ask Claude: add a recipe (paste text, a photo or a link), find one on the web, record comments from a cook, or adapt a recipe from feedback. The procedures and the safety rules for submissions are in `CLAUDE.md`.

After any manual change, rebuild:

```
python3 tools/build.py
```

## Folders

- `recipes/<slug>/recipe.json` — one recipe; the source of truth (format: `FORMAT.md`)
- `recipes/<slug>/photos/` — up to 4 photos per recipe
- `book.json` — the chapters of the book and their order on the contents page
- `site_src/` — page templates, style and scripts
- `tools/` — `build.py` (validates and builds) and `conversions.json` (volume to grams)
- `outputs/site/` — the generated pages; never edited by hand
- `inputs/` — files Zeev provides: `inbox/` (submissions from the site) and `sources/` (raw sources of processed recipes) are private and not in the repository; `format_reference/` is the original recipe format

## Decisions

- Pages are HTML, generated from one data file per recipe.
- Each recipe has exactly one yield type: servings or units (e.g. loaves).
- Grams and kilos only. Countable ingredients (eggs, garlic cloves, bay leaves) are shown as a count only.
- When scaled, a countable is rounded to the nearest whole item and the exact number shows as a hover note.
- The recipe format is the Claude chat recipe card (`inputs/format_reference/`) extended with parts, yield, photos, cooking notes and versions.
- Ingredients for every part come first, then the steps. Up to 4 photos per recipe.
- The contents page shows only each recipe's title and short description, grouped by chapter, as one link per recipe.
- Recipes are added from the site's form through the home receiver only; reader notes are open to everyone and are acted on only after Zeev decides.
