# Recipe format

Every recipe is one file: `recipes/<slug>/recipe.json`. It is the recipe-card format from Claude chat (`inputs/format_reference/`) with these changes for the cooking book:

- `base_servings` became `yield`, which is either servings or units, never both.
- `ingredients` moved inside `parts`, so each part of the dish has its own list.
- Units are grams only. Countable items have no unit.
- Added: photos, cooking notes (`cook_log`) and versions (`history`).

`recipes/mushroom-soup/recipe.json` is a complete example. `python3 tools/build.py --check` validates every recipe against the rules below.

## Top level

| Field | Type | Required | Meaning |
|---|---|---|---|
| `schema_version` | integer | yes | Always `1` for now |
| `slug` | string | yes | Same as the folder name: lowercase latin letters, digits, hyphens |
| `title` | string | yes | Recipe name (Hebrew) |
| `description` | string | no | One or two lines under the title. Always write one: it is the only text the contents page shows besides the title |
| `category` | string | no | Groups recipes on the contents page, e.g. `מרקים`. Use an existing chapter (listed in CLAUDE.md) |
| `tags` | array of strings | no | e.g. `["חלבי", "צמחוני"]`; searchable |
| `yield` | object | yes | See below |
| `version` | integer | yes | Starts at 1; goes up by 1 each time feedback changes the recipe |
| `source` | object | no | `name` and optional `url` of where the recipe came from |
| `parts` | array | yes | See below |
| `steps` | array | yes | See below |
| `notes` | string | no | Tips, variations, substitutions. One paragraph per line (`\n`). |
| `cook_log` | array | no | Comments from actual cooks; see below |
| `history` | array | yes | One entry per version; see below |

## Yield

Exactly one of:

```json
{ "type": "servings", "amount": 4 }
{ "type": "units", "amount": 2, "unit_singular": "כיכר", "unit_plural": "כיכרות" }
```

Use `servings` for dishes eaten by a number of people and `units` for things made as items (loaves, challahs, jars, cookies). All amounts in the recipe are for this yield.

## Part

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | e.g. `"p1"` |
| `title` | string | yes | e.g. `המרק`, `להגשה`, `הבצק`, `המילוי` |
| `ingredients` | array | yes | See below |

A simple recipe has one part.

## Ingredient

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | 4-character id, unique in the whole recipe, e.g. `"0001"`. Steps refer to it. |
| `name` | string | yes | Display name. For countable items, the singular form (`שן שום`). |
| `name_plural` | string | countables | Plural form (`שיני שום`), shown when the count is not 1 |
| `amount` | number | yes | Quantity for the recipe's `yield` |
| `unit` | `"g"` or `"kg"` | no | Leave out for countable items. No other units are accepted. |
| `prep` | string | no | Shown after the name in the ingredient list only, e.g. `קצוץ דק`, `לא חובה` |

Rules:

- Everything that can be weighed is in grams, including liquids (water, oil, wine), spices and salt. Convert with `tools/conversions.json`.
- Countable items are only things nobody weighs: eggs, yolks, garlic cloves, bay leaves, herb sprigs, cinnamon sticks and similar. Vegetables such as onions and carrots go in grams, with the rough count in `prep` if helpful.
- The page shows amounts of 1000 g and more in kilos automatically.
- When scaled, countable items are rounded to the nearest whole item (never below 1) and the exact number is shown as a hover note.

## Step

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | Unique, e.g. `"s1"` |
| `part` | string | no | The part id this step belongs to; consecutive steps of one part get that part's heading |
| `title` | string | yes | Short summary; also the label of the step's timer |
| `content` | string | yes | Full instruction. `{0001}` inserts ingredient 0001's current amount and name. |
| `timer_seconds` | integer | no | Adds a timer. Use it for waiting steps (simmering, resting, rising, baking). |

Every `{id}` must match an ingredient. Every ingredient should appear in at least one step.

## Cook log entry

```json
{ "date": "2026-12-12", "version": 1, "text": "יצא מלוח מדי", "status": "open" }
```

`status` is `open` (not yet dealt with), `applied` (add `applied_in_version`) or `dismissed`.

## History entry

```json
{ "version": 2, "date": "2026-12-13", "summary": "פחות מלח", "changes": ["מלח דק: 8 גרם ← 6 גרם"] }
```

Entries are in version order and the last one must match `version`. `changes` lists each changed value with its old and new amount, so a version can be undone.

## Photos

Put up to 4 `jpg`, `png` or `webp` files in `recipes/<slug>/photos/`. They are shown in filename order; the first is also the thumbnail on the contents page. Photos are not listed in `recipe.json`.
