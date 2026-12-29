import { describe, expect, it } from 'vitest';
import css from './style.css?raw';

const [light = '', dark = ''] = css.split('@media (prefers-color-scheme: dark)');

function luminance(theme: string, name: string) {
  const hex = theme.match(new RegExp(`--${name}: #([0-9a-f]{6});`))?.[1];
  if (!hex) throw new Error(`--${name} is missing`);
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((i) => {
    const value = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(theme: string, first: string, second: string) {
  const [low = 0, high = 0] = [luminance(theme, first), luminance(theme, second)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

const surfaces = ['background', 'surface'];
const text = [
  ...['text', 'muted', 'accent'].flatMap((color) => surfaces.map((under) => [color, under])),
  ['on-accent', 'accent'],
  ...['progress', 'blocked', 'todo', 'done'].map((status) => [`${status}-text`, `${status}-background`]),
];

describe.each([
  ['light', light],
  ['dark', dark],
])('%s theme', (_, theme) => {
  it.each(text)('%s on %s reaches AA contrast for text', (color = '', under = '') => {
    expect(contrast(theme, color, under)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(surfaces)('the border of a control is visible on %s', (under) => {
    expect(contrast(theme, 'control-border', under)).toBeGreaterThanOrEqual(3);
  });
});
