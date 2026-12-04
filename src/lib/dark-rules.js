// Wspólna logika generatora (scripts/gen-dark.mjs) i przeliczania stylów w locie
// (src/content/dark-dynamic.js): które deklaracje przepisać i jak.
import { mapBackground, mapBorder, mapShadow, mapText, rewriteColors } from './dark-colors.js';

export const DARK_PREFIX = 'html.fwe-dark';

const TEXT_PROPS =
  /^(color|fill|stroke|caret-color|text-decoration(-color)?|-webkit-text-fill-color|-webkit-text-stroke(-color)?)$/;
const BG_PROPS = /^background(-color|-image)?$/;
const BORDER_PROPS =
  /^(border|outline|column-rule)(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?$/;
const SHADOW_PROPS = /^(box-shadow|text-shadow)$/;

function mapperFor(prop) {
  if (prop.startsWith('--')) {
    if (/shadow|z-index|size|width|height|display|spacing|margin|padding/.test(prop)) return null;
    if (/background|bg/.test(prop)) return mapBackground;
    if (/border/.test(prop)) return mapBorder;
    return mapText;
  }
  if (BG_PROPS.test(prop)) return mapBackground;
  if (TEXT_PROPS.test(prop)) return mapText;
  if (BORDER_PROPS.test(prop)) return mapBorder;
  if (SHADOW_PROPS.test(prop)) return mapShadow;
  return null;
}

const INK = '--fwe-ink';
const BLACK = '#111';

/** Jednolity kolor tła ustawiany przez regułę (bez gradientów) albo null. */
function solidBackground(entries) {
  let found = null;
  for (const [prop, value] of entries) {
    if ((prop !== 'background' && prop !== 'background-color') || !value || /gradient/i.test(value)) continue;
    let first = null;
    rewriteColors(value, (color) => {
      first ??= color;
      return color;
    });
    if (first && first.a > 0.5) found = first;
  }
  return found;
}

/** Żółty marki Filmwebu i jego odcienie (#ffc200, #ffd900, #e7a90f…). */
export const isYellow = (c) => c.a > 0.5 && c.h >= 36 && c.h <= 60 && c.s >= 0.7 && c.l >= 0.4 && c.l <= 0.68;

/**
 * Deklaracje nadpisujące dla trybu ciemnego (tylko to, co się zmienia).
 *
 * Tekst na żółtym tle ma zostać czarny, także gdy jego kolor ustawia inna reguła
 * (np. potomek żółtego dymka). Dlatego rozjaśniony tekst zapisujemy jako
 * `var(--fwe-ink, <jasny>)`: żółte tło ustawia --fwe-ink na czerń (dziedziczy się
 * w dół), a każde inne jednolite tło zeruje ją, przywracając jasny tekst.
 *
 * @param {Array<[prop: string, value: string, important: boolean]>} entries deklaracje jednej reguły
 * @returns {string[]}
 */
export function darkDeclarations(entries) {
  const bg = solidBackground(entries);
  const yellow = Boolean(bg && isYellow(bg));
  // Inne tło, które zostaje jasne (np. zielony przycisk): tekst zostawiamy bez zmian.
  const keepsBright = !yellow && bg ? mapBackground(bg).l > 0.45 : false;
  const out = [];
  for (const [prop, value, important] of entries) {
    if (!value) continue;
    const mapper = mapperFor(prop);
    if (!mapper) continue;
    const custom = prop.startsWith('--');
    const isText = mapper === mapText && !custom;
    if (isText && (yellow || keepsBright)) continue;
    const mapped = rewriteColors(value, mapper);
    if (mapped === value) continue;
    const css = isText && !/\s/.test(mapped.trim()) ? `var(${INK},${mapped})` : mapped;
    out.push(`${prop}:${css}${important ? '!important' : ''}`);
  }
  if (yellow) {
    out.push(`color:${BLACK}!important`, `${INK}:${BLACK}`, `--main-text-color:${BLACK}`, '--secondary-text-color:#333');
  } else if (bg) {
    out.push(`${INK}:initial`);
  }
  return out;
}

/**
 * Deklaracje „miękkie” — dla reguły, która przyciemnia jasne tło, ale sama nie ustawia
 * koloru tekstu. W jasnym motywie taki element dziedziczył ciemny tekst; po przyciemnieniu
 * tła odziedziczony kolor mógłby być nieczytelny (np. czarny z żółtego dymka), więc
 * podajemy jasny. Wywołujący używa softSelector(), żeby nie przebić kolorów serwisu.
 */
export function softDeclarations(entries) {
  const bg = solidBackground(entries);
  if (!bg || isYellow(bg) || mapBackground(bg) === bg) return [];
  const setsText = entries.some(([prop, value]) => value && !prop.startsWith('--') && mapperFor(prop) === mapText);
  return setsText ? [] : ['color:#d8d8d8'];
}

/** Selektor o specyficzności oryginału (prefiks w :where() nic do niej nie dodaje). */
export function softSelector(selector) {
  const s = selector.trim();
  return /^(html(?![\w-])|:root)/.test(s) ? null : `:where(${DARK_PREFIX}) ${s}`;
}

/** Dzieli listę selektorów po przecinkach, pomijając te w nawiasach (:is(a, b), [x="a,b"]). */
export function splitSelectors(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

export function prefixSelector(selector) {
  const s = selector.trim();
  if (/^html(?![\w-])/.test(s)) return DARK_PREFIX + s.slice(4);
  if (s.startsWith(':root')) return DARK_PREFIX + s.slice(5);
  return `${DARK_PREFIX} ${s}`;
}
