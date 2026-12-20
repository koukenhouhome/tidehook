// @ts-check
// Points Git at the hooks versioned in .githooks (they refuse commits on main and pushes to main),
// and holds the checks those hooks run through Node (ADR 0003 rule 4).
//
//   node scripts/git-hooks.mjs install      run by `npm ci` / `npm install` through the `prepare` script
//   node scripts/git-hooks.mjs check        part of `npm run verify`
//   node scripts/git-hooks.mjs pre-commit   run by .githooks/pre-commit: the author and committer are
//                                           this repository's noreply address, and the staged lines
//                                           hold no personal e-mail address (ADR 0002)
//   node scripts/git-hooks.mjs pre-push     run by .githooks/pre-push: gh is signed in as GITHUB_LOGIN
//
// `core.hooksPath` lives in the repository's shared config, so one install covers the primary
// checkout and every worktree. The path is relative: each worktree runs the hooks of the commit it
// has checked out, and a branch from before the hooks existed simply runs none.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const HOOKS_PATH = '.githooks';
export const HOOKS = ['pre-commit', 'pre-merge-commit', 'pre-push'];

/**
 * @param {string} cwd
 * @param {string[]} args
 * @returns {{ ok: boolean, stdout: string }}
 */
function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { ok: result.status === 0, stdout: (result.stdout ?? '').trim() };
}

/**
 * @param {string} cwd
 * @returns {string | undefined} the top-level directory of the work tree, if `cwd` is inside one
 */
function workTreeRoot(cwd) {
  const result = git(cwd, ['rev-parse', '--show-toplevel']);
  return result.ok && result.stdout ? result.stdout : undefined;
}

/**
 * @param {string} cwd
 * @returns {{ ok: boolean, message: string }}
 */
export function installHooks(cwd) {
  // npm also runs `prepare` where there is no repository (an extracted archive): nothing to do.
  const root = workTreeRoot(cwd);
  if (!root) return { ok: true, message: 'Not a Git work tree; hooks not installed.' };
  // The repository found may be an unrelated one that merely contains this project (a vendored
  // copy without its own .git): never repoint the hooks of a repository that has no .githooks.
  if (!existsSync(join(root, HOOKS_PATH))) {
    return { ok: true, message: `No ${HOOKS_PATH} directory in ${root}; hooks not installed.` };
  }
  const result = git(cwd, ['config', 'core.hooksPath', HOOKS_PATH]);
  return result.ok
    ? { ok: true, message: `Git hooks enabled (core.hooksPath = ${HOOKS_PATH}).` }
    : { ok: false, message: 'ERROR could not set core.hooksPath.' };
}

/**
 * @param {string} cwd
 * @returns {{ ok: boolean, message: string }}
 */
export function checkHooks(cwd) {
  const root = workTreeRoot(cwd);
  if (!root) return { ok: false, message: 'ERROR not inside a Git work tree.' };
  const configured = git(cwd, ['config', '--get', 'core.hooksPath']).stdout;
  if (configured !== HOOKS_PATH) {
    return {
      ok: false,
      message: `ERROR Git hooks are not enabled (core.hooksPath is "${configured}", expected "${HOOKS_PATH}"). Run npm ci, or node scripts/git-hooks.mjs install.`,
    };
  }
  const missing = HOOKS.filter((hook) => !existsSync(join(root, HOOKS_PATH, hook)));
  if (missing.length > 0) {
    return {
      ok: false,
      message: `ERROR missing hook files in ${HOOKS_PATH}: ${missing.join(', ')}`,
    };
  }
  return { ok: true, message: `Git hooks are enabled: ${HOOKS.join(', ')}.` };
}

/**
 * The only GitHub account that commits and pushes to this repository (ADR 0002 rule 4, ADR 0003
 * rule 4). The account name is public; its noreply address hides the owner's real address.
 */
export const GITHUB_LOGIN = 'koukenhouhome';

/** `<id>+<login>@users.noreply.github.com`, or the older form without the id. */
const OWN_NOREPLY = new RegExp(`^(\\d+\\+)?${GITHUB_LOGIN}@users\\.noreply\\.github\\.com$`, 'i');

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/** Addresses that identify no person: GitHub noreply, bots, and reserved example domains. */
const ALLOWED_ADDRESSES = new Set(['noreply@github.com', 'noreply@anthropic.com']);
const ALLOWED_DOMAINS = /(^|\.)(users\.noreply\.github\.com|example\.(com|org|net)|test|invalid)$/i;

/** @param {string} email */
export function isAllowedEmail(email) {
  const lower = email.toLowerCase();
  if (ALLOWED_ADDRESSES.has(lower)) return true;
  return ALLOWED_DOMAINS.test(lower.slice(lower.lastIndexOf('@') + 1));
}

/**
 * Checks the author or committer identity Git is about to write into a commit.
 * @param {'作者' | '提交者'} role
 * @param {string} ident the output of `git var GIT_AUTHOR_IDENT`: `Name <email> 1700000000 +0900`
 * @returns {string | undefined} why the commit is refused
 */
export function refuseIdentity(role, ident) {
  const email = /<([^>]*)>/.exec(ident)?.[1] ?? '';
  if (OWN_NOREPLY.test(email)) return undefined;
  return [
    `已拒绝：提交${role}的邮箱是 ${email || '（空）'}，不是 ${GITHUB_LOGIN} 的 noreply 地址。`,
    '公开仓库里只允许这个地址（ADR 0002 第 4 条）。在仓库里设置一次即可，所有工作树共用：',
    `  git config user.email <编号>+${GITHUB_LOGIN}@users.noreply.github.com`,
    '编号在 https://github.com/settings/emails 的 “Keep my email addresses private” 下面。',
  ].join('\n');
}

