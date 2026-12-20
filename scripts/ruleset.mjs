// @ts-check
// Server-side protection of main (ADR 0002 rule 1, ADR 0003 rule 4, #2).
//
//   node scripts/ruleset.mjs check
//       compares the live ruleset with .github/rulesets/protect-main.json and confirms that secret
//       scanning and push protection are enabled. Exit code 0 when everything matches.
//   node scripts/ruleset.mjs apply
//       creates the ruleset from the file, or updates the live one with the same name, and turns on
//       secret scanning and push protection when they are off. Then runs `check`.
//
// Both talk to GitHub through `gh api` and need the repository admin (koukenhouhome): only admins
// see bypass_actors and security_and_analysis. That is why this is a manual command and not part of
// `npm run verify` or CI (#2, 决定 2). The offline part (the required checks in the file match the
// job names in ci.yml) is a unit test in ruleset.test.mjs, so it runs in `verify`.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkAccount } from './git-hooks.mjs';

export const RULESET_FILE = fileURLToPath(
  new URL('../.github/rulesets/protect-main.json', import.meta.url),
);
export const CI_FILE = fileURLToPath(new URL('../.github/workflows/ci.yml', import.meta.url));

/** The fields a ruleset file declares; everything else GitHub returns (id, timestamps…) is ignored. */
const FIELDS = ['name', 'target', 'enforcement', 'conditions', 'bypass_actors', 'rules'];
const SECURITY = ['secret_scanning', 'secret_scanning_push_protection'];

/** Sorts arrays whose order GitHub does not promise to keep, so that order never shows as drift. */
function sortedCopy(/** @type {any} */ value, /** @type {string} */ key = '') {
  if (Array.isArray(value)) {
    const items = value.map((item) => sortedCopy(item));
    if (key === 'rules') return items.sort((a, b) => String(a.type).localeCompare(b.type));
    if (key === 'required_status_checks')
      return items.sort((a, b) => String(a.context).localeCompare(b.context));
    if (items.every((item) => typeof item === 'string')) return items.sort();
    return items;
  }
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = sortedCopy(value[k], k);
    return out;
  }
  return value;
}

/**
 * Keeps the declared fields of a ruleset, with order-insensitive arrays sorted.
 * @param {Record<string, unknown>} ruleset
 */
export function normalizeRuleset(ruleset) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const field of FIELDS) if (field in ruleset) out[field] = sortedCopy(ruleset[field], field);
  return out;
}

/**
 * Lists the paths where two JSON values differ, e.g. `rules[2].parameters.allowed_merge_methods`.
 * @param {unknown} expected
 * @param {unknown} actual
 * @param {string} [path]
 * @returns {{ path: string, expected: unknown, actual: unknown }[]}
 */
export function diffJson(expected, actual, path = '') {
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const out = [];
    for (let i = 0; i < Math.max(expected.length, actual.length); i++)
      out.push(...diffJson(expected[i], actual[i], `${path}[${i}]`));
    return out;
  }
  const isObject = (/** @type {unknown} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
  if (isObject(expected) && isObject(actual)) {
    const e = /** @type {Record<string, unknown>} */ (expected);
    const a = /** @type {Record<string, unknown>} */ (actual);
    const keys = [...new Set([...Object.keys(e), ...Object.keys(a)])].sort();
    return keys.flatMap((k) => diffJson(e[k], a[k], path ? `${path}.${k}` : k));
  }
  return JSON.stringify(expected) === JSON.stringify(actual)
    ? []
    : [{ path: path || '(root)', expected, actual }];
}

/**
 * Compares the file with the live ruleset (undefined when there is none).
 * @param {Record<string, unknown>} file
 * @param {Record<string, unknown> | undefined} live
 */
export function compareRuleset(file, live) {
  if (!live) return [{ path: '(ruleset)', expected: file.name, actual: undefined }];
  return diffJson(normalizeRuleset(file), normalizeRuleset(live));
}

/**
 * Names of the security features that are not enabled.
 * @param {Record<string, { status?: string }> | undefined} securityAndAnalysis
 */
export function disabledSecurity(securityAndAnalysis) {
  return SECURITY.filter((key) => securityAndAnalysis?.[key]?.status !== 'enabled');
}

/**
 * The check run name of each job in a workflow file, by job id: its `name:`, or the id when the
 * job has none (that is what GitHub shows then). A small reader for the shape ci.yml uses (two-space
 * job ids under `jobs:`, four-space keys), not a YAML parser.
 * @param {string} yaml
 * @returns {Map<string, string>}
 */
