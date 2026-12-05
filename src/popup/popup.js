// Okienko dodatku: tylko podstawowe przełączniki; reszta jest na stronie ustawień.
import { api, loadSettings, onSettingsChanged, saveSettings } from '../lib/settings.js';

const toggles = [...document.querySelectorAll('input[data-setting]')];

function render(settings) {
  for (const input of toggles) input.checked = settings[input.dataset.setting];
}

for (const input of toggles) {
  input.addEventListener('change', () => saveSettings({ [input.dataset.setting]: input.checked }));
}

document.getElementById('open-options').addEventListener('click', () => {
  api.runtime.openOptionsPage();
  window.close();
});

loadSettings().then(render);
onSettingsChanged(render);
