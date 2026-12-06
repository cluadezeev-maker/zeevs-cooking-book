#!/usr/bin/env python3
"""Validate every recipe and build the cooking book site.

    python3 tools/build.py          validate, then write outputs/site/
    python3 tools/build.py --check  validate only

Recipes live in recipes/<slug>/recipe.json (format: FORMAT.md) with up to four
photos in recipes/<slug>/photos/. Nothing is written if any recipe is invalid.
Uses only the standard library and runs on Python 3.9.
"""
import argparse
import html
import json
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
RECIPES_DIR = ROOT / "recipes"
SRC_DIR = ROOT / "site_src"
SITE_DIR = ROOT / "outputs" / "site"
BOOK_FILE = ROOT / "book.json"

ASSETS = ("style.css", "scaling.js", "recipe.js", "index.js", "add.js")
ALLOWED_UNITS = ("g", "kg")
PHOTO_EXTS = (".jpg", ".jpeg", ".png", ".webp")
MAX_PHOTOS = 4
LOG_STATUSES = ("open", "applied", "dismissed")
PLACEHOLDER = re.compile(r"\{([^{}\s]+)\}")
SLUG = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
LINK = re.compile(r"https?://|www\.", re.IGNORECASE)
NOTES_ENDPOINT = re.compile(r"^https://[a-z0-9.-]+(:\d+)?/note$")
SAFE_URL = re.compile(r"^https?://[^\s\"'<>]+$")


def is_text(value):
    return isinstance(value, str) and value.strip() != ""


