import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TOKENS_PATH = path.resolve(__dirname, '../../design/tokens.json');
const OUT_CSS_PATH = path.resolve(__dirname, '../src/styles/tokens.css');

function toKebab(str) {
  return str.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function formatCssValue(val) {
  const s = String(val);
  return s.startsWith('#') ? s.toLowerCase() : s;
}

function main() {
  const raw = fs.readFileSync(TOKENS_PATH, 'utf8');
  const tokens = JSON.parse(raw);

  const rootVars = [];
  const darkVars = [];

  // Palette scales (brand, neutral, success, warning, danger, info)
  for (const scale of ['brand', 'neutral', 'success', 'warning', 'danger', 'info']) {
    const entries = tokens.color?.[scale] ?? {};
    for (const [step, token] of Object.entries(entries)) {
      rootVars.push(`  --color-${scale}-${step}: ${formatCssValue(token.value)};`);
    }
  }

  // Semantic colors (light & dark)
  const semantic = tokens.color?.semantic ?? {};
  for (const [key, pair] of Object.entries(semantic)) {
    const name = `--color-semantic-${toKebab(key)}`;
    if (pair.light?.value) {
      rootVars.push(`  ${name}: ${formatCssValue(pair.light.value)};`);
    }
    if (pair.dark?.value) {
      darkVars.push(`  ${name}: ${formatCssValue(pair.dark.value)};`);
    }
  }

  // Status tokens (paid, partial, due, overdue, vacant, occupied, maintenance)
  const status = tokens.status ?? {};
  for (const [statusKey, props] of Object.entries(status)) {
    for (const part of ['bg', 'fg']) {
      const pair = props?.[part];
      if (!pair) continue;
      const name = `--status-${toKebab(statusKey)}-${part}`;
      if (pair.light?.value) {
        rootVars.push(`  ${name}: ${formatCssValue(pair.light.value)};`);
      }
      if (pair.dark?.value) {
        darkVars.push(`  ${name}: ${formatCssValue(pair.dark.value)};`);
      }
    }
  }

  // Font family, size, weight, lineHeight
  for (const [key, token] of Object.entries(tokens.font?.family ?? {})) {
    rootVars.push(`  --font-family-${toKebab(key)}: ${token.value};`);
  }
  for (const [key, token] of Object.entries(tokens.font?.size ?? {})) {
    rootVars.push(`  --font-size-${toKebab(key)}: ${token.value};`);
  }
  for (const [key, token] of Object.entries(tokens.font?.weight ?? {})) {
    rootVars.push(`  --font-weight-${toKebab(key)}: ${token.value};`);
  }
  for (const [key, token] of Object.entries(tokens.font?.lineHeight ?? {})) {
    rootVars.push(`  --line-height-${toKebab(key)}: ${token.value};`);
  }

  // Radius, space, shadow, motion, z
  for (const [key, token] of Object.entries(tokens.radius ?? {})) {
    rootVars.push(`  --radius-${toKebab(key)}: ${token.value};`);
  }
  for (const [key, token] of Object.entries(tokens.space ?? {})) {
    rootVars.push(`  --space-${toKebab(key)}: ${token.value};`);
  }
  for (const [key, token] of Object.entries(tokens.shadow ?? {})) {
    rootVars.push(`  --shadow-${toKebab(key)}: ${token.value};`);
  }
  for (const [key, token] of Object.entries(tokens.motion?.duration ?? {})) {
    rootVars.push(`  --motion-duration-${toKebab(key)}: ${token.value};`);
  }
  for (const [key, token] of Object.entries(tokens.motion?.easing ?? {})) {
    rootVars.push(`  --motion-easing-${toKebab(key)}: ${token.value};`);
  }
  for (const [key, token] of Object.entries(tokens.z ?? {})) {
    rootVars.push(`  --z-${toKebab(key)}: ${token.value};`);
  }

  const css = [
    '/* Auto-generated from design/tokens.json via `pnpm tokens`. Do not edit manually. */',
    '',
    ':root {',
    '  color-scheme: light;',
    ...rootVars,
    '}',
    '',
    '.dark,',
    "[data-theme='dark'] {",
    '  color-scheme: dark;',
    ...darkVars,
    '}',
    '',
  ].join('\n');

  fs.mkdirSync(path.dirname(OUT_CSS_PATH), { recursive: true });
  fs.writeFileSync(OUT_CSS_PATH, css, 'utf8');
  console.log(`Generated ${path.relative(process.cwd(), OUT_CSS_PATH)} (${rootVars.length} vars)`);
}

main();
