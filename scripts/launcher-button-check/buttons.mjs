import { parse } from 'acorn';

function nameOf(property) {
  const key = property.key;
  if (property.type === 'Property' && property.kind === 'init') {
    if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
    if (!property.computed && key.type === 'Identifier') return key.name;
  }
  throw new Error('Expected a named data property in launcherData.');
}

function stringValue(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = stringValue(node.left);
    const right = stringValue(node.right);
    if (typeof left === 'string' && typeof right === 'string') return left + right;
  }
  return null;
}

export function buttons(source) {
  const result = new Map();
  if (source === null) return result;
  const tree = parse(source, {ecmaVersion: 'latest', sourceType: 'module', locations: true});
  const declaration = tree.body.flatMap(node => (node.declaration ?? node).declarations ?? [])
    .find(node => node.id.name === 'launcherData');
  if (declaration?.init?.type !== 'ObjectExpression') throw new Error('Expected a launcherData object.');
  for (const entry of declaration.init.properties) {
    const key = nameOf(entry);
    const fields = entry.value.type === 'ObjectExpression'
      ? entry.value.properties.filter(field => nameOf(field) === 'button') : [];
    const values = fields.map(({key, value}) => ({
      line: key.loc.start.line,
      raw: source.slice(value.start, value.end),
      text: stringValue(value),
    }));
    // Keep every occurrence so a duplicate cannot hide another finding.
    if (!result.has(key)) result.set(key, []);
    result.get(key).push({line: entry.key.loc.start.line, values});
  }
  return result;
}