def is_positive(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0


def texts_outside_source(value, top=True):
    """Yield every string in the recipe except those under the top-level `source`."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for item in value:
            yield from texts_outside_source(item, False)
    elif isinstance(value, dict):
        for key, item in value.items():
            if not (top and key == "source"):
                yield from texts_outside_source(item, False)


def find_photos(folder, warnings):
    photo_dir = folder / "photos"
    if not photo_dir.is_dir():
        return []
    files = sorted(p for p in photo_dir.iterdir() if p.is_file() and not p.name.startswith("."))
    photos = [p for p in files if p.suffix.lower() in PHOTO_EXTS]
    for skipped in sorted(set(files) - set(photos)):
        warnings.append("photo %s is not jpg/png/webp and is skipped (convert it first)" % skipped.name)
    if len(photos) > MAX_PHOTOS:
        warnings.append("%d photos found, only the first %d are used" % (len(photos), MAX_PHOTOS))
    return photos[:MAX_PHOTOS]


def validate(recipe, folder):
    """Return (errors, warnings) for one recipe."""
    errors, warnings = [], []

    if not SLUG.match(folder.name):
        errors.append("folder name must be lowercase latin letters, digits and hyphens")
    if recipe.get("slug") != folder.name:
        errors.append('slug must equal the folder name "%s"' % folder.name)
    if not is_text(recipe.get("title")):
        errors.append("title is required")
    if "base_servings" in recipe or "ingredients" in recipe:
        errors.append("use yield and parts[].ingredients, not base_servings / top-level ingredients")

    recipe_yield = recipe.get("yield")
    if not isinstance(recipe_yield, dict) or recipe_yield.get("type") not in ("servings", "units"):
        errors.append('yield.type must be "servings" or "units"')
    else:
        if not is_positive(recipe_yield.get("amount")):
            errors.append("yield.amount must be a positive number")
        if recipe_yield["type"] == "units" and not (
            is_text(recipe_yield.get("unit_singular")) and is_text(recipe_yield.get("unit_plural"))
        ):
            errors.append("a units yield needs unit_singular and unit_plural (e.g. כיכר / כיכרות)")

    version = recipe.get("version")
    if not (isinstance(version, int) and not isinstance(version, bool) and version >= 1):
        errors.append("version must be a whole number, starting at 1")

    part_ids, ingredient_ids = set(), set()
    parts = recipe.get("parts")
    if not isinstance(parts, list) or not parts:
        errors.append("parts must be a non-empty list")
        parts = []
    for part in parts:
        if not is_text(part.get("id")) or not is_text(part.get("title")):
            errors.append("every part needs an id and a title")
        if part.get("id") in part_ids:
            errors.append("part id %s is used twice" % part.get("id"))
        part_ids.add(part.get("id"))
        if not isinstance(part.get("ingredients"), list) or not part["ingredients"]:
            errors.append("part %s has no ingredients" % part.get("id"))
            continue
        for ing in part["ingredients"]:
            ing_id = ing.get("id")
            if not is_text(ing_id):
                errors.append("an ingredient in part %s has no id" % part.get("id"))
                continue
            if ing_id in ingredient_ids:
                errors.append("ingredient id %s is used twice" % ing_id)
            ingredient_ids.add(ing_id)
            if not is_text(ing.get("name")):
                errors.append("ingredient %s has no name" % ing_id)
            if not is_positive(ing.get("amount")):
                errors.append("ingredient %s needs a positive amount" % ing_id)
            unit = ing.get("unit")
            if unit is None:
                if not is_text(ing.get("name_plural")):
                    warnings.append("countable ingredient %s has no name_plural" % ing_id)
            elif unit not in ALLOWED_UNITS:
                errors.append(
                    'ingredient %s uses unit "%s"; convert it to grams (tools/conversions.json)' % (ing_id, unit)
                )

    step_ids, used = set(), set()
    steps = recipe.get("steps")
    if not isinstance(steps, list) or not steps:
        errors.append("steps must be a non-empty list")
        steps = []
    for step in steps:
        step_id = step.get("id")
        if not is_text(step_id):
            errors.append("a step has no id")
            continue
        if step_id in step_ids:
            errors.append("step id %s is used twice" % step_id)
        step_ids.add(step_id)
        if not is_text(step.get("title")) or not is_text(step.get("content")):
            errors.append("step %s needs a title and content" % step_id)
            continue
        if "part" in step and step["part"] not in part_ids:
            errors.append("step %s points to unknown part %s" % (step_id, step["part"]))
        timer = step.get("timer_seconds")
        if timer is not None and not (isinstance(timer, int) and not isinstance(timer, bool) and timer > 0):
            errors.append("step %s: timer_seconds must be a positive whole number" % step_id)
        for ref in PLACEHOLDER.findall(step["content"]):
            if ref not in ingredient_ids:
                errors.append("step %s refers to unknown ingredient {%s}" % (step_id, ref))
            used.add(ref)
    for unused in sorted(ingredient_ids - used):
        warnings.append("ingredient %s is not mentioned in any step" % unused)

    history = recipe.get("history")
    if not isinstance(history, list) or not history:
        errors.append("history needs at least the first version entry")
    else:
        for entry in history:
            if not (isinstance(entry.get("version"), int) and is_text(entry.get("date")) and is_text(entry.get("summary"))):
                errors.append("every history entry needs version, date and summary")
        if history[-1].get("version") != version:
            errors.append("the last history entry must describe the current version (%s)" % version)

    for entry in recipe.get("cook_log", []):
        if not (is_text(entry.get("date")) and is_text(entry.get("text")) and isinstance(entry.get("version"), int)):
            errors.append("every cook_log entry needs date, version and text")
        if entry.get("status") not in LOG_STATUSES:
            errors.append("cook_log status must be one of: %s" % ", ".join(LOG_STATUSES))
        if entry.get("status") == "applied" and not isinstance(entry.get("applied_in_version"), int):
            errors.append("an applied cook_log entry needs applied_in_version")

    # Recipes can come from web pages and pasted text, and the site is public:
    # the only link a recipe may carry is its source, and only as a plain web address.
    source = recipe.get("source", {})
    if not isinstance(source, dict):
        errors.append("source must be an object with name and/or url")
    elif "url" in source and not (isinstance(source["url"], str) and SAFE_URL.match(source["url"])):
        errors.append("source.url must be a plain http(s) address")
    if any(LINK.search(text) for text in texts_outside_source(recipe)):
        errors.append("links are only allowed in source.url; remove web addresses from the recipe text")

    return errors, warnings


def load_recipes():
    """Return (recipes, photos by slug, problem count), printing every error and warning."""
    recipes, photos, failed = [], {}, 0
    folders = sorted(p for p in RECIPES_DIR.iterdir() if p.is_dir() and not p.name.startswith(("_", ".")))
    for folder in folders:
        path = folder / "recipe.json"
        try:
            recipe = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            print("ERROR %s: recipe.json is missing" % folder.name)
            failed += 1
            continue
        except json.JSONDecodeError as exc:
            print("ERROR %s: recipe.json is not valid JSON (%s)" % (folder.name, exc))
            failed += 1
            continue
        errors, warnings = validate(recipe, folder)
        photos[folder.name] = find_photos(folder, warnings)
        for message in errors:
            print("ERROR %s: %s" % (folder.name, message))
        for message in warnings:
            print("warning %s: %s" % (folder.name, message))
        if errors:
            failed += 1
        else:
            recipes.append(recipe)
    return recipes, photos, failed


def load_book():
    """Book-level settings: `categories` is the chapter order of the contents page, and
    `notes_endpoint` (optional) is where recipe pages send readers' notes."""
    book = json.loads(BOOK_FILE.read_text(encoding="utf-8"))
    categories = book.get("categories")
    if not isinstance(categories, list) or not all(is_text(name) for name in categories):
        raise SystemExit("ERROR book.json: categories must be a list of chapter names")
    endpoint = book.get("notes_endpoint", "")
    if endpoint and not (isinstance(endpoint, str) and NOTES_ENDPOINT.match(endpoint)):
        raise SystemExit("ERROR book.json: notes_endpoint must be an https address ending in /note")
    return book


def write_if_changed(path, text):
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def copy_if_changed(src, dst):
    if dst.exists():
        a, b = src.stat(), dst.stat()
        if a.st_size == b.st_size and int(a.st_mtime) <= int(b.st_mtime):
            return
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)


