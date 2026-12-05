import { RULESETS, api, loadSettings, onSettingsChanged } from './lib/settings.js';
import { createHexaResolver } from './lib/hexa-resolver.js';
// NOSTR-OFF: import { appUrl } from './lib/settings.js';
// NOSTR-OFF: import { parseNick } from './lib/users.js';

async function syncRules(settings) {
  const dnr = api.declarativeNetRequest;
  if (!dnr?.updateEnabledRulesets) return;
  const active = new Set(await dnr.getEnabledRulesets());
  const enableRulesetIds = [];
  const disableRulesetIds = [];
  for (const [id, setting] of Object.entries(RULESETS)) {
    if (settings[setting] && !active.has(id)) enableRulesetIds.push(id);
    if (!settings[setting] && active.has(id)) disableRulesetIds.push(id);
  }
  if (enableRulesetIds.length || disableRulesetIds.length) {
    await dnr.updateEnabledRulesets({ enableRulesetIds, disableRulesetIds });
  }
}

const refresh = () => loadSettings().then(syncRules).catch(console.error);

api.runtime.onInstalled.addListener(refresh);
api.runtime.onStartup.addListener(refresh);
onSettingsChanged((settings) => syncRules(settings).catch(console.error));

const resolveHexa = createHexaResolver();

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'fwe:hexa-link') return;
  let allowed = false;
  try {
    const url = new URL(sender.url);
    allowed = sender.id === api.runtime.id && /^https?:$/.test(url.protocol) &&
      (url.hostname === 'filmweb.pl' || url.hostname.endsWith('.filmweb.pl'));
  } catch {
    // Brak prawidłowego adresu nadawcy.
  }
  if (!allowed) {
    sendResponse(null);
    return false;
  }
  resolveHexa(message.title).then(sendResponse, () => sendResponse(null));
  // Callback działa również w Chrome 111, bez obsługi Promise w listenerze.
  return true;
});

// NOSTR-OFF: otwieranie strony dodatku (blog / wiadomości) — tymczasowo wyłączone.
// // Skrypt na filmweb.pl nie może sam otworzyć strony dodatku — prosi o to tło.
// const APP_SECTIONS = new Set(['wiadomosci', 'blog', 'tozsamosc']);
// let lastOpened = 0;
// api.runtime.onMessage.addListener((message, sender) => {
//   if (message?.type !== 'fwe:open-app' || !APP_SECTIONS.has(message.section)) return;
//   if (Date.now() - lastOpened < 1000) return;
//   lastOpened = Date.now();
//   const parts = [message.section, ...(parseNick(message.nick) ? [parseNick(message.nick)] : [])];
//   api.tabs.create({ url: appUrl(...parts), index: sender.tab ? sender.tab.index + 1 : undefined });
// });
