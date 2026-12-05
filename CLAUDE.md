# Zeev's cooking book: how to work in this project

A Hebrew cooking book. Each recipe is a data file; `tools/build.py` turns the data into HTML pages.

```
recipes/<slug>/recipe.json   one recipe (source of truth; format in FORMAT.md)
recipes/<slug>/photos/       up to 4 photos
book.json                    chapter order of the contents page ("categories"); listed chapters show even when empty
site_src/                    page templates, style and scripts
tools/build.py               validates recipes and builds the site
tools/conversions.json       volume-to-grams table
outputs/site/index.html      generated site (never edit by hand)
inputs/                      raw material Zeev provides
```

After any change to a recipe, a photo or `site_src/`, run `python3 tools/build.py` and fix every error it prints. System Python (3.9) is enough; there are no dependencies.

## Publishing

The book is a public website: https://cluadezeev-maker.github.io/zeevs-cooking-book/ (GitHub repository `cluadezeev-maker/zeevs-cooking-book`). Every push to `main` runs `.github/workflows/pages.yml`, which rebuilds the site from the recipe files and publishes it. `outputs/site/` is a local copy only and is not committed.

- After a change is finished and builds cleanly, commit and push so the phone shows it, then check the run with `gh run watch`.
- Everything pushed is public, photos included. Keep private files out of the repository (`.gitignore`), and say so before pushing photos that show people.
- The git history is kept on local disk, outside Google Drive, because Drive sync damages git folders; the `.git` file in this folder points to it. Commits use the GitHub noreply address, never Zeev's real email.

## Rules for every recipe

- Hebrew throughout. Instructions in the plural present form used in the mushroom soup (`מוסיפים`, `מערבבים`).
- Grams only: no millilitres, litres, cups or spoons, including for liquids, salt and spices. Convert with `tools/conversions.json`. If an ingredient is not in the table, estimate, say so, and add it to the table.
- Countable items (eggs, garlic cloves, bay leaves, herb sprigs) have a count and no unit, with `name` and `name_plural`. Vegetables go in grams.
- Exactly one yield type: `servings`, or `units` for things made as items (loaves, jars).
- Split into parts when the dish has separate components (dough and filling, soup and topping).
- All ingredients are listed per part; steps refer to them with `{id}` so amounts scale. Never write a scalable amount as plain text in a step.
- Give waiting steps a `timer_seconds`.
- Do not present a recipe as tested unless Zeev cooked it. Record where it came from in `source`.

## Workflows

### Add a recipe Zeev provides (text, photo, file or link)

1. Save the raw source in `inputs/` (text as a `.md` file, files as they are).
2. Write `recipes/<slug>/recipe.json` in the format, version 1, with a first `history` entry.
3. Build.
4. Report: the title and yield, every unit conversion made (original amount and grams), and anything guessed or unclear in the source.

### Find or create a recipe from the web

1. Search in Hebrew and English. Offer 2 or 3 candidates with their source and what distinguishes them.
2. Once Zeev picks one, follow "Add a recipe". Put the page's name and URL in `source`. Write the instructions in your own words.

### Comments during or after a cook

Append each comment to the recipe's `cook_log` with today's date, the current version and `"status": "open"`. Do not change the recipe itself. Build so the note shows on the page. Zeev may paste text copied from the page's notes box; it starts with `הערות בישול:`.

### Adapt a recipe from feedback

1. Read the open `cook_log` entries and any new feedback.
2. Propose specific changes with numbers (for example salt 8 g to 6 g) and say which notes each one answers. Wait for Zeev to agree.
3. Apply the changes, raise `version` by 1, and add a `history` entry with a summary and a `changes` list of old and new values.
4. Mark each handled note `applied` with `applied_in_version`, or `dismissed`.
5. Build.

### Photos

Copy the files into `recipes/<slug>/photos/` named `1.jpg` to `4.jpg` in the order they should appear. Convert iPhone HEIC files and shrink large ones first:

```
sips -s format jpeg -Z 1600 input.HEIC --out recipes/<slug>/photos/1.jpg
```

### Undo a change

Use the `changes` list of the latest `history` entry to restore the old values, then record it as a new version. Never delete history entries.
