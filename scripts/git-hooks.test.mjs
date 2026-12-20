import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, it as nodeIt } from 'node:test';
import {
  GITHUB_LOGIN,
  HOOKS,
  HOOKS_PATH,
  checkAccount,
  checkHooks,
  findPersonalEmails,
  installHooks,
  isAllowedEmail,
  refuseIdentity,
} from './git-hooks.mjs';

// Starting Git is slow on Windows: every test gets the 30 s budget that the old test config gave.
const it = (/** @type {string} */ name, /** @type {() => void} */ fn) =>
  nodeIt(name, { timeout: 30_000 }, fn);

/** node:test has no `it.each`; this adds a table form (rows spread, %s and %j in titles). */
function each(table) {
  return (name, fn) => {
    for (const row of table) {
      const args = Array.isArray(row) ? row : [row];
      let i = 0;
      const title = name.replace(/%[sj]/g, (m) => {
        const value = args[i++];
        return m === '%j' ? JSON.stringify(value) : String(value);
      });
      it(title, () => fn(...args));
    }
  };
}

const REPO_HOOKS = fileURLToPath(new URL(`../${HOOKS_PATH}`, import.meta.url)).replace(/\\/g, '/');
const SCRIPT = fileURLToPath(new URL('./git-hooks.mjs', import.meta.url));
const BRANCH = 'chore/1-example';
const OWN_EMAIL = `1+${GITHUB_LOGIN}@users.noreply.github.com`;
// Built at run time so this file itself holds no address the pre-commit check would refuse.
const PERSONAL = ['someone', 'mail.example-isp.jp'].join('@');

/**
 * Runs real Git, the way a person or a tool would.
 * @param {string} cwd
 * @param {...string} args
 */
function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...baseEnv, ...gitEnv } });
  return { code: result.status, stdout: result.stdout.trim(), stderr: result.stderr };
}

/**
 * The environment without identity variables: a session that fixes the author through
 * GIT_AUTHOR_EMAIL and the like would otherwise override each test's own configuration.
 */
const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^GIT_(AUTHOR|COMMITTER)_/i.test(name)),
);
/** Extra environment for Git and the hooks it runs; reset before every test. */
/** @type {Record<string, string>} */
let gitEnv = {};
/** @type {string} */
let root;
/** @type {string} */
let repo;
/** @type {string} */
let remote;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'git-hooks-'));
  gitEnv = { TIDEHOOK_GH: fakeGh(`console.log('${GITHUB_LOGIN}');`) };
  repo = join(root, 'repo');
  remote = join(root, 'remote.git');
  git(root, 'init', '--quiet', '--bare', '-b', 'main', remote);
  git(root, 'init', '--quiet', '-b', 'main', repo);
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', OWN_EMAIL);
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'remote', 'add', 'origin', remote);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/**
 * Writes a stand-in for the GitHub CLI that the pre-push check runs instead of gh.
 * @param {string} code the body of a Node script
 */
function fakeGh(code) {
  const file = join(root, `fake-gh-${readdirSync(root).length}.mjs`);
  writeFileSync(file, code);
  return file;
}

/** Uses this repository's real hook files in the temporary repository. */
function enableRepoHooks() {
  git(repo, 'config', 'core.hooksPath', REPO_HOOKS);
}

/** @param {string} name */
function commitFile(name) {
  writeFileSync(join(repo, name), `${name}\n`);
  git(repo, 'add', name);
  return git(repo, 'commit', '--quiet', '-m', `add ${name}`);
}

const remoteHas = (/** @type {string} */ ref) =>
  git(remote, 'rev-parse', '--verify', '--quiet', ref).code === 0;