def embed_json(data):
    # "</" would end the surrounding <script> element early.
    return json.dumps(data, ensure_ascii=False).replace("</", "<\\/")


def build(recipes, photos):
    settings = load_book()
    categories = settings["categories"]
    for name in ASSETS:
        write_if_changed(SITE_DIR / "assets" / name, (SRC_DIR / name).read_text(encoding="utf-8"))

    recipe_template = (SRC_DIR / "recipe.html").read_text(encoding="utf-8")
    index = []
    for recipe in recipes:
        slug = recipe["slug"]
        photo_dir = SITE_DIR / "photos" / slug
        for photo in photos[slug]:
            copy_if_changed(photo, photo_dir / photo.name)
        if photo_dir.is_dir():
            keep = {p.name for p in photos[slug]}
            for stale in photo_dir.iterdir():
                if stale.name not in keep:
                    stale.unlink()
        photo_urls = ["photos/%s/%s" % (slug, quote(p.name)) for p in photos[slug]]

        page_data = dict(
            recipe, photos=["../" + url for url in photo_urls], notes_endpoint=settings.get("notes_endpoint", "")
        )
        page = (
            recipe_template.replace("{{TITLE}}", html.escape(recipe["title"]))
            .replace("{{DESCRIPTION}}", html.escape(recipe.get("description", "")))
            .replace("{{RECIPE_JSON}}", embed_json(page_data))
        )
        write_if_changed(SITE_DIR / "recipes" / (slug + ".html"), page)

        index.append(
            {
                "slug": slug,
                "title": recipe["title"],
                "description": recipe.get("description", ""),
                "category": recipe.get("category", ""),
                "tags": recipe.get("tags", []),
                "yield": recipe["yield"],
                "photo": photo_urls[0] if photo_urls else None,
                "ingredients": sorted({ing["name"] for part in recipe["parts"] for ing in part["ingredients"]}),
            }
        )

    slugs = {recipe["slug"] for recipe in recipes}
    for stale in (SITE_DIR / "recipes").glob("*.html"):
        if stale.stem not in slugs:
            stale.unlink()
    if (SITE_DIR / "photos").is_dir():
        for stale in (SITE_DIR / "photos").iterdir():
            if stale.is_dir() and stale.name not in slugs:
                shutil.rmtree(stale)

    index_template = (SRC_DIR / "index.html").read_text(encoding="utf-8")
    book = {"categories": categories, "recipes": index}
    write_if_changed(SITE_DIR / "index.html", index_template.replace("{{INDEX_JSON}}", embed_json(book)))
    write_if_changed(SITE_DIR / "add.html", (SRC_DIR / "add.html").read_text(encoding="utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--check", action="store_true", help="validate the recipes without writing the site")
    args = parser.parse_args()

    recipes, photos, failed = load_recipes()
    if failed:
        print("%d recipe(s) have errors; the site was not changed." % failed)
        return 1
    if args.check:
        print("%d recipe(s) are valid." % len(recipes))
        return 0
    build(recipes, photos)
    print("Built %d recipe(s): %s" % (len(recipes), SITE_DIR / "index.html"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
