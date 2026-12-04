// Przeliczanie kolorów jasnego motywu na ciemny. Kolor: { h, s, l, a } (0..1, h w stopniach).

const NAMED = { white: '#fff', black: '#000' };
const COLOR_RE =
  /#[0-9a-f]{3,8}\b|rgba?\([^()]*\)|(?<![\w-])(?:white|black)(?![\w-])|^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/gi;

function rgbToHsl(r, g, b, a = 1) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s, l, a };
}

function hslToRgb({ h, s, l }) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

export function parseColor(token) {
  let text = token.trim().toLowerCase();
  text = NAMED[text] || text;
  if (text.startsWith('#')) {
    let hex = text.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((ch) => ch + ch).join('');
    if (hex.length !== 6 && hex.length !== 8) return null;
    const n = (i) => parseInt(hex.slice(i, i + 2), 16);
    return rgbToHsl(n(0), n(2), n(4), hex.length === 8 ? n(6) / 255 : 1);
  }
  const parts = text.replace(/^rgba?\(|\)$/g, '').split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.slice(0, 3).some((p) => !/^[\d.]+%?$/.test(p))) return null;
  const channel = (p) => (p.endsWith('%') ? (parseFloat(p) / 100) * 255 : parseFloat(p));
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
  if (Number.isNaN(alpha)) return null;
  return rgbToHsl(channel(parts[0]), channel(parts[1]), channel(parts[2]), alpha);
}

export function formatColor(color, asTriplet = false) {
  const [r, g, b] = hslToRgb(color);
  if (asTriplet) return `${r}, ${g}, ${b}`;
  if (color.a >= 1) return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  return `rgba(${r},${g},${b},${Math.round(color.a * 1000) / 1000})`;
}

const GRAY = 0.3;

export function mapBackground(c) {
  if (c.a === 0) return c;
  if (c.s < GRAY) return c.l > 0.5 ? { ...c, l: 0.09 + (1 - c.l) * 0.8 } : c;
  return c.l > 0.8 ? { ...c, l: 0.18, s: Math.min(c.s, 0.4) } : c;
}

export function mapText(c) {
  if (c.a === 0) return c;
  if (c.s < GRAY) return c.l < 0.5 ? { ...c, l: 0.93 - c.l * 0.6 } : c;
  return c.l < 0.4 ? { ...c, l: 0.68 } : c;
}

export function mapBorder(c) {
  if (c.a === 0 || c.s >= GRAY) return c;
  if (c.l > 0.6) return { ...c, l: 0.2 + (1 - c.l) * 0.5 };
  if (c.l < 0.3) return c.a < 1 ? { ...c, l: 1 } : { ...c, l: 0.55 };
  return c;
}

/** Cienie zostają czarne; zamieniamy tylko jasne „linie” rysowane cieniem. */
export function mapShadow(c) {
  return c.s < GRAY && c.l > 0.6 ? mapBorder(c) : c;
}

/** Podmienia kolory w wartości CSS, nie dotykając adresów url(). */
export function rewriteColors(value, mapper) {
  return value
    .split(/(url\([^)]*\))/)
    .map((part) => {
      if (part.startsWith('url(')) return part;
      return part.replace(COLOR_RE, (token) => {
        const color = parseColor(token);
        if (!color) return token;
        const mapped = mapper(color);
        if (mapped === color) return token;
        return formatColor(mapped, /^\s*\d/.test(token));
      });
    })
    .join('');
}