describe('pre-commit hook', () => {
  beforeEach(enableRepoHooks);

  it('refuses a commit on main and explains what to do instead', () => {
    const result = commitFile('a.txt');
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes('不能在 main 上提交'));
    assert.ok(result.stderr.includes('scripts/workspace.mjs start'));
    assert.notStrictEqual(git(repo, 'rev-parse', '--verify', '--quiet', 'HEAD').code, 0);
  });

  it('allows a commit on an issue branch', () => {
    git(repo, 'switch', '--quiet', '-c', BRANCH);
    assert.strictEqual(commitFile('a.txt').code, 0);
    assert.strictEqual(git(repo, 'log', '-1', '--format=%s').stdout, 'add a.txt');
  });

  it('refuses a merge commit on main, which Git creates without running pre-commit', () => {
    // Two branches that have diverged, so merging one into the other needs a merge commit.
    git(repo, 'switch', '--quiet', '-c', BRANCH);
    commitFile('a.txt');
    git(repo, 'switch', '--quiet', '-c', 'chore/2-other');
    commitFile('b.txt');
    git(repo, 'switch', '--quiet', BRANCH);
    commitFile('c.txt');
    git(repo, 'branch', '--quiet', 'main');
    git(repo, 'switch', '--quiet', 'main');
    const before = git(repo, 'rev-parse', 'HEAD').stdout;

    const result = git(repo, 'merge', '--no-edit', 'chore/2-other');
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes('不能在 main 上提交'));
    assert.strictEqual(git(repo, 'rev-parse', 'HEAD').stdout, before);
  });

  it('refuses an author address that is not the repository noreply address', () => {
    git(repo, 'switch', '--quiet', '-c', BRANCH);
    git(repo, 'config', 'user.email', PERSONAL);
    const result = commitFile('a.txt');
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes(`提交作者的邮箱是 ${PERSONAL}`));
    assert.ok(result.stderr.includes(`提交者的邮箱是 ${PERSONAL}`));
  });

  it('refuses another account noreply address given with --author', () => {
    git(repo, 'switch', '--quiet', '-c', BRANCH);
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    git(repo, 'add', 'a.txt');
    const other = '2+someone-else@users.noreply.github.com';
    const result = git(repo, 'commit', '--quiet', '-m', 'a', `--author=Other <${other}>`);
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes(`提交作者的邮箱是 ${other}`));
    assert.ok(!result.stderr.includes('提交者的邮箱'));
  });

  it('refuses staged lines that hold a personal address and names the file', () => {
    git(repo, 'switch', '--quiet', '-c', BRANCH);
    writeFileSync(join(repo, 'notes.md'), `contact: ${PERSONAL}\nbot: noreply@github.com\n`);
    git(repo, 'add', 'notes.md');
    const result = git(repo, 'commit', '--quiet', '-m', 'notes');
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes(`notes.md: ${PERSONAL}`));
    assert.ok(!result.stderr.includes('noreply@github.com'));
  });

  it('allows removing a line that holds a personal address', () => {
    git(repo, 'switch', '--quiet', '-c', BRANCH);
    writeFileSync(join(repo, 'old.md'), `${PERSONAL}\n`);
    git(repo, 'add', 'old.md');
    assert.strictEqual(git(repo, 'commit', '--quiet', '--no-verify', '-m', 'old').code, 0);
    writeFileSync(join(repo, 'old.md'), 'gone\n');
    git(repo, 'add', 'old.md');
    assert.strictEqual(git(repo, 'commit', '--quiet', '-m', 'clean up').code, 0);
  });
});

