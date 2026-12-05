// Renders the contents page (chapter > recipe title and description) and filters it as the user types.
(function () {
  'use strict';

  const book = JSON.parse(document.getElementById('index-data').textContent);
  const recipes = book.recipes;
  const list = document.getElementById('list');
  const chapters = document.getElementById('chapters');
  const count = document.getElementById('count');
  const search = document.getElementById('search');
  const NO_CATEGORY = 'ללא קטגוריה';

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

  // Tags and ingredients are not shown on this page but are still searchable.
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

  function renderRecipe(recipe) {
    const text = h('div', { class: 'row-text' }, [h('h3', { text: recipe.title })]);
    if (recipe.description) text.appendChild(h('p', { class: 'row-desc', text: recipe.description }));
    const link = h('a', { class: 'row', href: 'recipes/' + recipe.slug + '.html' }, [text]);
    if (recipe.photo) link.appendChild(h('img', { class: 'row-photo', src: recipe.photo, alt: '', loading: 'lazy' }));
    return h('li', null, [link]);
  }

  function render() {
    const terms = normalize(search.value).split(/\s+/).filter(Boolean);
    const searching = terms.length > 0;
    const matches = recipes.filter((recipe) => terms.every((term) => recipe.haystack.includes(term)));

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
      const section = h('section', { class: 'category', id }, [h('h2', { text: name })]);
      if (inChapter.length) {
        section.appendChild(h('ul', { class: 'rows' }, inChapter.map(renderRecipe)));
      } else {
        section.appendChild(h('p', { class: 'chapter-empty', text: 'עדיין אין מתכונים בפרק הזה.' }));
      }
      list.appendChild(section);
      chapters.appendChild(
        h('li', { class: inChapter.length ? '' : 'is-empty' }, [
          h('a', { href: '#' + id, text: name }),
          h('span', { class: 'chapter-count', text: ' ' + inChapter.length }),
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

  // On a device that stored the home receiver's address (see add.js), the add-recipe
  // button opens the form directly. Anything but a Tailscale https address is ignored.
  function pointAddButtonAtReceiver() {
    let receiver = null;
    try {
      receiver = localStorage.getItem('cookbook:receiver');
    } catch (error) {
      return;
    }
    if (receiver && /^https:\/\/[a-z0-9.-]+\.ts\.net$/.test(receiver)) {
      document.getElementById('add-recipe').href = receiver + '/add';
    }
  }

  search.addEventListener('input', render);
  render();
  pointAddButtonAtReceiver();
})();
