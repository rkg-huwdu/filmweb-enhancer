// Przygotowanie danych do karty filmu (bez DOM — testowalne w Node).
import { formatMinutes } from './duration.js';

const LOGO_BASE = 'https://fwcdn.pl/vodp';

export function formatRating(rate) {
  const value = Number(rate);
  return Number.isFinite(value) && value > 0 ? value.toFixed(1).replace('.', ',') : null;
}

/** 989432 -> "989 tys.", 1100000 -> "1,1 mln". */
export function formatCount(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= 1e6) return `${(Math.round(n / 1e5) / 10).toString().replace('.', ',')} mln`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} tys.`;
  return String(n);
}

const formatPrice = (grosze) => `${(grosze / 100).toFixed(2).replace('.', ',')} zł`;

/** Opis warunków dostępu u jednego dostawcy, np. "wypożyczenie 9,90 zł · zakup 39,90 zł". */
export function accessLabel(payments) {
  if (!Array.isArray(payments) || payments.length === 0) return 'w abonamencie';
  const parts = [];
  if (payments.some((p) => p.free)) parts.push('za darmo');
  if (payments.some((p) => p.subscription)) parts.push('w abonamencie');
  const cheapest = (kind) => {
    const prices = payments.filter((p) => p[kind] && p.price > 0).map((p) => p.price);
    return prices.length ? Math.min(...prices) : null;
  };
  const rent = cheapest('rent');
  const buy = cheapest('buy');
  if (rent !== null) parts.push(`wypożyczenie ${formatPrice(rent)}`);
  if (buy !== null) parts.push(`zakup ${formatPrice(buy)}`);
  return parts.join(' · ') || 'dostępne';
}

function safeLink(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Łączy oferty tytułu z listą dostawców. Jedna pozycja na dostawcę, tylko oferty
 * aktualne; najpierw abonament / za darmo, potem płatne, w kolejności serwisu.
 */
export function summarizeVod(offers, providers, now = Date.now()) {
  const byId = new Map((providers || []).map((provider) => [provider.id, provider]));
  const seen = new Map();
  for (const offer of offers || []) {
    const provider = byId.get(offer.vodProvider);
    if (!provider || seen.has(provider.id)) continue;
    if (offer.start && Date.parse(offer.start) > now) continue;
    if (offer.end && Date.parse(offer.end) < now) continue;
    const label = accessLabel(offer.payments);
    seen.set(provider.id, {
      id: provider.id,
      name: provider.displayName || provider.name,
      logo: providerLogo(provider),
      link: safeLink(offer.link),
      label,
      included: /abonamencie|za darmo/.test(label),
      order: provider.order ?? 999,
    });
  }
  return [...seen.values()].sort((a, b) => Number(b.included) - Number(a.included) || a.order - b.order);
}

/** ID dostawców, u których tytuł jest dziś dostępny (do znacznika na plakacie). */
export function currentProviderIds(offers, now = Date.now()) {
  const ids = [];
  for (const offer of Array.isArray(offers) ? offers : []) {
    if (!Number.isSafeInteger(offer?.vodProvider) || ids.includes(offer.vodProvider)) continue;
    if (offer.start && Date.parse(offer.start) > now) continue;
    if (offer.end && Date.parse(offer.end) < now) continue;
    ids.push(offer.vodProvider);
  }
  return ids;
}

export const providerLogo = (provider) => (provider?.path ? `${LOGO_BASE}${provider.path.replace('$', '1')}` : null);

/**
 * Filtr „moje serwisy”: oferty z serwisów użytkownika idą na górę i dostają znacznik;
 * z `onlyMine` pozostałe są ukrywane (hidden mówi, ile ich było).
 */
export function applyMyServices(offers, myIds, onlyMine = false) {
  const mine = new Set(myIds || []);
  if (!mine.size) return { offers: offers.map((offer) => ({ ...offer, mine: false })), hidden: 0 };
  const marked = offers.map((offer) => ({ ...offer, mine: mine.has(offer.id) }));
  const sorted = [...marked.filter((offer) => offer.mine), ...marked.filter((offer) => !offer.mine)];
  if (!onlyMine) return { offers: sorted, hidden: 0 };
  const kept = sorted.filter((offer) => offer.mine);
  return { offers: kept, hidden: sorted.length - kept.length };
}

/** Gry nie mają dostępności w VOD — karta pomija dla nich tę sekcję. */
export const isGame = (preview) => preview?.entityName === 'videogame';

/** Nazwy z listy obiektów API ({ name } albo { name: { text } }). */
export const names = (list, limit = 3) =>
  (Array.isArray(list) ? list : [])
    .map((item) => (typeof item?.name === 'string' ? item.name : item?.name?.text))
    .filter(Boolean)
    .slice(0, limit)
    .join(', ');

/** Wiersz „Tytuł oryginalny · 1994 · 2h 22m”. */
export function metaLine(preview) {
  const title = preview.title?.title;
  const original = preview.originalTitle?.title || preview.internationalTitle?.title;
  const years =
    preview.otherYear && preview.otherYear !== preview.year
      ? `${preview.year}–${preview.otherYear}`
      : preview.year;
  const minutes = formatMinutes(preview.duration);
  const episodic = preview.entityName && preview.entityName !== 'film';
  return [
    original && original !== title ? original : null,
    years,
    minutes && (episodic ? `${minutes} / odc.` : minutes),
  ]
    .filter(Boolean)
    .join(' · ');
}
