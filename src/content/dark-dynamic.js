// Filmweb część interfejsu (panel ocen, filtry, profil) styluje przez CSS-in-JS:
// klasy mają losowe nazwy, a reguły powstają w przeglądarce, więc nie da się ich
// przygotować zawczasu. Tu czytamy takie arkusze i dopisujemy ciemne odpowiedniki.
import {
  darkDeclarations,
  prefixSelector,
  softDeclarations,
  softSelector,
  splitSelectors,
} from '../lib/dark-rules.js';

const OUT_ID = 'fwe-dark-dynamic';
let enabled = false;
let out = null;
let sizes = new WeakMap(); // arkusz -> liczba reguł przy ostatnim przejściu
let seen = new Set(); // cssText reguł już przerobionych
let poll = null;

/** Zwraca listę reguł CSS (0–2) nadpisujących daną regułę w trybie ciemnym. */
function convert(rule) {
  if (rule instanceof CSSStyleRule) {
    const entries = [];
    for (const prop of rule.style) {
      entries.push([
        prop,
        rule.style.getPropertyValue(prop).trim(),
        rule.style.getPropertyPriority(prop) === 'important',
      ]);
    }
    const selectors = splitSelectors(rule.selectorText);
    const decls = darkDeclarations(entries);
    const soft = softDeclarations(entries);
    const softSelectors = soft.length ? selectors.map(softSelector).filter(Boolean) : [];
    const rules = [];
    if (decls.length) rules.push(`${selectors.map(prefixSelector).join(',')}{${decls.join(';')}}`);
    if (softSelectors.length) rules.push(`${softSelectors.join(',')}{${soft.join(';')}}`);
    return rules;
  }
  if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule) {
    if (rule instanceof CSSMediaRule && /\bprint\b/.test(rule.conditionText)) return [];
    const inner = [...rule.cssRules].flatMap(convert);
    if (!inner.length) return [];
    const at = rule instanceof CSSMediaRule ? '@media' : '@supports';
    return [`${at} ${rule.conditionText}{${inner.join('')}}`];
  }
  return [];
}

function output() {
  if (!out || !out.isConnected) {
    out = document.createElement('style');
    out.id = OUT_ID;
    (document.head || document.documentElement).append(out);
    sizes = new WeakMap();
    seen = new Set();
  }
  return out.sheet;
}

export function scanDynamicStyles() {
  if (!enabled) return;
  const target = output();
  for (const sheet of document.styleSheets) {
    const owner = sheet.ownerNode;
    if (!(owner instanceof HTMLStyleElement) || owner.id === OUT_ID) continue;
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (sizes.get(sheet) === rules.length) continue;
    sizes.set(sheet, rules.length);
    // CSS-in-JS wstawia reguły także w środek arkusza, więc nie wystarczy pamiętać
    // pozycji — rozpoznajemy przerobione reguły po treści.
    for (const rule of rules) {
      const text = rule.cssText;
      if (seen.has(text)) continue;
      seen.add(text);
      try {
        for (const css of convert(rule)) target.insertRule(css, target.cssRules.length);
      } catch {
        /* selektor nieobsługiwany przez przeglądarkę — pomijamy regułę */
      }
    }
  }
}

export function setDynamicDarkEnabled(value) {
  enabled = value;
  clearInterval(poll);
  poll = null;
  if (!enabled) return;
  scanDynamicStyles();
  // Dopisanie reguły do arkusza nie zmienia DOM, więc sam MutationObserver nie wystarcza.
  // Sprawdzenie to tylko porównanie liczby reguł, więc tani interwał jest w porządku.
  poll = setInterval(() => {
    if (!document.hidden) scanDynamicStyles();
  }, 1000);
}
