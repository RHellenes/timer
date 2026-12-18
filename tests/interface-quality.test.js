import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  chooseSettingsState,
  detectPlatformCapabilities,
  phaseAnnouncementKey,
  resolveThemeColor,
  sessionPathRenderKey,
} from '../dist/src/app.js';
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

test('form control border tokens meet 3 to 1 non-text contrast in both themes', async () => {
  const css = await readFile(new URL('../dist/styles.css', import.meta.url), 'utf8');
  const base = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const dark = css.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

  assert.ok(contrastRatio(token(base, 'control-border'), token(base, 'bg')) >= 3);
  assert.ok(contrastRatio(token(dark, 'control-border'), token(dark, 'bg')) >= 3);
  assert.match(css, /input\[type="text"\][^{]*\{[^}]*border:\s*1px solid var\(--control-border\)/);
  assert.match(css, /\.dialog-cancel\s*\{[^}]*border:\s*1px solid var\(--control-border\)/);
});

test('platform capabilities require the actual browser APIs used by each preference', () => {
  class AudioContext {}
  const supported = detectPlatformCapabilities({
    windowValue: { AudioContext, Notification: { requestPermission() {} } },
    navigatorValue: { vibrate() {}, serviceWorker: {}, wakeLock: { request() {} } },
  });
  assert.deepEqual(supported, {
    sound: true,
    vibration: true,
    notifications: true,
    wakeLock: true,
  });
  assert.deepEqual(detectPlatformCapabilities({
    windowValue: { Notification: { requestPermission() {} } },
    navigatorValue: {},
  }), {
    sound: false,
    vibration: false,
    notifications: false,
    wakeLock: false,
  });
});

test('device preference controls declare capabilities and app disables unsupported controls', async () => {
  const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../dist/src/app.js', import.meta.url), 'utf8');
  for (const capability of ['sound', 'vibration', 'notifications', 'wakeLock']) {
    assert.match(html, new RegExp(`data-capability="${capability}"`));
  }
  assert.match(app, /control\.disabled = !supported/);
  assert.match(app, /control\.setAttribute\('aria-disabled', String\(!supported\)\)/);
});

test('phase announcements change only for a real phase position or completion', () => {
  const work = { status: 'running', phase: 'work', round: 2 };
  assert.equal(phaseAnnouncementKey(work), phaseAnnouncementKey({ ...work, status: 'paused' }));
  assert.equal(phaseAnnouncementKey(work), phaseAnnouncementKey({ ...work, status: 'running' }));
  assert.notEqual(phaseAnnouncementKey(work), phaseAnnouncementKey({ ...work, phase: 'rest' }));
  assert.equal(phaseAnnouncementKey({ status: 'complete', phase: 'complete', round: 3 }), 'complete');
});

test('system theme colour follows the current colour-scheme preference', () => {
  assert.equal(resolveThemeColor('system', false), '#f3f3f1');
  assert.equal(resolveThemeColor('system', true), '#111111');
  assert.equal(resolveThemeColor('light', true), '#f3f3f1');
  assert.equal(resolveThemeColor('dark', false), '#111111');
});

test('session path render key ignores countdown ticks and pause state', () => {
  const running = { status: 'running', phase: 'work', round: 2, deadline: 9_000 };
  const key = sessionPathRenderKey(config, running);
  assert.equal(key, sessionPathRenderKey(config, { ...running, deadline: 8_750 }));
  assert.equal(key, sessionPathRenderKey(config, { ...running, status: 'paused', deadline: null }));
  assert.notEqual(key, sessionPathRenderKey(config, { ...running, phase: 'rest' }));
  assert.notEqual(key, sessionPathRenderKey({ ...config, work: 11 }, running));
});