export function workflowJobNames(yaml) {
  const names = new Map();
  let inJobs = false;
  /** @type {string | undefined} */
  let job;
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inJobs = /^jobs:\s*$/.test(line);
      job = undefined;
      continue;
    }
    if (!inJobs) continue;
    const jobId = /^ {2}([\w-]+):\s*$/.exec(line);
    if (jobId) {
      job = jobId[1];
      names.set(job, job);
      continue;
    }
    const name = /^ {4}name:\s*(.+?)\s*$/.exec(line);
    if (job && name) names.set(job, name[1].replace(/^(['"])(.*)\1$/, '$2'));
  }
  return names;
}

/**
 * The status check contexts the ruleset requires.
 * @param {{ rules?: { type: string, parameters?: any }[] }} ruleset
 * @returns {string[]}
 */
export function requiredContexts(ruleset) {
  const rule = ruleset.rules?.find((r) => r.type === 'required_status_checks');
  return (rule?.parameters?.required_status_checks ?? []).map(
    (/** @type {{ context: string }} */ c) => c.context,
  );
}

/**
 * @typedef {(args: string[], input?: string) => string} Gh  runs `gh` and returns stdout; throws on failure
 */

/** @type {Gh} */
function runGh(args, input) {
  const result = spawnSync('gh', args, {
    encoding: 'utf8',
    input,
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `gh ${args.join(' ')} 失败：${String(result.stderr || result.error?.message || '').trim()}`,
    );
  return result.stdout;
}

/**
 * Pinned rather than gh's {owner}/{repo} placeholders, which follow GH_REPO or whatever remote the
 * current directory has: `apply` must never write another repository's protection rules.
 */
export const REPOSITORY = 'koukenhouhome/tidehook';
export const REPO = `repos/${REPOSITORY}`;

/**
 * All rulesets of the repository, every page.
 * @param {Gh} gh
 * @returns {{ id: number, name: string }[]}
 */
function listRulesets(gh) {
  return JSON.parse(gh(['api', '--paginate', '--slurp', `${REPO}/rulesets`])).flat();
}

/**
 * Fetches the live ruleset with the given name, or undefined.
 * @param {Gh} gh
 * @param {string} name
 */
export function fetchRuleset(gh, name) {
  const found = listRulesets(gh).find((r) => r.name === name);
  return found ? JSON.parse(gh(['api', `${REPO}/rulesets/${found.id}`])) : undefined;
}

/**
 * @param {{ gh?: Gh, file?: Record<string, any> }} [options]
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function check({ gh = runGh, file = readRuleset() } = {}) {
  const lines = [];
  const live = fetchRuleset(gh, file.name);
  const diffs = compareRuleset(file, live);
  if (!live)
    lines.push(`线上没有名为 ${file.name} 的规则集。运行 node scripts/ruleset.mjs apply 创建。`);
  else if (diffs.length) {
    lines.push(`${file.name}：线上规则集和文件不一致（${diffs.length} 处）：`);
    for (const d of diffs)
      lines.push(
        `  ${d.path}\n    文件：${JSON.stringify(d.expected)}\n    线上：${JSON.stringify(d.actual)}`,
      );
  } else lines.push(`${file.name}: in sync（线上规则集和文件一致）`);

  const repo = JSON.parse(gh(['api', REPO]));
  const off = disabledSecurity(repo.security_and_analysis);
  if (off.length) lines.push(`未开启：${off.join('、')}`);
  else lines.push('秘密扫描和推送保护：已开启');
  return { ok: !!live && diffs.length === 0 && off.length === 0, lines };
}

/**
 * Creates or updates the ruleset and enables the security features, then checks.
 * @param {{ gh?: Gh, file?: Record<string, any> }} [options]
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function apply({ gh = runGh, file = readRuleset() } = {}) {
  const lines = [];
  const found = listRulesets(gh).find((r) => r.name === file.name);
  const payload = JSON.stringify(file);
  if (found) {
    gh(['api', '--method', 'PUT', `${REPO}/rulesets/${found.id}`, '--input', '-'], payload);
    lines.push(`已更新规则集 ${file.name}（id ${found.id}）`);
  } else {
    const created = JSON.parse(
      gh(['api', '--method', 'POST', `${REPO}/rulesets`, '--input', '-'], payload),
    );
    lines.push(`已创建规则集 ${file.name}（id ${created.id}）`);
  }

  const repo = JSON.parse(gh(['api', REPO]));
  const off = disabledSecurity(repo.security_and_analysis);
  if (off.length) {
    const body = {
      security_and_analysis: Object.fromEntries(off.map((k) => [k, { status: 'enabled' }])),
    };
    gh(['api', '--method', 'PATCH', REPO, '--input', '-'], JSON.stringify(body));
    lines.push(`已开启：${off.join('、')}`);
  }

  const result = check({ gh, file });
  return { ok: result.ok, lines: [...lines, ...result.lines] };
}

/** @returns {Record<string, any>} */
export function readRuleset(path = RULESET_FILE) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const USAGE = 'Usage: node scripts/ruleset.mjs <check|apply>';

function main() {
  const [command] = process.argv.slice(2);
  if (command !== 'check' && command !== 'apply') {
    console.error(USAGE);
    return 2;
  }
  if (command === 'apply') {
    // A write to GitHub: confirm the account first (global rule, same check as pre-push). Without
    // TIDEHOOK_GH, so that the account is checked with the same real gh that then does the writes.
    const { TIDEHOOK_GH: _ignored, ...env } = process.env;
    const account = checkAccount({ env });
    if (!account.ok) {
      console.error(account.message);
      return 1;
    }
  }
  try {
    const result = command === 'apply' ? apply() : check();
    (result.ok ? console.log : console.error)(result.lines.join('\n'));
    return result.ok ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
