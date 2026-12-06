import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launcherData } from '../dist/launcher-buttons.js';

// Run in disposable checkouts. The workflow displays their git diffs.
const [repo, wiki] = process.argv.slice(2);
assert(repo && wiki, 'Usage: node scripts/preview-launcher-docs.mjs PROJECT WIKI');
const families = ['amazon-fire', 'apple-tv', 'chromecast', 'homatics', 'nvidia-shield', 'onn', 'roku', 'xiaomi'];
const inputs = new Set(['hdmi_1', 'hdmi_2', 'hdmi_3', 'hdmi_4', 'av1_input', 'tuner_input']);
const aliases = new Map([
  ['apple-tv-shows', 'apple-tv-tvshows'],
  ['iptv-camera-viewer-basic', 'ip-camera-viewer-basic'],
  ['iptv-camera-viewer-ipcams', 'ip-camera-viewer-ipcams'],
  ['iptv-camera-viewer-pro', 'ip-camera-viewer-pro'],
]);
// Correct reviewed wiki labels only while the old wording is still present.
const labels = new Map(Object.entries({
  'apple-tv-tvshows': 'TV Shows', 'f1-tv': 'Fandango at Home', 'fandango-at-home': 'F1 TV',
  'go-play': 'GOPLAY', 'hbo-max': 'HBO Max - Netherlands', 'proximus-pickx': 'Proximus Pick',
  'redplay': 'RedPlay', 'sky-sport-now': 'Sky Sport Now', 'smart-tube-next': 'Smart Tube Next',
  'smart-tube-next-beta': 'Smart Tube Next Beta', 'startup-show': 'Startup Show',
  'startup-show-tv': 'Startup Show',
}));
const keys = Object.keys(launcherData);
const functions = keys.filter(key => key.startsWith('function-')).length;
const apps = keys.length - functions;
const other = functions + inputs.size;
const total = apps + other;

function cell(value, width) {
  assert(!/[|\r\n]/.test(value), 'Unsupported table cell: ' + value);
  return (' ' + value).padEnd(Math.max(width - 1, value.length + 1)) + ' ';
}

function chart(text) {
  const rows = text.match(/[^\n]*\n|[^\n]+$/g);
  const first = rows.findIndex(line => line.startsWith('| Value for YAML File'));
  assert(first >= 0, 'Launcher chart header missing');
  assert.deepEqual(rows[first].trim().split('|').slice(3, -1).map(x => x.trim()),
    ['Amazon Fire', 'Apple TV', 'Chromecast', 'Homatics', 'NVIDIA Shield', 'onn.', 'Roku', 'Xiaomi']);
  const start = first + 2;
  let end = start;
  while (rows[end]?.startsWith('|')) end++;
  const output = [];
  const seen = new Set();
  for (const line of rows.slice(start, end)) {
    const parts = line.split('|');
    assert.equal(parts.length, 12, 'Unexpected launcher row: ' + line);
    const oldKey = parts[1].trim();
    const key = aliases.get(oldKey) ?? oldKey;
    assert(!seen.has(key), 'Duplicate chart key: ' + key);
    seen.add(key);
    if (inputs.has(key) || key === 'videoland') {
      output.push({key, line});
      continue;
    }
    if (!Object.hasOwn(launcherData, key)) continue;
    const app = launcherData[key];
    if (key !== oldKey) parts[1] = cell(key, parts[1].length);
    if (parts[2].trim() === labels.get(key)) parts[2] = cell(app.friendlyName, parts[2].length);
    families.forEach((family, index) => {
      const mark = parts[index + 3].trim();
      assert(['', '✓', '✓*'].includes(mark), 'Unknown platform mark for ' + key);
      const enabled = app.deviceFamily.includes(family);
      if (enabled !== Boolean(mark)) parts[index + 3] = enabled ? ' ✓ ' : '   ';
    });
    output.push({key, line: parts.join('|')});
  }
  for (const key of [...inputs, 'videoland']) assert(seen.has(key), 'Expected chart row: ' + key);
  const eol = rows[first].endsWith('\r\n') ? '\r\n' : '\n';
  for (const key of keys.filter(key => !seen.has(key))) {
    const app = launcherData[key];
    const name = key === 'fanduel-sports-network' ? 'FanDuel Sports Network' : app.friendlyName;
    const marks = families.map(f => app.deviceFamily.includes(f) ? ' ✓ ' : '   ');
    const line = ['', cell(key, 24), cell(name, Math.max(2, 57 - Math.max(24, key.length + 2))), ...marks, ''].join('|') + eol;
    // Anchor additions to launcherData order while keeping existing wiki rows in place.
    const next = keys.slice(keys.indexOf(key) + 1).find(candidate => seen.has(candidate));
    const index = output.findIndex(row => next ? row.key === next : inputs.has(row.key));
    output.splice(index < 0 ? output.length : index, 0, {key, line});
  }
  assert.equal(output.length, total);
  return [...rows.slice(0, start), ...output.map(row => row.line), ...rows.slice(end)].join('');
}

function count(text, pattern, value) {
  assert.equal([...text.matchAll(pattern)].length, 1, 'Expected one count matching ' + pattern);
  return text.replace(pattern, '**' + value + '**');
}

const pages = [
  [join(wiki, 'Firemote-App-Launchers.md'), chart],
  [join(wiki, 'Home.md'), text => {
    text = count(text, /\*\*(?:OVER )?\d+\*\*(?= unique launcher buttons for applications)/g, total);
    text = count(text, /\*\*(?:over )?\d+\*\*(?= app launcher buttons, )/g, apps);
    return count(text, /\*\*(?:more than )?\d+\*\*(?= device specific input and function buttons)/g, other);
  }],
  [join(repo, 'README.md'), text => count(text,
    /(?<=There are currently \[)\*\*(?:over )?\d+\*\*(?= options available\]\()/g, apps)],
];
const changes = pages.map(([path, render]) => {
  const original = readFileSync(path, 'utf8');
  return {path, original, updated: render(original)};
});
for (const {path, original, updated} of changes) {
  if (updated !== original) writeFileSync(path, updated);
}
console.log(`${apps} apps + ${functions} functions + ${inputs.size} inputs = ${total} options`);
