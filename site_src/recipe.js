// Renders one recipe page from the JSON that tools/build.py embeds in it.
(function () {
  'use strict';

  const { scaleIngredient, splitContent, formatDuration, yieldLabel } = window.Cookbook;
  const recipe = JSON.parse(document.getElementById('recipe-data').textContent);
  const root = document.getElementById('recipe');
  const base = recipe.yield.amount;
  let chosen = base;

  const ingredients = new Map();
  recipe.parts.forEach((part) => part.ingredients.forEach((ing) => ingredients.set(ing.id, ing)));

  // Every node that shows an amount registers here so a yield change can refresh it.
  const amountSlots = [];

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

  function formatDate(iso) {
    const [year, month, day] = iso.split('-').map(Number);
    return day + '.' + month + '.' + year;
  }

  function readStore(key) {
    try {
      return localStorage.getItem(key) || '';
    } catch (e) {
      return '';
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  // ---- amounts ----

  function amountSlot(ing, inline) {
    const slot = h('span', { class: inline ? 'qty' : 'qty-row' });
    amountSlots.push({ slot, ing, inline });
    return slot;
  }

  function fillSlot({ slot, ing, inline }) {
    const scaled = scaleIngredient(ing, chosen / base);
    const amt = h('span', { class: 'amt', text: scaled.unit ? scaled.amount + ' ' + scaled.unit : scaled.amount });
    if (scaled.exact) {
      amt.classList.add('approx');
      amt.tabIndex = 0;
      amt.dataset.exact = 'הכמות המדויקת: ' + scaled.exact;
    }
    if (inline) {
      slot.replaceChildren(amt, document.createTextNode(' ' + scaled.name));
      return;
    }
    const text = h('span', { class: 'ing-text' }, [h('span', { class: 'ing-name', text: scaled.name })]);
    if (ing.prep) text.appendChild(h('span', { class: 'prep', text: ', ' + ing.prep }));
    slot.replaceChildren(amt, text);
  }

  // ---- header and yield ----

  function renderHead() {
    const head = h('header', { class: 'recipe-head' }, [
      h('a', { class: 'back no-print', href: '../index.html', text: 'כל המתכונים' }),
      h('h1', { text: recipe.title }),
    ]);
    if (recipe.description) head.appendChild(h('p', { class: 'lede', text: recipe.description }));
    const labels = [recipe.category].concat(recipe.tags || []).filter(Boolean);
    if (labels.length) {
      head.appendChild(h('ul', { class: 'tags' }, labels.map((label) => h('li', { text: label }))));
    }
    return head;
  }

  function renderYield() {
    const input = h('input', {
      type: 'number',
      class: 'yield-input',
      min: '0.25',
      step: 'any',
      inputmode: 'decimal',
      'aria-label': 'כמות',
    });
    const unit = h('span', { class: 'yield-unit' });
    const reset = h('button', { type: 'button', class: 'yield-reset no-print', text: 'חזרה לכמות המקורית' });
    const less = h('button', { type: 'button', class: 'yield-step no-print', text: '−', 'aria-label': 'פחות' });
    const more = h('button', { type: 'button', class: 'yield-step no-print', text: '+', 'aria-label': 'יותר' });

    const setChosen = (value) => {
      if (Number.isFinite(value) && value > 0) chosen = value;
      input.value = String(chosen);
      unit.textContent = yieldLabel(recipe.yield, chosen);
      reset.hidden = chosen === base;
      amountSlots.forEach(fillSlot);
    };
    less.addEventListener('click', () => setChosen(Math.max(1, Math.ceil(chosen) - 1)));
    more.addEventListener('click', () => setChosen(Math.floor(chosen) + 1));
    input.addEventListener('change', () => setChosen(parseFloat(input.value)));
    reset.addEventListener('click', () => setChosen(base));

    const bar = h('div', { class: 'yield' }, [
      h('span', { class: 'yield-label', text: 'כמות' }),
      h('div', { class: 'yield-control' }, [less, input, more]),
      unit,
      reset,
    ]);
    return { bar, refresh: () => setChosen(chosen) };
  }

  // ---- ingredients ----

  function renderIngredients() {
    const grid = h('div', { class: 'parts' });
    recipe.parts.forEach((part) => {
      const list = h('ul', { class: 'ing-list' });
      part.ingredients.forEach((ing) => {
        list.appendChild(
          h('li', null, [
            h('label', { class: 'ing' }, [h('input', { type: 'checkbox', class: 'ing-check' }), amountSlot(ing, false)]),
          ])
        );
      });
      grid.appendChild(h('div', { class: 'part', id: 'part-' + part.id }, [h('h3', { text: part.title }), list]));
    });
    return h('section', { class: 'ingredients', id: 'ingredients' }, [h('h2', { text: 'מצרכים' }), grid]);
  }

  // ---- steps and timers ----

  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.35, 0.7].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.value = 0.2;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.2);
      });
    } catch (e) {
      // No audio available; the timer button still switches to "הזמן תם".
    }
  }

  function renderTimer(step) {
    const total = step.timer_seconds;
    let remaining = total;
    let endsAt = null;
    let tick = null;
    const button = h('button', { type: 'button', class: 'timer' });
    const reset = h('button', { type: 'button', class: 'timer-reset', text: 'איפוס' });

    const paint = () => {
      const running = tick !== null;
      const done = remaining <= 0;
      const verb = running ? 'השהיה' : remaining < total ? 'המשך' : 'טיימר';
      button.replaceChildren(
        document.createTextNode(done ? 'הזמן תם' : verb + ' '),
        done ? document.createTextNode('') : h('span', { class: 'timer-time', text: formatDuration(remaining) })
      );
      button.classList.toggle('running', running);
      button.classList.toggle('done', done);
      reset.hidden = remaining === total && !running;
    };
    const stop = () => {
      clearInterval(tick);
      tick = null;
    };
    const update = () => {
      remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      if (remaining === 0) {
        stop();
        beep();
      }
      paint();
    };
    button.addEventListener('click', () => {
      if (remaining <= 0) {
        remaining = total;
      } else if (tick) {
        stop();
      } else {
        endsAt = Date.now() + remaining * 1000;
        tick = setInterval(update, 250);
      }
      paint();
    });
    reset.addEventListener('click', () => {
      stop();
      remaining = total;
      paint();
    });
    paint();
    return h('div', { class: 'timer-row no-print' }, [button, reset]);
  }

  function renderStep(step, number) {
    const text = h('p', { class: 'step-text' });
    splitContent(step.content).forEach((token) => {
      const ing = token.id && ingredients.get(token.id);
      if (ing) text.appendChild(amountSlot(ing, true));
      else text.appendChild(document.createTextNode(token.id ? '{' + token.id + '}' : token.text));
    });
    const body = h('div', { class: 'step-body' }, [h('h4', { text: step.title }), text]);
    if (step.timer_seconds) body.appendChild(renderTimer(step));
    return h('li', { class: 'step', id: 'step-' + step.id }, [
      h('span', { class: 'step-num', 'aria-hidden': 'true', text: String(number) }),
      body,
    ]);
  }

  function renderSteps() {
    const section = h('section', { class: 'steps', id: 'steps' }, [h('h2', { text: 'אופן ההכנה' })]);
    const partTitles = new Map(recipe.parts.map((part) => [part.id, part.title]));
    let list = null;
    let lastPart;
    recipe.steps.forEach((step, index) => {
      if (!list || step.part !== lastPart) {
        if (recipe.parts.length > 1 && partTitles.has(step.part)) {
          section.appendChild(h('h3', { class: 'steps-part', text: partTitles.get(step.part) }));
        }
        list = h('ol', { class: 'step-list', start: String(index + 1) });
        section.appendChild(list);
        lastPart = step.part;
      }
      list.appendChild(renderStep(step, index + 1));
    });
    return section;
  }

  // ---- photos, tips, notes, history ----

  function renderPhotos() {
    const photos = recipe.photos || [];
    if (!photos.length) return null;
    const figures = photos.map((src, index) =>
      h('a', { class: 'photo', href: src, target: '_blank', rel: 'noopener' }, [
        h('img', { src, alt: recipe.title + ', תמונה ' + (index + 1), loading: 'lazy' }),
      ])
    );
    return h('section', { class: 'photos no-print', id: 'photos' }, [
      h('h2', { text: 'תמונות' }),
      h('div', { class: 'photo-grid photo-count-' + photos.length }, figures),
    ]);
  }

  function renderTips() {
    if (!recipe.notes) return null;
    const paragraphs = recipe.notes.split(/\n+/).map((line) => h('p', { text: line }));
    return h('section', { class: 'tips', id: 'tips' }, [h('h2', { text: 'טיפים ושינויים' })].concat(paragraphs));
  }

  function logStatus(entry) {
    if (entry.status === 'applied') return 'שולבה בגרסה ' + entry.applied_in_version;
    if (entry.status === 'dismissed') return 'לא שולבה';
    return 'ממתינה לעדכון המתכון';
  }

  function renderCookNotes() {
    const section = h('section', { class: 'cook-notes no-print', id: 'cook-notes' }, [h('h2', { text: 'הערות מהבישול' })]);
    const log = recipe.cook_log || [];
    if (log.length) {
      section.appendChild(
        h(
          'ul',
          { class: 'log' },
          log.map((entry) =>
            h('li', { class: 'log-entry log-' + entry.status }, [
              h('p', { class: 'log-text', text: entry.text }),
              h('p', {
                class: 'log-meta',
                text: formatDate(entry.date) + ', גרסה ' + entry.version + ', ' + logStatus(entry),
              }),
            ])
          )
        )
      );
    }

    const key = 'cookbook:notes:' + recipe.slug;
    const endpoint = recipe.notes_endpoint;
    const help = h('p', {
      class: 'notes-help',
      text: 'כותבים כאן בזמן הבישול. ההערות נשמרות רק בדפדפן הזה. כדי לעדכן את המתכון לפיהן, מעתיקים אותן ושולחים ל-Claude.',
    });
    const draft = h('textarea', {
      class: 'notes-draft',
      rows: '4',
      maxlength: '1000',
      'aria-label': 'הערות חדשות',
      placeholder: 'למשל: יצא מלוח מדי. הפטריות היו צריכות עוד 5 דקות.',
    });
    draft.value = readStore(key);
    const status = h('span', { class: 'notes-status', role: 'status' });
    draft.addEventListener('input', () => {
      status.textContent = writeStore(key, draft.value) ? '' : 'הדפדפן לא שומר את ההערות. מעתיקים אותן לפני שסוגרים את הדף.';
    });
    const name = h('input', {
      class: 'notes-name',
      type: 'text',
      maxlength: '40',
      'aria-label': 'שם (לא חובה)',
      placeholder: 'שם (לא חובה)',
      autocomplete: 'off',
    });
    name.hidden = true;
    // Never shown to people. Automated form-fillers tend to fill it, and the notes service drops those.
    const trap = h('input', { class: 'visually-hidden', type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });

    const problems = {
      links: 'אי אפשר לשלוח קישורים בהערה.',
      too_long: 'ההערה ארוכה מדי (עד 1000 תווים).',
      empty: 'אין עדיין הערה לשליחה.',
      rate: 'נשלחו הרבה הערות בזמן קצר. אפשר לנסות שוב בעוד שעה.',
      full: 'תיבת ההערות מלאה כרגע. אפשר לנסות שוב מאוחר יותר.',
      other: 'השליחה נכשלה. ההערה נשמרה במכשיר הזה, ואפשר לנסות שוב מאוחר יותר.',
    };
    const send = h('button', { type: 'button', class: 'btn', text: 'שליחת ההערה' });
    send.hidden = true;
    send.addEventListener('click', async () => {
      const text = draft.value.trim();
      if (!text) {
        status.textContent = problems.empty;
        return;
      }
      send.disabled = true;
      status.textContent = 'ההערה נשלחת.';
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({
            slug: recipe.slug,
            version: recipe.version,
            amount: chosen,
            name: name.value.trim(),
            text,
            website: trap.value,
          }),
        });
        const result = await response.json();
        if (result.ok) {
          draft.value = '';
          writeStore(key, '');
          status.textContent = 'ההערה נשלחה. היא תיבדק לפני שתשפיע על המתכון.';
        } else {
          status.textContent = problems[result.reason] || problems.other;
        }
      } catch (error) {
        status.textContent = problems.other;
      }
      send.disabled = false;
    });

    const copy = h('button', { type: 'button', class: 'btn', text: 'העתקת ההערות' });
    copy.addEventListener('click', async () => {
      if (!draft.value.trim()) {
        status.textContent = 'אין עדיין הערות להעתקה.';
        return;
      }
      const today = new Date();
      const text =
        'הערות בישול: ' + recipe.title + ' (גרסה ' + recipe.version + ', ' +
        today.getDate() + '.' + (today.getMonth() + 1) + '.' + today.getFullYear() +
        ', הכנתי ' + chosen + ' ' + yieldLabel(recipe.yield, chosen) + ')\n' + draft.value.trim();
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = 'ההערות הועתקו. מדביקים אותן בשיחה עם Claude.';
      } catch (e) {
        draft.select();
        status.textContent = 'ההעתקה נחסמה. הטקסט מסומן, מעתיקים אותו ידנית.';
      }
    });
    const clear = h('button', { type: 'button', class: 'btn btn-quiet', text: 'מחיקת ההערות' });
    clear.addEventListener('click', () => {
      draft.value = '';
      writeStore(key, '');
      status.textContent = 'ההערות נמחקו.';
    });

    // The notes service is not reachable from everywhere (and the home Mac can be off),
    // so the send button appears only once the service answers; otherwise copying remains.
    if (endpoint) {
      const signal = AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined;
      fetch(endpoint.replace(/\/note$/, '/ping'), { cache: 'no-store', signal })
        .then((response) => {
          if (!response.ok) return;
          send.hidden = false;
          name.hidden = false;
          copy.hidden = true;
          help.textContent =
            'כותבים כאן בזמן הבישול או אחריו ושולחים. ההערה מגיעה לבעל הספר, ומשפיעה על המתכון רק אחרי שהוא עובר עליה. בלי קישורים.';
        })
        .catch(() => {});
    }

    section.appendChild(help);
    section.appendChild(draft);
    section.appendChild(name);
    section.appendChild(trap);
    section.appendChild(h('div', { class: 'notes-actions' }, [send, copy, clear, status]));
    return section;
  }

  function renderFoot() {
    const foot = h('footer', { class: 'recipe-foot' });
    const history = recipe.history || [];
    if (history.length) {
      const items = history
        .slice()
        .reverse()
        .map((entry) => {
          const item = h('li', null, [
            h('strong', { text: 'גרסה ' + entry.version + ', ' + formatDate(entry.date) + ': ' }),
            document.createTextNode(entry.summary),
          ]);
          if (entry.changes && entry.changes.length) {
            item.appendChild(h('ul', null, entry.changes.map((change) => h('li', { text: change }))));
          }
          return item;
        });
      foot.appendChild(
        h('details', { class: 'history no-print' }, [
          h('summary', { text: 'היסטוריית גרסאות' }),
          h('ul', null, items),
        ])
      );
    }
    const meta = h('p', { class: 'foot-meta', text: 'גרסה ' + recipe.version });
    const source = recipe.source || {};
    if (source.name || /^https?:\/\//.test(source.url || '')) {
      meta.appendChild(document.createTextNode(', מקור: '));
      meta.appendChild(
        /^https?:\/\//.test(source.url || '')
          ? h('a', { href: source.url, target: '_blank', rel: 'noopener', text: source.name || source.url })
          : document.createTextNode(source.name || '')
      );
    }
    foot.appendChild(meta);
    return foot;
  }

  const yieldBar = renderYield();
  [
    renderHead(),
    yieldBar.bar,
    renderIngredients(),
    renderSteps(),
    renderPhotos(),
    renderTips(),
    renderCookNotes(),
    renderFoot(),
  ].forEach((section) => section && root.appendChild(section));
  yieldBar.refresh();

  // The page is built after load, so a link to a section (#step-s3) is followed by hand.
  const target = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (target) target.scrollIntoView();
})();
