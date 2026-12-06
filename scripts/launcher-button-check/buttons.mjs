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
  const tree = parse(source, {ecmaVersion: 'latest', sourceType: 'module'});
  const declaration = tree.body.flatMap(node => (node.declaration ?? node).declarations ?? [])
    .find(node => node.id.name === 'launcherData');
  if (declaration?.init?.type !== 'ObjectExpression') throw new Error('Expected a launcherData object.');
  for (const entry of declaration.init.properties) {
    const key = nameOf(entry);
    if (result.has(key) || entry.value.type !== 'ObjectExpression') throw new Error('Expected unique launcher objects.');
    const fields = entry.value.properties.filter(field => nameOf(field) === 'button');
    if (fields.length > 1) throw new Error('Duplicate button field in launcherData.');
    const value = fields[0]?.value;
    result.set(key, {raw: value ? source.slice(value.start, value.end) : null, value: value ? stringValue(value) : null});
  }
  return result;
}

export function inspect(before, after) {
  const failures = [], plaintext = [], oversized = [];
  let checked = 0;
  for (const [key, button] of after) {
    if (before.get(key)?.raw === button.raw) continue;
    checked++;
    if (!button.value?.trim()) {
      failures.push(key);
    } else if (/<svg(?=[\s/>])/i.test(button.value.replace(/<!--[\s\S]*?-->/g, ''))) {
      const size = Array.from(button.value).length;
      if (size >= 3000) oversized.push({key, size});
    } else if (!/<[a-z][\w:-]*(?=[\s/>])/i.test(button.value)) {
      plaintext.push({key, label: button.value});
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
    for (const key of failures) lines.push('- ' + inline(key) + ' needs a non-empty `button` value. Please add a lightweight SVG or a short text label.');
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
