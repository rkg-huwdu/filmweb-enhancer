// Wspólne uruchamianie lokalnej przeglądarki Chromium dla skryptów deweloperskich.
import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

export function chromePath() {
  const found = CANDIDATES.find((path) => existsSync(path));
  if (!found) throw new Error('Nie znaleziono Chrome/Chromium. Ustaw CHROME_PATH.');
  return found;
}

export function launch(options = {}) {
  return puppeteer.launch({ executablePath: chromePath(), headless: true, ...options });
}
