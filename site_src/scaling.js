// Amount scaling and formatting shared by every recipe page.
// No DOM code here, so a future website or app can reuse this file as is.
(function (global) {
  'use strict';

  const GRAM = 'גרם';
  const KILO = 'ק"ג';
  const PLACEHOLDER = /\{([^{}\s]+)\}/g;

  // TODO(Zeev): decide how scaled gram amounts are rounded for display.
  // Receives the exact scaled weight in grams and returns the weight to show.
  // Current behaviour: one decimal place at every size (so 7.5 x 1.5 shows 11.3).
  function roundGrams(grams) {
    return Math.round(grams * 10) / 10;
  }

  function formatNumber(n) {
    return String(Math.round(n * 100) / 100);
  }

  // Countable ingredients (no unit) are rounded to a whole item, never below 1.
  // `exact` carries the true scaled number when rounding changed it.
  function scaleIngredient(ing, factor) {
    const exact = ing.amount * factor;
    if (!ing.unit) {
      const count = Math.max(1, Math.round(exact));
      return {
        amount: String(count),
        unit: '',
        name: count === 1 ? ing.name : ing.name_plural || ing.name,
        exact: Math.abs(count - exact) > 0.005 ? formatNumber(exact) : null,
      };
    }
    const grams = roundGrams(ing.unit === 'kg' ? exact * 1000 : exact);
    const inKilos = grams >= 1000;
    return {
      amount: formatNumber(inKilos ? grams / 1000 : grams),
      unit: inKilos ? KILO : GRAM,
      name: ing.name,
      exact: null,
    };
  }

  // Splits step text into plain text and {id} ingredient references.
  function splitContent(content) {
    const tokens = [];
    let last = 0;
    content.replace(PLACEHOLDER, (match, id, offset) => {
      if (offset > last) tokens.push({ text: content.slice(last, offset) });
      tokens.push({ id });
      last = offset + match.length;
      return match;
    });
    if (last < content.length) tokens.push({ text: content.slice(last) });
    return tokens;
  }

  function formatDuration(totalSeconds) {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hours ? hours + ':' + pad(minutes) + ':' + pad(seconds) : minutes + ':' + pad(seconds);
  }

  function yieldLabel(recipeYield, amount) {
    if (recipeYield.type === 'units') {
      return amount === 1 ? recipeYield.unit_singular : recipeYield.unit_plural;
    }
    return amount === 1 ? 'מנה' : 'מנות';
  }

  const api = { roundGrams, formatNumber, scaleIngredient, splitContent, formatDuration, yieldLabel };
  global.Cookbook = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