describe('pre-push hook', () => {
  beforeEach(() => {
    enableRepoHooks();
    git(repo, 'switch', '--quiet', '-c', BRANCH);
    commitFile('a.txt');
  });

  it('allows pushing an issue branch by name', () => {
    assert.strictEqual(git(repo, 'push', '--quiet', '-u', 'origin', BRANCH).code, 0);
    assert.strictEqual(remoteHas(`refs/heads/${BRANCH}`), true);
  });

  it('refuses `git push origin HEAD:main` from an issue branch', () => {
    const result = git(repo, 'push', 'origin', 'HEAD:main');
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes('不能推送到 main'));
    assert.strictEqual(remoteHas('refs/heads/main'), false);
  });

  it('refuses `git push origin HEAD` while the current branch is main', () => {
    // The 2026-11-13 incident: another session switched the shared checkout to main.
    git(repo, 'switch', '--quiet', '-c', 'main');
    const result = git(repo, 'push', '-u', 'origin', 'HEAD');
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes('不能推送到 main'));
    assert.strictEqual(remoteHas('refs/heads/main'), false);
  });

  it('refuses deleting main on the remote', () => {
    assert.strictEqual(git(repo, 'push', '--quiet', '--no-verify', 'origin', 'HEAD:main').code, 0);
    const result = git(repo, 'push', 'origin', ':main');
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes('不能推送到 main'));
    assert.strictEqual(remoteHas('refs/heads/main'), true);
  });

  it('refuses the push when gh is signed in as another account', () => {
    gitEnv.TIDEHOOK_GH = fakeGh("console.log('someone-else');");
    const result = git(repo, 'push', '-u', 'origin', BRANCH);
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes('gh 的当前账号是 someone-else'));
    assert.strictEqual(remoteHas(`refs/heads/${BRANCH}`), false);
  });

  it('refuses the push when gh cannot tell the account', () => {
    gitEnv.TIDEHOOK_GH = fakeGh("console.error('offline'); process.exit(1);");
    const result = git(repo, 'push', '-u', 'origin', BRANCH);
    assert.notStrictEqual(result.code, 0);
    assert.ok(result.stderr.includes('gh api user 失败'));
    assert.ok(result.stderr.includes('offline'));
    assert.strictEqual(remoteHas(`refs/heads/${BRANCH}`), false);
  });

  it('refuses the whole push when main is one of several targets', () => {
    const result = git(repo, 'push', 'origin', BRANCH, 'HEAD:main');
    assert.notStrictEqual(result.code, 0);
    assert.strictEqual(remoteHas(`refs/heads/${BRANCH}`), false);
  });
});

describe('git-hooks.mjs', () => {
  /** Gives the temporary repository its own (empty) hook files, as a fresh clone would have. */
  function addHookFiles() {
    mkdirSync(join(repo, HOOKS_PATH));
    for (const hook of HOOKS) writeFileSync(join(repo, HOOKS_PATH, hook), '#!/bin/sh\n');
  }

  it('check fails until install has run, then passes', () => {
    addHookFiles();
    assert.strictEqual(checkHooks(repo).ok, false);
    assert.strictEqual(installHooks(repo).ok, true);
    assert.strictEqual(git(repo, 'config', '--get', 'core.hooksPath').stdout, HOOKS_PATH);
    assert.strictEqual(checkHooks(repo).ok, true);
  });

  it('check fails when a hook file is missing', () => {
    addHookFiles();
    rmSync(join(repo, HOOKS_PATH, 'pre-commit'));
    installHooks(repo);
    const result = checkHooks(repo);
    assert.strictEqual(result.ok, false);
    assert.ok(result.message.includes('pre-commit'));
  });

  it('install leaves a repository without a .githooks directory alone', () => {
    // An unrelated repository that merely contains a copy of this project.
    const result = installHooks(repo);
    assert.strictEqual(result.ok, true);
    assert.ok(result.message.includes(`No ${HOOKS_PATH} directory`));
    assert.strictEqual(git(repo, 'config', '--get', 'core.hooksPath').stdout, '');
  });

  it("lists every hook file this repository's .githooks contains", () => {
    assert.deepStrictEqual(readdirSync(REPO_HOOKS).sort(), [...HOOKS].sort());
  });

  it('install covers every worktree of the repository', () => {
    addHookFiles();
    git(repo, 'switch', '--quiet', '-c', BRANCH);
    git(repo, 'add', HOOKS_PATH);
    git(repo, 'commit', '--quiet', '-m', 'add hooks');
    const worktree = join(root, 'repo-2');
    git(repo, 'worktree', 'add', '--quiet', '-b', 'chore/2-other', worktree);
    installHooks(repo);
    assert.strictEqual(checkHooks(worktree).ok, true);
  });

  it('install does nothing, successfully, outside a repository', () => {
    const outside = join(root, 'plain');
    mkdirSync(outside);
    // GIT_CEILING_DIRECTORIES stops Git from finding a repository above the temp directory.
    const result = spawnSync(process.execPath, [SCRIPT, 'install'], {
      cwd: outside,
      encoding: 'utf8',
      env: { ...process.env, GIT_CEILING_DIRECTORIES: root },
    });
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes('Not a Git work tree'));
  });

  each([['unknown'], [undefined]])('exits 2 with usage for mode %s', (mode) => {
    const result = spawnSync(process.execPath, mode ? [SCRIPT, mode] : [SCRIPT], {
      encoding: 'utf8',
    });
    assert.strictEqual(result.status, 2);
    assert.match(
      result.stderr,
      /^Usage: node scripts\/git-hooks\.mjs <install\|check\|pre-commit\|pre-push>/,
    );
  });
});

