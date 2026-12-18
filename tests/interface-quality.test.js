import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { chooseSettingsState } from '../dist/src/app.js';
import { createReadyState, startTimer } from '../dist/src/timer-engine.js';

const config = {
  name: 'Intervals',
  work: 10,
  rest: 5,
  rounds: 3,
  workLabel: 'Work',
  restLabel: 'Rest',
  theme: 'system',
};

function relativeLuminance(hex) {
  const channels = hex.slice(1).match(/../g).map((channel) => Number.parseInt(channel, 16) / 255);
  const linear = channels.map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return (0.2126 * linear[0]) + (0.7152 * linear[1]) + (0.0722 * linear[2]);
}

function contrastRatio(first, second) {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function token(block, name) {
  const match = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `missing --${name} token`);
  return match[1];
}

test('preserves a running state when only device preferences change', () => {
  const running = startTimer(createReadyState(config), 1_000);
  const unchanged = chooseSettingsState({
    currentState: running,
    currentConfig: config,
    nextConfig: { ...config },
  });

  assert.strictEqual(unchanged, running);
});

test('resets to ready when a timer configuration field changes', () => {
  const running = startTimer(createReadyState(config), 1_000);
  const changed = { ...config, work: 20 };
  const nextState = chooseSettingsState({
    currentState: running,
    currentConfig: config,
    nextConfig: changed,
  });

  assert.deepEqual(nextState, createReadyState(changed));
});

test('signal-coral tokens meet WCAG AA against each current-row surface', async () => {
  const css = await readFile(new URL('../dist/styles.css', import.meta.url), 'utf8');
  const base = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const dark = css.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const lightSurface = token(base, 'surface');
  const lightCoral = token(base, 'coral');
  const darkSurface = token(dark, 'surface');
  const darkCoral = token(dark, 'coral');

  assert.ok(contrastRatio(lightCoral, lightSurface) >= 4.5);
  assert.ok(contrastRatio(darkCoral, darkSurface) >= 4.5);
});
