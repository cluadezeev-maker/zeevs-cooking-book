// Renders the contents page as a site map (chapter > recipe > what is on its page)
// and filters it as the user types.
(function () {
  'use strict';

  const { yieldLabel } = window.Cookbook;
  const book = JSON.parse(document.getElementById('index-data').textContent);
  const recipes = book.recipes;
  const list = document.getElementById('list');
  const chapters = document.getElementById('chapters');
  const count = document.getElementById('count');
  const search = document.getElementById('search');
  const NO_CATEGORY = 'ללא קטגוריה';
  // With more matches than this, each recipe's sub-list starts collapsed.
  const OPEN_MAPS_LIMIT = 8;

  function h(tag, props, children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([key, value]) => {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value);
    });
    (children || []).forEach((child) => child && node.appendChild(child));
    return node;
  }

  // Lowercases and strips Hebrew vowel marks so "מָרָק" matches "מרק".
  function normalize(text) {
    return text.toLowerCase().replace(/[֑-ׇ]/g, '');
  }

  recipes.forEach((recipe) => {
    recipe.haystack = normalize(
      [recipe.title, recipe.description, recipe.category].concat(recipe.tags, recipe.ingredients).filter(Boolean).join(' ')
    );
  });

  function recipeCount(n) {
    return n === 1 ? 'מתכון אחד' : n + ' מתכונים';
  }

  // Chapters listed in book.json come first, in that order; the rest follow alphabetically.
  function categoryOrder(found) {
    const listed = book.categories.filter((name) => name !== NO_CATEGORY);
    const extra = found
      .filter((name) => !listed.includes(name) && name !== NO_CATEGORY)
      .sort((a, b) => a.localeCompare(b, 'he'));
    return listed.concat(extra, found.includes(NO_CATEGORY) ? [NO_CATEGORY] : []);
  }

  function renderMap(recipe, open) {
    const page = 'recipes/' + recipe.slug + '.html';
    const entry = (hash, text, note, children) =>
      h('li', null, [
        h('a', { href: page + '#' + hash, text }),
        note ? h('span', { class: 'map-note', text: ' ' + note }) : null,
        children || null,
      ]);

    const total = recipe.parts.reduce((sum, part) => sum + part.count, 0);
    const parts =
      recipe.parts.length > 1
        ? h('ul', null, recipe.parts.map((part) => entry('part-' + part.id, part.title, '(' + part.count + ')')))
        : null;
    const steps = h(
      'ol',
      { class: 'map-steps' },
      recipe.steps.map((step) => entry('step-' + step.id, step.title))
    );

    const items = [
      entry('ingredients', 'מצרכים', '(' + total + ')', parts),
      entry('steps', 'אופן ההכנה', '(' + recipe.steps.length + ' שלבים)', steps),
    ];
    if (recipe.photo_count) items.push(entry('photos', 'תמונות', '(' + recipe.photo_count + ')'));
    if (recipe.has_tips) items.push(entry('tips', 'טיפים ושינויים'));
    const waiting = recipe.open_notes === 1 ? '(הערה אחת ממתינה)' : recipe.open_notes ? '(' + recipe.open_notes + ' ממתינות)' : '';
    items.push(entry('cook-notes', 'הערות מהבישול', waiting));

    const details = h('details', { class: 'map' }, [
      h('summary', { text: 'מה יש בעמוד, גרסה ' + recipe.version }),
      h('ul', { class: 'map-tree' }, items),
    ]);
    details.open = open;
    return details;
  }

  function renderRecipe(recipe, open) {
    const text = h('div', { class: 'row-text' }, [h('h3', { text: recipe.title })]);
    if (recipe.description) text.appendChild(h('p', { class: 'row-desc', text: recipe.description }));
    const amount = recipe.yield.amount;
    text.appendChild(
      h('p', { class: 'row-meta', text: [amount + ' ' + yieldLabel(recipe.yield, amount)].concat(recipe.tags).join(', ') })
    );
    const link = h('a', { class: 'row', href: 'recipes/' + recipe.slug + '.html' }, [text]);
    if (recipe.photo) link.appendChild(h('img', { class: 'row-photo', src: recipe.photo, alt: '', loading: 'lazy' }));
    return h('li', { class: 'recipe' }, [link, renderMap(recipe, open)]);
  }

  function render() {
    const terms = normalize(search.value).split(/\s+/).filter(Boolean);
    const searching = terms.length > 0;
    const matches = recipes.filter((recipe) => terms.every((term) => recipe.haystack.includes(term)));
    const open = matches.length <= OPEN_MAPS_LIMIT;

    const groups = new Map();
    matches.forEach((recipe) => {
      const category = recipe.category || NO_CATEGORY;
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push(recipe);
    });

    // Empty chapters from book.json are shown only when not searching.
    const names = categoryOrder(Array.from(groups.keys())).filter((name) => groups.has(name) || !searching);

    list.replaceChildren();
    chapters.replaceChildren();
    names.forEach((name, index) => {
      const inChapter = (groups.get(name) || []).sort((a, b) => a.title.localeCompare(b.title, 'he'));
      const id = 'chapter-' + index;
      const section = h('section', { class: 'category', id }, [
        h('h2', null, [
          document.createTextNode(name),
          h('span', { class: 'chapter-count', text: inChapter.length ? ' ' + inChapter.length : '' }),
        ]),
      ]);
      if (inChapter.length) {
        section.appendChild(h('ul', { class: 'rows' }, inChapter.map((recipe) => renderRecipe(recipe, open))));
      } else {
        section.appendChild(h('p', { class: 'chapter-empty', text: 'עדיין אין מתכונים בפרק הזה.' }));
      }
      list.appendChild(section);
      chapters.appendChild(
        h('li', { class: inChapter.length ? '' : 'is-empty' }, [
          h('a', { href: '#' + id, text: name }),
          h('span', { class: 'map-note', text: ' ' + inChapter.length }),
        ])
      );
    });
    chapters.parentNode.hidden = names.length < 2;

    if (!recipes.length) {
      count.textContent = 'אין עדיין מתכונים בספר.';
    } else if (!matches.length) {
      count.textContent = 'אין מתכון שמתאים לחיפוש הזה. אפשר לבקש מ-Claude למצוא אחד ברשת.';
    } else if (searching) {
      count.textContent = matches.length + ' מתוך ' + recipeCount(recipes.length);
    } else {
      count.textContent = recipeCount(recipes.length);
    }
  }

  search.addEventListener('input', render);
  render();
})();
