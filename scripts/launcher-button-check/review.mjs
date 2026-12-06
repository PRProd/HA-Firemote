import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { buttons, feedback, inspect } from './buttons.mjs';

const { GITHUB_REPOSITORY: repo, PR_NUMBER: number, GITHUB_RUN_ID: run,
  GITHUB_RUN_ATTEMPT: attempt, GITHUB_STEP_SUMMARY: summary } = process.env;
if (!/^[1-9]\d*$/.test(number ?? '')) throw new Error('Enter a positive open pull request number.');
const root = 'repos/' + repo;
const marker = '<!-- firemote-launcher-button-review -->';
const url = 'https://github.com/' + repo + '/actions/runs/' + run + '/attempts/' + attempt;
const file = 'dist/launcher-buttons.js';
const context = 'Firemote / Launcher buttons';

function command(bin, args, input) {
  return execFileSync(bin, args, {encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024});
}
function api(path, args = [], data) {
  if (data) args = [...args, '--input', '-'];
  return JSON.parse(command('gh', ['api', path, ...args], data ? JSON.stringify(data) : undefined));
}
function status(sha, state, description) {
  api(root + '/statuses/' + sha, ['--method', 'POST'], {state, context, description, target_url: url});
}
function snapshot(sha) {
  if (!command('git', ['ls-tree', sha, '--', file]).length) return null;
  return command('git', ['show', sha + ':' + file]);
}
function updateComment(body, hasFeedback) {
  const endpoint = root + '/issues/' + number + '/comments';
  const pages = api(endpoint, ['--paginate', '--slurp']);
  const prior = pages.flat().find(c => c.user.login === 'github-actions[bot]' && c.body.startsWith(marker));
  if (!prior && !hasFeedback) return;
  api(prior ? root + '/issues/comments/' + prior.id : endpoint,
    ['--method', prior ? 'PATCH' : 'POST'], {body});
}

const pullPath = root + '/pulls/' + number;
const pull = api(pullPath);
if (pull.state !== 'open') throw new Error('PR #' + number + ' is closed. Select an open PR.');
const head = pull.head.sha;
const base = pull.base.sha;
const finish = (text) => appendFileSync(summary, text + '\n');
try {
  status(head, 'pending', 'Checking new and changed launcher buttons');
  command('git', ['fetch', '--quiet', '--no-tags', '--filter=blob:none', 'origin', base, 'refs/pull/' + number + '/head']);
  // Keep the exact SHA returned by the API, even if multiple commits arrive.
  const ancestor = command('git', ['merge-base', base, head]).trim();
  const original = snapshot(ancestor);
  const proposed = snapshot(head);
  const result = original === proposed ? inspect(new Map(), new Map()) : inspect(buttons(original), buttons(proposed));
  const text = feedback(result);
  finish(text);
  const current = api(pullPath);
  if (current.state !== 'open' || current.head.sha !== head || current.base.sha !== base) {
    throw new Error('PR changed during review. Run the check on the current revision.');
  }
  const hasFeedback = Boolean(result.failures.length || result.plaintext.length || result.oversized.length);
  const excerpt = Buffer.byteLength(text) < 60000 ? text : 'See the run summary for the full list of findings.';
  const body = marker + '\n## Firemote launcher buttons\n\n' + excerpt + '\n\n[Review run for `' +
    head.slice(0, 8) + '`](' + url + ')';
  updateComment(body, hasFeedback);
  const invalid = result.failures.length;
  const suggestions = result.plaintext.length + result.oversized.length;
  status(head, invalid ? 'failure' : 'success', invalid + ' required fixes, ' + suggestions + ' suggestions');
  if (invalid) process.exitCode = 1;
} catch (error) {
  status(head, 'error', 'Check could not finish. See the workflow run.');
  throw error;
}
