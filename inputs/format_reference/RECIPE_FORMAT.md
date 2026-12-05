# Recipe format

This is the structure behind the interactive recipe card in Claude chat. The card lets the user change the servings, scales every amount to match, and turns step durations into timers. `challah-recipe.json` is a full example. Its text is in Hebrew (right-to-left), but the keys and structure are the same in any language.

## Top level

| Field | Type | Required | Meaning |
|---|---|---|---|
| `title` | string | yes | Recipe name |
| `description` | string | no | One-line tagline |
| `base_servings` | integer | no (default 4) | How many servings the listed amounts make |
| `ingredients` | array | yes | See below |
| `steps` | array | yes | See below |
| `notes` | string | no | Tips, variations, substitutions |

## Ingredient

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | 4-character id, e.g. `"0001"`. Steps refer to the ingredient by this id. |
| `name` | string | yes | Display name. For countable items, the counting noun goes in the name (e.g. "large eggs"). |
| `amount` | number | yes | Quantity for `base_servings` |
| `unit` | enum | no | One of `g`, `kg`, `ml`, `l`, `tsp`, `tbsp`, `cup`, `fl_oz`, `oz`, `lb`, `pinch`. Leave it out for whole items (eggs, lemons). |

## Step

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | Unique step id, e.g. `"s1"` |
| `title` | string | yes | Short summary. Shown as the step header and the timer label. |
| `content` | string | yes | Full instruction. `{0001}` inserts ingredient 0001's current amount, unit and name inline. |
| `timer_seconds` | integer | no | Adds a timer to the step. Use it for any waiting step (resting, rising, baking, cooling). Leave it out for hands-on steps. |

## Behavior to reproduce

- **Scaling:** displayed amount = `amount × (chosen servings ÷ base_servings)`. This applies to the ingredient list and to every `{id}` placeholder in the steps.
- **Placeholders:** each `{id}` in `content` must match an ingredient `id`. An ingredient can be referenced in several steps.
- **Unit conversion:** the card also derives `metric` and `us` versions of each amount (e.g. 100 ml becomes about 0.42 cup). These are computed at display time and are not part of the input.
- **Timers:** each step with `timer_seconds` gets a start/stop timer labeled with the step `title`.
