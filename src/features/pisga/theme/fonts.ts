// Ploni is a licensed font and is not part of this public repository.
// When a deployment supplies the files (see public/fonts/README.md) and sets
// VITE_PLONI_FONT_BASE_URL, the @font-face rules are added here. Otherwise the
// bundled open-source Assistant font is used.

import { config } from '../config';

const WEIGHTS: Array<[number, string]> = [
  [300, 'PloniLight.otf'],
  [400, 'PloniRegular.otf'],
  [500, 'PloniMedium.otf'],
  [700, 'PloniBold.otf'],
];

export function installFonts(): void {
  const base = config.ploniFontBaseUrl;
  if (!base || document.getElementById('pisga-ploni')) return;
  const style = document.createElement('style');
  style.id = 'pisga-ploni';
  style.textContent = WEIGHTS.map(
    ([weight, file]) =>
      `@font-face{font-family:"Ploni";src:url("${base}/${file}") format("opentype");font-weight:${weight};font-display:swap}`,
  ).join('\n');
  document.head.appendChild(style);
}
