const NICK_RE = /^[\p{L}\p{N}_.\-]{1,64}$/u;

/** Nick z adresu profilu, np. "/user/Jan_Kowalski/films" -> "Jan_Kowalski". */
export function nickFromHref(href) {
  if (!href) return null;
  const match = /(?:^|filmweb\.pl)\/user\/([^/?#]+)/.exec(String(href));
  if (!match) return null;
  let nick;
  try {
    nick = decodeURIComponent(match[1].replace(/\+/g, ' '));
  } catch {
    return null;
  }
  return NICK_RE.test(nick) ? nick : null;
}

/** Przyjmuje nick, "@nick" albo wklejony adres profilu. Zwraca nick lub null. */
export function parseNick(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  const fromUrl = nickFromHref(text);
  if (fromUrl) return fromUrl;
  const nick = text.replace(/^@/, '');
  return NICK_RE.test(nick) ? nick : null;
}

export const nickKey = (nick) => String(nick).toLowerCase();