function containsBase64(text) {
  // Include image data inside SVG, CSS URLs and standalone data URLs.
  const normalized = text.replace(/&#(?:x([\da-f]+)|(\d+));|%([\da-f]{2})/gi,
    (match, hex, decimal, percent) => {
      const code = decimal ? Number(decimal) : parseInt(hex ?? percent, 16);
      return code < 128 ? String.fromCharCode(code) : match;
    }).replace(/\s/g, '');
  if (/data:[^,"'<>]*;base64,/i.test(normalized)) return true;

  // A bare Base64 SVG can also be supplied without a data URL prefix.
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(normalized)) return false;
  return /<svg(?=[\s/>])/i.test(Buffer.from(normalized, 'base64').toString('utf8'));
}

// Titles are fixed strings. Keep untrusted PR text inside a single command message.
function annotate(level, line, title, message) {
  if (process.env.GITHUB_ACTIONS !== 'true') return;
  const safe = message.replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replaceAll('%', '%25');
  console.log(`::${level} file=dist/launcher-buttons.js,line=${line},title=${title}::${safe}`);
}

export function inspect(before, after) {
  const failures = [], plaintext = [], oversized = [];
  let checked = 0;
  for (const [key, entries] of after) {
    const previous = before.get(key);
    if (entries.length === 1 && previous?.length === 1) {
      const oldValues = previous[0].values;
      const values = entries[0].values;
      if (values.length <= 1 && oldValues.length === values.length && oldValues[0]?.raw === values[0]?.raw) continue;
    }
    const name = inline(key);
    const launcher = Array.from(key).slice(0, 150).join('');
    if (entries.length > 1) {
      const lines = entries.map(entry => entry.line).join(', ');
      for (const duplicate of entries.slice(1)) {
        annotate('error', duplicate.line, 'Duplicate launcher key',
          `The launcher key "${launcher}" was previously defined on line ${entries[0].line}. Please give each launcher a unique key.`);
      }
      failures.push('The launcher key ' + name + ' appears more than once in `launcher-buttons.js` (lines ' + lines + '). Please ensure each launcher has a unique key. Check whether an existing launcher was accidentally renamed.');
    }
    for (const {line, values} of entries) {
      checked++;
      const where = entries.length > 1 ? name + ' (line ' + line + ')' : name;
      if (values.length > 1) {
        failures.push(where + ' has multiple `button` fields. Please keep just one.');
        for (const duplicate of values.slice(1)) {
          annotate('error', duplicate.line, 'Duplicate button field',
            `"${launcher}" already has a button field on line ${values[0].line}. Please keep just one.`);
        }
      }
      const invalid = values.find(value => !value.text?.trim());
      if (!values.length || invalid) {
        annotate('error', invalid?.line ?? line, 'Missing or invalid button',
          `"${launcher}" needs a non-empty button value. Please add a lightweight SVG or a short text label.`);
        failures.push(where + ' needs a non-empty `button` value. Please add a lightweight SVG or a short text label.');
      }
      for (const {text, line: buttonLine} of values) {
        if (!text?.trim()) continue;
        const markup = text.replace(/<!--[\s\S]*?-->/g, '');
        const encoded = containsBase64(text);
        if (encoded) {
          annotate('error', buttonLine, 'Base64-encoded artwork detected',
            `"${launcher}" contains Base64-encoded artwork. Please use an inline vector SVG or a short text label.`);
          failures.push(where + ' contains Base64-encoded artwork. Please replace it with a lightweight inline SVG made from vector paths or shapes. A short text label is also welcome.');
        }
        if (/<svg(?=[\s/>])/i.test(markup)) {
          const size = Array.from(text).length;
          if (size >= 3000) {
            oversized.push({key, size});
            annotate('warning', buttonLine, 'SVG size recommendation',
              `The SVG for "${launcher}" contains ${size.toLocaleString('en-US')} characters. We prefer fewer than 3,000 to keep Firemote lightweight.`);
          }
        } else if (!encoded && !/<[a-z][\w:-]*(?=[\s/>])/i.test(text)) {
          plaintext.push({key, label: text});
          annotate('warning', buttonLine, 'Plaintext button label',
            `"${launcher}" uses a valid text label. Text can get clipped on other devices. Would you consider a lightweight SVG?`);
        }
      }
    }
  }
  return {checked, failures, plaintext, oversized};
}

// Render contributor-controlled strings as escaped text inside inline code.
function inline(value) {
  const chars = Array.from(value.trim().replace(/\s+/gu, ' '));
  const short = chars.slice(0, 150).join('');
  const escaped = short.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return '<code>' + escaped + (chars.length > 150 ? '…' : '') + '</code>';
}

export function feedback({checked, failures, plaintext, oversized}) {
  const lines = [];
  if (failures.length) {
    lines.push('### Needs a fix', '');
    for (const message of failures) lines.push('- ' + message);
  }
  if (plaintext.length || oversized.length) {
    lines.push('', '### Suggestions', '');
    for (const {key, label} of plaintext) {
      lines.push('- “' + inline(label) + '” is a valid button label for ' + inline(key) + '. Text that looks good in your browser can sometimes get clipped in other browsers or in the Home Assistant mobile app. Would you consider a lightweight SVG for this button?');
    }
    if (oversized.length === 1) {
      const {key, size} = oversized[0];
      lines.push('- The `button` SVG for ' + inline(key) + ' contains **' + size.toLocaleString('en-US') + ' characters**. Could you simplify it a bit? We prefer fewer than **3,000 characters** to keep Firemote lightweight.');
    } else if (oversized.length) {
      lines.push('', 'These `button` SVGs are larger than we prefer:', '');
      for (const {key, size} of oversized) lines.push('- ' + inline(key) + ' — **' + size.toLocaleString('en-US') + ' characters**');
      lines.push('', 'Could you simplify them a bit? We prefer fewer than **3,000 characters** per SVG to keep Firemote lightweight.');
    }
  }
  if (lines.length) {
    lines.push('', '**SVG tip:** You can create a button with a free account on [Vecta](https://vecta.io/) or try shrinking an existing SVG with [Vecta Nano](https://vecta.io/nano).');
  } else {
    lines.push(checked ? 'The changed launcher buttons pass without suggestions.' : 'No new or changed launcher buttons to review.');
  }
  return lines.join('\n').trim();
}