/**
 * Finds e-mail addresses in the lines a staged diff adds, except the allowed ones.
 * @param {string} diff the output of `git diff --cached -U0`
 * @returns {{ file: string, email: string }[]}
 */
export function findPersonalEmails(diff) {
  /** @type {{ file: string, email: string }[]} */
  const found = [];
  let file = '';
  let inHunk = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
      continue;
    }
    if (!inHunk) {
      const target = /^\+\+\+ (?:b\/)?(.*)$/.exec(line);
      if (target) file = target[1] ?? '';
      if (line.startsWith('@@')) inHunk = true;
      continue;
    }
    if (!line.startsWith('+')) continue;
    for (const match of line.slice(1).matchAll(EMAIL)) {
      if (!isAllowedEmail(match[0])) found.push({ file, email: match[0] });
    }
  }
  return found;
}

/**
 * @param {{ file: string, email: string }[]} found
 * @returns {string | undefined}
 */
export function describePersonalEmails(found) {
  if (found.length === 0) return undefined;
  return [
    '已拒绝：暂存的内容里有不是 noreply 的邮箱地址（ADR 0002 第 3 条，公开仓库不放真实邮箱）：',
    ...found.map(({ file, email }) => `  ${file}: ${email}`),
    '示例地址请用 example.com、.test 或 .invalid 这类保留域名；确实需要的地址，在',
    'scripts/git-hooks.mjs 的允许清单里加上，并在 PR 里说明原因。',
  ].join('\n');
}

/**
 * The pre-commit checks besides "not on main": who the commit is from, and what it contains.
 * @param {string} cwd
 * @returns {{ ok: boolean, message: string }}
 */
export function checkCommit(cwd) {
  const problems = [];
  for (const [role, variable] of /** @type {const} */ ([
    ['作者', 'GIT_AUTHOR_IDENT'],
    ['提交者', 'GIT_COMMITTER_IDENT'],
  ])) {
    const ident = git(cwd, ['var', variable]);
    const problem = ident.ok
      ? refuseIdentity(role, ident.stdout)
      : `已拒绝：读不出提交${role}（git var ${variable} 失败）。`;
    if (problem) problems.push(problem);
  }
  const diff = spawnSync(
    'git',
    ['diff', '--cached', '--no-color', '--no-ext-diff', '--unified=0', '--diff-filter=ACMR'],
    { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  if (diff.status !== 0) problems.push('已拒绝：读不出暂存的内容（git diff --cached 失败）。');
  else {
    const emails = describePersonalEmails(findPersonalEmails(diff.stdout ?? ''));
    if (emails) problems.push(emails);
  }
  return problems.length === 0
    ? { ok: true, message: '' }
    : { ok: false, message: problems.join('\n\n') };
}

/**
 * The GitHub CLI to ask. TIDEHOOK_GH points the tests at a stand-in (a `.mjs` file runs with
 * Node); it changes nothing about which account Git's credential helper pushes with.
 * @param {NodeJS.ProcessEnv} env
 * @returns {[string, string[]]}
 */
function ghCommand(env) {
  const custom = env['TIDEHOOK_GH'];
  if (!custom) return ['gh', []];
  return custom.endsWith('.mjs') ? [process.execPath, [custom]] : [custom, []];
}

/**
 * Confirms that the GitHub CLI, which is Git's credential helper here (ADR 0002 rule 4), is signed
 * in as GITHUB_LOGIN. Anything else, including no network, refuses: pushing needs GitHub anyway.
 * @param {{ env?: NodeJS.ProcessEnv, run?: typeof spawnSync }} [options]
 * @returns {{ ok: boolean, message: string }}
 */
export function checkAccount({ env = process.env, run = spawnSync } = {}) {
  const [command, prefix] = ghCommand(env);
  const result = run(command, [...prefix, 'api', 'user', '--jq', '.login'], {
    encoding: 'utf8',
    timeout: 20_000,
    windowsHide: true,
  });
  const login = String(result.stdout ?? '').trim();
  if (result.error || result.status !== 0) {
    return {
      ok: false,
      message: [
        '已拒绝：无法确认 gh 的当前账号（gh api user 失败），推送前必须核对账号。',
        String(result.stderr || result.error?.message || '').trim(),
        '确认已安装 gh 并已登录、网络正常后重试。账号的登录和切换由用户本人操作。',
      ]
        .filter(Boolean)
        .join('\n'),
    };
  }
  if (login !== GITHUB_LOGIN) {
    return {
      ok: false,
      message: [
        `已拒绝：gh 的当前账号是 ${login || '（空）'}，不是 ${GITHUB_LOGIN}。`,
        `推送凭据走 gh，用错账号会以别的身份推送。请用户本人运行 gh auth switch --user ${GITHUB_LOGIN} 后重试。`,
      ].join('\n'),
    };
  }
  return { ok: true, message: `gh 账号是 ${GITHUB_LOGIN}。` };
}

const USAGE = 'Usage: node scripts/git-hooks.mjs <install|check|pre-commit|pre-push>';

function main() {
  const mode = process.argv[2];
  const cwd = process.cwd();
  /** @type {Record<string, () => { ok: boolean, message: string }>} */
  const modes = {
    install: () => installHooks(cwd),
    check: () => checkHooks(cwd),
    'pre-commit': () => checkCommit(cwd),
    'pre-push': () => checkAccount(),
  };
  const run = mode === undefined ? undefined : modes[mode];
  if (!run) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  const result = run();
  if (result.message) (result.ok ? console.log : console.error)(result.message);
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
