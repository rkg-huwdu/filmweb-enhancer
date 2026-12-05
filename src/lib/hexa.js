const ORIGIN = 'https://hexa.su';
const TYPES = new Set(['movie', 'tv']);
const validYear = (year) => Number.isInteger(year) && year >= 1800 && year <= 9999;
const validId = (id) => Number.isSafeInteger(id) && id > 0;

export function normalizeHexaTitle(value) {
  if (typeof value !== 'string') return '';
  const normalized = value
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/ł/g, 'l')
    .replace(/['’‘ʼ`]/gu, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(normalized) ? normalized : '';
}

function validDescriptor(descriptor) {
  if (!descriptor || !TYPES.has(descriptor.type)) return false;
  if (descriptor.year !== null && !validYear(descriptor.year)) return false;
  const { titles } = descriptor;
  return Array.isArray(titles) && titles.length > 0 && titles.length <= 3 &&
    new Set(titles).size === titles.length && titles.every((title) =>
      typeof title === 'string' && title.length <= 300 && title === title.trim() &&
      normalizeHexaTitle(title).length > 0,
    );
}

export function hexaTitle(preview) {
  const type = preview?.entityName === 'film' ? 'movie' :
    ['serial', 'tvshow'].includes(preview?.entityName) ? 'tv' : null;
  if (!type) return null;
  const titles = [...new Set(
    [preview.originalTitle?.title, preview.title?.title, preview.internationalTitle?.title]
      .filter((title) => typeof title === 'string')
      .map((title) => title.trim())
      .filter((title) => title.length <= 300 && normalizeHexaTitle(title)),
  )];
  if (!titles.length) return null;
  return { type, year: validYear(preview.year) ? preview.year : null, titles };
}

export function hexaSearchUrl(descriptor) {
  if (!validDescriptor(descriptor)) return null;
  const url = new URL('/search', ORIGIN);
  url.searchParams.set('q', descriptor.titles[0]);
  url.searchParams.set('type', descriptor.type);
  return url.href;
}

export function hexaTitleUrl(type, id) {
  if (!TYPES.has(type) || !validId(id)) return null;
  return `${ORIGIN}/${type === 'movie' ? 'watch/movie' : 'details/tv'}/${id}`;
}

function dateYear(value) {
  if (typeof value !== 'string') return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return null;
  const [year, month, day] = parts.slice(1).map(Number);
  if (!validYear(year) || month < 1 || month > 12 || day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return year;
}

export function matchHexaResults(descriptor, results) {
  if (!validDescriptor(descriptor) || descriptor.year === null || !Array.isArray(results)) {
    return { status: 'none' };
  }
  const aliases = new Set(descriptor.titles.map(normalizeHexaTitle));
  const matches = new Set();
  for (const result of results) {
    if (!result || !validId(result.id)) continue;
    if (Object.hasOwn(result, 'media_type') && result.media_type !== descriptor.type) continue;
    const movie = descriptor.type === 'movie';
    if (dateYear(movie ? result.release_date : result.first_air_date) !== descriptor.year) continue;
    const titles = movie ? [result.title, result.original_title] : [result.name, result.original_name];
    if (!titles.some((title) => aliases.has(normalizeHexaTitle(title)))) continue;
    matches.add(result.id);
    if (matches.size > 1) return { status: 'ambiguous' };
  }
  if (!matches.size) return { status: 'none' };
  const [id] = matches;
  return { status: 'matched', id, url: hexaTitleUrl(descriptor.type, id) };
}