describe('identity and e-mail rules', () => {
  each([
    [OWN_EMAIL, true],
    [`${GITHUB_LOGIN}@users.noreply.github.com`, true],
    ['2+someone-else@users.noreply.github.com', false],
    [PERSONAL, false],
    ['', false],
  ])('refuseIdentity accepts only the repository account: %s → %s', (email, accepted) => {
    const reason = refuseIdentity('作者', `Name <${email}> 1700000000 +0900`);
    assert.strictEqual(reason === undefined, accepted);
  });

  each([
    ['noreply@anthropic.com', true],
    ['NoReply@GitHub.com', true],
    ['2+someone-else@users.noreply.github.com', true],
    ['player@example.org', true],
    ['player@lab.test', true],
    ['player@host.invalid', true],
    [PERSONAL, false],
    [['player', 'example.co.jp'].join('@'), false],
    [['player', 'notexample.com'].join('@'), false],
  ])('isAllowedEmail %s → %s', (email, allowed) => {
    assert.strictEqual(isAllowedEmail(email), allowed);
  });

  it('findPersonalEmails reads only added lines inside hunks', () => {
    const diff = [
      'diff --git a/a.md b/a.md',
      '--- a/a.md',
      '+++ b/a.md',
      '@@ -1 +1,2 @@',
      `-old ${PERSONAL}`,
      `+new ${PERSONAL} and player@example.com`,
      '+++ not a header inside a hunk',
      'diff --git a/b.md b/b.md',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/b.md',
      '@@ -0,0 +1 @@',
      '+see prettier@3.10.3 and actions/checkout@v7',
    ].join('\n');
    assert.deepStrictEqual(findPersonalEmails(diff), [{ file: 'a.md', email: PERSONAL }]);
  });

  /**
   * @param {{ status: number | null, stdout?: string, stderr?: string, error?: Error }} result
   * @returns {any}
   */
  const runReturning = (result) => () => ({ stdout: '', stderr: '', ...result });

  it('checkAccount passes only for the repository account', () => {
    assert.strictEqual(
      checkAccount({ env: {}, run: runReturning({ status: 0, stdout: `${GITHUB_LOGIN}\n` }) }).ok,
      true,
    );
    const other = checkAccount({
      env: {},
      run: runReturning({ status: 0, stdout: 'someone-else' }),
    });
    assert.strictEqual(other.ok, false);
    assert.ok(other.message.includes('someone-else'));
  });

  it('checkAccount refuses when gh is missing', () => {
    const result = checkAccount({
      env: {},
      run: runReturning({ status: null, error: new Error('spawn gh ENOENT') }),
    });
    assert.strictEqual(result.ok, false);
    assert.ok(result.message.includes('ENOENT'));
  });

  it('checkAccount asks gh for the login', () => {
    /** @type {unknown[]} */
    const calls = [];
    /** @type {any} */
    const run = (/** @type {string} */ command, /** @type {string[]} */ args) => {
      calls.push([command, args]);
      return { status: 0, stdout: GITHUB_LOGIN, stderr: '' };
    };
    checkAccount({ env: {}, run });
    assert.deepStrictEqual(calls, [['gh', ['api', 'user', '--jq', '.login']]]);
  });
});
