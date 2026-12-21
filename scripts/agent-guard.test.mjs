import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import {
  askPrototypeEdit,
  decideToolCall,
  describeRole,
  describeUnfinished,
  describeWorkspace,
  entry,
  fromMsysPath,
  hookOutput,
  mergedBranches,
  parseStatements,
  patchPaths,
  placeByPath,
  placeOf,
  readToolCall,
  refuseCommand,
  refuseEdit,
  unfinishedWorktrees,
} from './agent-guard.mjs';
import { issueOfBranch, listWorktrees } from './workspace.mjs';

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

const SCRIPT = fileURLToPath(new URL('./agent-guard.mjs', import.meta.url));
const REPO = dirname(dirname(SCRIPT));

// A made-up layout, so the rules can be tested without real repositories:
// the primary checkout, the worktree of issue 42, and a directory of some other project.
const PRIMARY = resolve('/work/repo');
const WORKTREE = resolve('/work/repo-42');
const OTHER = resolve('/work/other-project');
// The same directories as they are written in a Bash command: with forward slashes.
const slashes = (/** @type {string} */ path) => path.split(sep).join('/');
const P = slashes(PRIMARY);
const W = slashes(WORKTREE);
const O = slashes(OTHER);

/** @param {string} dir */
function place(dir) {
  const path = resolve(dir);
  const inside = (/** @type {string} */ root) => path === root || path.startsWith(root + sep);
  if (inside(WORKTREE)) return 'worktree';
  if (inside(PRIMARY)) return 'primary';
  return 'elsewhere';
}

const inPrimary = (/** @type {string} */ command) => refuseCommand(command, PRIMARY, place);
const inWorktree = (/** @type {string} */ command) => refuseCommand(command, WORKTREE, place);
const inOther = (/** @type {string} */ command) => refuseCommand(command, OTHER, place);

describe('parseStatements', () => {
  it('splits at &&, ||, ;, | and line breaks, and drops quotes', () => {
    assert.deepStrictEqual(parseStatements('cd "a b" && git status; echo \'x y\' | cat\nls'), [
      ['cd', 'a b'],
      ['git', 'status'],
      ['echo', 'x y'],
      ['cat'],
      ['ls'],
    ]);
  });

  it('ignores the body of a here-document and of a PowerShell here-string', () => {
    const bash = "cat > msg.txt <<'EOF'\ngit push origin main\nEOF\ngit status";
    assert.deepStrictEqual(parseStatements(bash), [
      ['cat', '>', 'msg.txt'],
      ['git', 'status'],
    ]);
    const powershell = "Set-Content msg.txt @'\ngit push origin main\n'@\ngit status";
    assert.deepStrictEqual(parseStatements(powershell), [
      ['Set-Content', 'msg.txt', ''],
      ['git', 'status'],
    ]);
  });
});

describe('in the primary checkout', () => {
  each([
    'git commit -m x',
    'git switch -c fix/1-x',
    'git checkout main',
    'git stash',
    'git reset --hard HEAD~1',
    'git merge fix/1-x',
    'git pull',
    'git add -A && git commit -m x',
    'git -c user.name=x commit -m y',
    'GIT_EDITOR=true git rebase main',
    '(git commit -m x)',
    'git merge --ff-only chore/1-port-workflow-tooling',
    'git merge --ff-only origin/main fix/7-x',
    'git pull --ff-only origin fix/7-x',
    'git pull --ff-only . fix/7-x',
  ])('refuses %s', (command) => {
    const reason = inPrimary(command);
    assert.ok(reason.includes('不能在主目录里运行 git'));
    assert.ok(reason.includes('/start'));
  });

  each([
    'git status',
    'git fetch origin --prune',
    'git pull --ff-only',
    'git pull --ff-only origin',
    'git pull --ff-only origin main',
    'git merge --ff-only origin/main',
    'git worktree add ../repo-7 -b fix/7-x origin/main',
    'git branch -D fix/7-x',
    'git log --oneline -3',
    'node scripts/workspace.mjs start 7 fix x',
    'echo "git commit is only text here"',
  ])('allows %s', (command) => {
    assert.strictEqual(inPrimary(command), undefined);
  });

  // Uses of a state-changing subcommand that only look, try or explain (Wakarito #47).
  each([
    'git stash list',
    'git stash show',
    'git stash show -p stash@{0}',
    'git clean -n',
    'git clean -nd',
    'git clean --dry-run',
    'git add --dry-run .',
    'git add -n .',
    'git rm --dry-run x',
    'git mv -n a b',
    'git commit --dry-run',
    'git commit --dry-run -m x',
    'git clean -n -e build',
    'git apply --check x.patch',
    'git apply --stat x.patch',
    'git checkout --help',
    'git reset -h',
    'git merge --help',
    'git restore --help',
    'git branch -m --help',
  ])('allows the read-only %s', (command) => {
    assert.strictEqual(inPrimary(command), undefined);
  });

  each([
    'git stash',
    'git stash pop',
    'git stash push -m wip',
    'git stash drop',
    'git clean -fd',
    'git clean -f',
    'git add .',
    'git apply x.patch',
    'git apply --check --apply x.patch',
    'git commit -m x',
    // In `git commit`, -n means --no-verify (skip the hooks), not a dry run.
    'git commit -n -m x',
    'git reset --hard',
    // After `--` come file names, which may look like options.
    'git add -- --dry-run',
    'git rm -- -n',
    'git stash -- list',
    // The word after an option that takes a value is the value, here the commit message.
    'git commit -m --dry-run',
    'git commit -m --help',
    'git commit -am -h',
    'git commit --message --dry-run',
    'git clean -fd -e -n',
    'git stash push -m list',
  ])('still refuses %s', (command) => {
    assert.ok(inPrimary(command).includes('不能在主目录里运行 git'));
  });

  it('refuses a bare push, because the current branch there is main', () => {
    assert.ok(inPrimary('git push').includes('不能从这里推送'));
    assert.ok(inPrimary('git push origin').includes('不能从这里推送'));
  });
});

describe('which directory a command runs in', () => {
  it('follows cd, also in Git Bash and PowerShell spellings', () => {
    assert.strictEqual(inPrimary(`cd ${W} && git commit -m x`), undefined);
    assert.ok(inWorktree(`cd ${P} && git commit -m x`).includes('不能在主目录里运行'));
    // PowerShell paths use backslashes, which are not escape characters there.
    const powershell = `Set-Location ${WORKTREE}; git commit -m x`;
    assert.strictEqual(refuseCommand(powershell, PRIMARY, place, 'powershell'), undefined);
    assert.ok(inWorktree('cd ../repo && git switch -c x').includes('不能在主目录里运行'));
  });

  it('follows git -C', () => {
    assert.ok(inWorktree(`git -C ${P} commit -m x`).includes('不能在主目录里运行'));
    assert.strictEqual(inPrimary(`git -C ${W} commit -m x`), undefined);
  });

  it('reads the Git Bash spelling /f/dir as F:/dir, on Windows only', () => {
    assert.strictEqual(fromMsysPath('/f/src/tidehook', 'win32'), 'f:/src/tidehook');
    assert.strictEqual(fromMsysPath('/f', 'win32'), 'f:/');
    assert.strictEqual(fromMsysPath('/home/runner/work', 'win32'), '/home/runner/work');
    assert.strictEqual(fromMsysPath('/f/src/tidehook', 'linux'), '/f/src/tidehook');
  });

  it('judges the statement after a cd in the directory the cd names', () => {
    const seen = /** @type {string[]} */ ([]);
    refuseCommand(`cd ${W} && git status`, OTHER, (dir) => {
      seen.push(dir);
      return 'elsewhere';
    });
    assert.deepStrictEqual(seen, [WORKTREE]);
  });

  it('leaves other repositories alone', () => {
    assert.strictEqual(inOther('git commit -m x && git push origin main'), undefined);
    assert.strictEqual(inPrimary(`cd ${O} && git push --force origin main`), undefined);
  });

  it('stops judging by place when the text does not say where a cd leads', () => {
    assert.strictEqual(inPrimary('cd "$WORKTREE" && git commit -m x'), undefined);
    assert.strictEqual(inPrimary('cd ~/somewhere && git commit -m x'), undefined);
    assert.strictEqual(inPrimary('cd - && git commit -m x'), undefined);
    // Rules that do not depend on the place still apply.
    assert.ok(inPrimary('cd "$WORKTREE" && gh auth switch').includes('由用户本人操作'));
  });

  it('returns to the earlier directory on popd', () => {
    const command = `pushd ${W}; npm test; popd; git commit -m x`;
    assert.ok(inPrimary(command).includes('不能在主目录里运行'));
    assert.strictEqual(inPrimary(`pushd ${W}; git commit -m x; popd`), undefined);
  });
});

describe('how a command can be written', () => {
  each([
    'command git commit -m x',
    'env GIT_EDITOR=true git commit -m x',
    '"C:/Program Files/Git/cmd/git.exe" commit -m x',
    'git.exe commit -m x',
    'git clean -fdx',
    'git branch -f main abc1234',
    'git branch -m main old-main',
  ])('still refuses %s in the primary checkout', (command) => {
    assert.ok(inPrimary(command).includes('不能在主目录里运行 git'));
  });

  it('does not split at a separator inside a string with escaped quotes', () => {
    assert.strictEqual(inPrimary('echo "say \\"hi\\"; git commit is only text"'), undefined);
    const powershell = 'Write-Output "say `"hi`"; git commit is only text"';
    assert.strictEqual(refuseCommand(powershell, PRIMARY, place, 'powershell'), undefined);
  });

  it('skips comments, so an apostrophe in one cannot hide the next line', () => {
    assert.ok(
      inWorktree("# don't forget the tests\ngit push origin main").includes('不能推送到 main'),
    );
    assert.strictEqual(inPrimary('git status # then git commit'), undefined);
  });

  it('joins a line that ends with an escaped line break', () => {
    assert.ok(inWorktree('git push \\\n  origin main').includes('不能推送到 main'));
  });
});

describe('pushing', () => {
  it('allows pushing an issue branch by name from its worktree', () => {
    assert.strictEqual(inWorktree('git push -u origin chore/42-claude-hooks'), undefined);
    assert.strictEqual(
      inWorktree('git push --force-with-lease origin chore/42-claude-hooks'),
      undefined,
    );
    assert.strictEqual(inWorktree('git push --dry-run origin chore/42-claude-hooks'), undefined);
  });

  each([
    ['git push origin main', '不能推送到 main'],
    ['git push origin HEAD:main', '不能推送到 main'],
    ['git push origin :main', '不能推送到 main'],
    ['git push origin fix/1-x:refs/heads/main', '不能推送到 main'],
    ['git push -u origin HEAD', '不写 HEAD'],
    ['git push --force origin fix/1-x', '--force-with-lease'],
    ['git push -f origin fix/1-x', '--force-with-lease'],
    ['git push -uf origin fix/1-x', '--force-with-lease'],
    ['git push origin +fix/1-x', '--force-with-lease'],
    ['git push --all origin', '--all'],
    ['git push --mirror', '--all'],
  ])('refuses %s from a worktree', (command, reason) => {
    assert.ok(inWorktree(command).includes(reason));
  });
});

describe('gh', () => {
  each(['gh auth switch', 'gh auth login --web', 'gh auth logout'])(
    'refuses %s everywhere',
    (command) => {
      assert.ok(inWorktree(command).includes('由用户本人操作'));
      assert.ok(inOther(command).includes('由用户本人操作'));
    },
  );

  it('refuses merging a pull request of this repository', () => {
    assert.ok(inWorktree('gh pr merge 45 --squash').includes('合并 PR 由用户执行'));
    assert.ok(inPrimary('gh pr merge').includes('合并 PR 由用户执行'));
    assert.strictEqual(inOther('gh pr merge 3'), undefined);
    assert.ok(
      inWorktree('gh -R koukenhouhome/tidehook pr merge 45').includes('合并 PR 由用户执行'),
    );
    assert.ok(
      inWorktree('gh --repo koukenhouhome/tidehook pr merge 45').includes('合并 PR 由用户执行'),
    );
  });

  each(['gh auth status', 'gh pr create --base main', 'gh pr view 45', 'gh api user'])(
    'allows %s',
    (command) => {
      assert.strictEqual(inWorktree(command), undefined);
    },
  );
});

describe('refuseEdit', () => {
  const tracked = () => false;

  it('refuses a file of the primary checkout, given as an absolute or a relative path', () => {
    assert.ok(
      refuseEdit(join(PRIMARY, 'docs', 'a.md'), WORKTREE, place, tracked).includes(
        '不能编辑主目录里的文件',
      ),
    );
    assert.ok(refuseEdit('docs/a.md', PRIMARY, place, tracked).includes('不能编辑主目录里的文件'));
  });

  it('allows files in a worktree and outside the repository', () => {
    assert.strictEqual(
      refuseEdit(join(WORKTREE, 'docs', 'a.md'), PRIMARY, place, tracked),
      undefined,
    );
    assert.strictEqual(refuseEdit(join(OTHER, 'notes.md'), PRIMARY, place, tracked), undefined);
  });

  it('allows a file that Git ignores in the primary checkout', () => {
    const file = join(PRIMARY, '.claude', 'settings.local.json');
    assert.strictEqual(
      refuseEdit(file, PRIMARY, place, () => true),
      undefined,
    );
  });
});

describe('askPrototypeEdit', () => {
  /** @param {string} dir */
  const rootOf = (dir) => {
    const here = place(dir);
    if (here === 'elsewhere') return undefined;
    return here === 'worktree' ? WORKTREE : PRIMARY;
  };

  it('asks before an edit of the prototype in a worktree', () => {
    const question = askPrototypeEdit(join(WORKTREE, 'prototype', 'game.js'), WORKTREE, rootOf);
    assert.ok(question?.includes('冻结的原型'));
    assert.ok(question?.includes('ADR 0005'));
  });

  it('resolves a relative path and a Git Bash path the same way', () => {
    assert.ok(askPrototypeEdit('prototype/check.cjs', WORKTREE, rootOf));
    assert.ok(askPrototypeEdit(`${W}/prototype/new-file.js`, PRIMARY, rootOf));
  });

  each([
    [join(WORKTREE, 'packages', 'core', 'prototype.ts')],
    [join(WORKTREE, 'docs', 'prototype', 'notes.md')],
    [join(WORKTREE, 'prototype-notes.md')],
    [join(OTHER, 'prototype', 'game.js')],
  ])('does not ask for %s', (file) => {
    assert.strictEqual(askPrototypeEdit(file, WORKTREE, rootOf), undefined);
  });

  it('ignores letter case on Windows only', () => {
    const question = askPrototypeEdit(join(WORKTREE, 'Prototype', 'game.js'), WORKTREE, rootOf);
    assert.strictEqual(question !== undefined, process.platform === 'win32');
  });

  it('recognises the real prototype of this repository', () => {
    assert.ok(askPrototypeEdit(join(REPO, 'prototype', 'game.js'), REPO));
    assert.strictEqual(askPrototypeEdit(join(REPO, 'README.md'), REPO), undefined);
  });
});

describe('issueOfBranch', () => {
  it('reads the issue number from a branch named <type>/<number>-<name>', () => {
    assert.strictEqual(issueOfBranch('chore/50-session-per-issue'), 50);
    assert.strictEqual(issueOfBranch('fix/7-popup-missing'), 7);
  });

  it('gives nothing for names that do not follow the convention', () => {
    for (const branch of ['main', 'claude/quirky-name', 'fix/popup-missing', 'fix/0-x', '50-x']) {
      assert.strictEqual(issueOfBranch(branch), undefined, branch);
    }
    assert.strictEqual(issueOfBranch('（游离的 HEAD）'), undefined);
  });
});

describe('describeRole', () => {
  it('calls a session in the primary checkout the coordinating session', () => {
    const line = describeRole('primary', 'main');
    assert.ok(line.includes('调度会话'));
    assert.ok(line.includes('当前目录是主目录，分支：main'));
    assert.ok(line.includes('默认做法，不强制'));
    assert.ok(!line.includes('专属会话，只处理'));
  });

  it("calls a session in a worktree the issue's own session, with the issue number", () => {
    const line = describeRole('worktree', 'chore/50-session-per-issue');
    assert.ok(line.includes('这是 Issue #50 的专属会话，只处理这个 Issue'));
    assert.ok(line.includes('分支：chore/50-session-per-issue'));
    assert.ok(!line.includes('调度会话'));
    assert.ok(!line.includes('读不出 Issue 编号'));
  });

  it('falls back to a line without a number when the branch name has none', () => {
    for (const branch of ['claude/quirky-name', '（游离的 HEAD）']) {
      const line = describeRole('worktree', branch);
      assert.ok(line.includes('这是一个 Issue 的专属会话'));
      assert.ok(line.includes('读不出 Issue 编号'));
      assert.ok(!line.includes('#'));
    }
  });
});

describe('unfinishedWorktrees', () => {
  const worktrees = [
    { path: PRIMARY, branch: 'main' },
    { path: WORKTREE, branch: 'feat/42-merged-already' },
    { path: resolve('/work/repo-43'), branch: 'fix/43-still-open' },
    { path: resolve('/work/repo-44'), branch: undefined },
    { path: resolve('/work/repo-45'), branch: 'claude/no-number' },
  ];

  it('lists the worktrees whose branch has a merged pull request', () => {
    const merged = ['feat/42-merged-already', 'claude/no-number', 'docs/9-long-gone'];
    assert.deepStrictEqual(unfinishedWorktrees(worktrees, merged, PRIMARY), [
      { path: WORKTREE, branch: 'feat/42-merged-already', issue: 42 },
      { path: resolve('/work/repo-45'), branch: 'claude/no-number', issue: undefined },
    ]);
  });

  it('never lists the primary checkout, main or a detached worktree', () => {
    const merged = ['main', 'feat/42-merged-already'];
    const odd = [
      { path: PRIMARY, branch: 'feat/42-merged-already' },
      { path: resolve('/work/repo-44'), branch: undefined },
      { path: resolve('/work/repo-46'), branch: 'main' },
    ];
    assert.deepStrictEqual(unfinishedWorktrees(odd, merged, PRIMARY), []);
  });

  it('lists nothing when nothing is merged', () => {
    assert.deepStrictEqual(unfinishedWorktrees(worktrees, [], PRIMARY), []);
  });
});

describe('describeUnfinished', () => {
  it('says nothing when every worktree is still in use', () => {
    assert.deepStrictEqual(describeUnfinished([]), []);
  });

  it('suggests /done with the issue number, and asks when there is none', () => {
    const lines = describeUnfinished([
      { path: WORKTREE, branch: 'feat/42-merged-already', issue: 42 },
      { path: OTHER, branch: 'claude/no-number', issue: undefined },
    ]);
    assert.ok(lines[0].includes('已有合并的 PR，但还没有收尾'));
    assert.ok(lines[0].includes('不要自己运行'));
    assert.ok(lines[1].includes('/done 42'));
    assert.ok(lines[1].includes(WORKTREE));
    assert.ok(lines[2].includes('读不出 Issue 编号'));
  });
});

describe('mergedBranches', () => {
  /**
   * A stand-in for spawnSync that records the call and returns a fixed result.
   * @param {Partial<{ status: number | null, stdout: string, error: Error }>} result
   * @param {unknown[][]} [calls]
   */
  const fake = (result, calls = []) =>
    /** @type {any} */ (
      (/** @type {unknown[]} */ ...args) => {
        calls.push(args);
        return { status: 0, stdout: '', ...result };
      }
    );

  it('asks GitHub once, with a timeout, and returns the head branch names', () => {
    /** @type {unknown[][]} */
    const calls = [];
    const stdout = JSON.stringify([{ headRefName: 'feat/42-a' }, { headRefName: 'fix/43-b' }]);
    assert.deepStrictEqual(mergedBranches(PRIMARY, fake({ stdout }, calls)), [
      'feat/42-a',
      'fix/43-b',
    ]);
    assert.strictEqual(calls.length, 1);
    const [command, args, options] = /** @type {[string, string[], { timeout: number }]} */ (
      calls[0]
    );
    assert.strictEqual(command, 'gh');
    assert.deepStrictEqual(args.slice(0, 4), ['pr', 'list', '--state', 'merged']);
    assert.ok(options.timeout > 0);
    assert.ok(options.timeout < 15000);
  });

  it('gives up quietly when gh is missing, signed out, too slow or prints nonsense', () => {
    const failures = [
      { status: null, error: Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }) },
      { status: 1, stdout: '' },
      {
        status: null,
        error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }),
      },
      { status: 0, stdout: 'not json' },
      { status: 0, stdout: '{"headRefName":"feat/42-a"}' },
    ];
    for (const failure of failures) {
      assert.strictEqual(
        mergedBranches(PRIMARY, fake(failure)),
        undefined,
        JSON.stringify(failure),
      );
    }
  });

  it('skips entries without a branch name', () => {
    const stdout = JSON.stringify([{ headRefName: 'feat/42-a' }, {}, null, { headRefName: 7 }]);
    assert.deepStrictEqual(mergedBranches(PRIMARY, fake({ stdout })), ['feat/42-a']);
  });
});

describe('with the real repository', () => {
  it('starts the description with the role of the session', () => {
    // CI runs in the primary checkout, a developer usually in a worktree: accept either, but
    // expect exactly the line for this checkout's own branch.
    const head = spawnSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], {
      cwd: REPO,
      encoding: 'utf8',
    });
    const branch = head.stdout.trim() || '（游离的 HEAD）';
    const here = placeOf(REPO) === 'primary' ? 'primary' : 'worktree';
    const description = describeWorkspace(REPO, { merged: () => undefined });
    assert.strictEqual(description?.split('\n')[1], describeRole(here, branch));
  });

  it('recognises its own checkout and nothing else', () => {
    assert.ok(['primary', 'worktree'].includes(placeOf(REPO)));
    assert.strictEqual(placeOf(join(REPO, 'scripts', 'not', 'created', 'yet')), placeOf(REPO));
    assert.strictEqual(placeOf(tmpdir()), 'elsewhere');
  });

  it('describes the workspace inside the repository and stays silent outside', () => {
    const offline = { merged: () => undefined };
    assert.ok(describeWorkspace(REPO, offline).includes('工作树列表'));
    assert.strictEqual(describeWorkspace(tmpdir(), offline), undefined);
  });

  it('asks GitHub about merged branches only in the primary checkout', () => {
    /** @type {string[]} */
    const asked = [];
    const merged = (/** @type {string} */ cwd) => {
      asked.push(cwd);
      return undefined;
    };
    const description = describeWorkspace(REPO, { merged });
    // When GitHub cannot be asked, the rest of the description is unchanged.
    assert.ok(description.includes('工作树列表'));
    assert.ok(!description.includes('还没有收尾'));
    if (placeOf(REPO) === 'worktree') assert.deepStrictEqual(asked, []);
  });
});

describe('with isolated real Git worktrees', () => {
  it('reports merged but not open worktrees, and guards registered checkouts even when a Git query fails', async (t) => {
    // The Windows sandbox may not own the user's actual main checkout. Exercise real Git in a
    // repository owned by the test process instead, independent of the host's worktree layout.
    const temp = realpathSync.native(tmpdir());
    const root = realpathSync.native(mkdtempSync(join(temp, 'agent-guard-')));
    t.after(() => {
      assert.strictEqual(dirname(root), temp);
      assert.ok(basename(root).startsWith('agent-guard-'));
      rmSync(root, { recursive: true, force: true });
    });
    const primary = join(root, 'repo');
    const merged = join(root, 'repo-42');
    const open = join(root, 'repo-43');
    const other = join(root, 'repo-420');
    const git = (cwd, ...args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.strictEqual(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git(root, 'init', '--quiet', '-b', 'main', primary);
    git(primary, 'config', 'user.name', 'Test');
    git(primary, 'config', 'user.email', 'test@example.com');
    git(primary, 'config', 'commit.gpgsign', 'false');
    mkdirSync(join(primary, 'scripts'));
    for (const file of ['agent-guard.mjs', 'workspace.mjs']) {
      copyFileSync(join(REPO, 'scripts', file), join(primary, 'scripts', file));
    }
    mkdirSync(join(primary, 'prototype'));
    writeFileSync(join(primary, 'prototype', 'fixture.txt'), 'frozen\n');
    git(primary, 'add', '.');
    git(primary, 'commit', '--quiet', '-m', 'fixture');
    git(primary, 'worktree', 'add', '--quiet', '-b', 'chore/42-merged', merged);
    git(primary, 'worktree', 'add', '--quiet', '-b', 'chore/43-open', open);
    git(root, 'init', '--quiet', other);
    assert.strictEqual(listWorktrees(merged).length, 3);

    // Import the guard from the fixture checkout so its own repository is the fixture.
    const guard = await import(pathToFileURL(join(merged, 'scripts', 'agent-guard.mjs')).href);
    const description = guard.describeWorkspace(primary, {
      merged: () => ['main', 'chore/42-merged'],
    });
    assert.ok(description.includes('还没有收尾'));
    assert.ok(description.includes('（chore/42-merged）'));
    assert.doesNotMatch(description, /（main）|（chore\/43-open）/);
    assert.ok(!guard.describeWorkspace(primary, { merged: () => [] }).includes('还没有收尾'));
    assert.ok(
      !guard
        .describeWorkspace(merged, { merged: () => ['chore/42-merged'] })
        .includes('还没有收尾'),
    );

    // Exercise the real command-line JSON protocol separately from automatic app delivery.
    const event = (mode, input) => {
      const result = spawnSync(
        process.execPath,
        [join(merged, 'scripts', 'agent-guard.mjs'), 'codex', mode],
        { cwd: merged, input: JSON.stringify(input), encoding: 'utf8' },
      );
      assert.strictEqual(result.status, 0, result.stderr);
      return JSON.parse(result.stdout).hookSpecificOutput;
    };
    const session = (cwd) => event('session-start', { cwd, hook_event_name: 'SessionStart' });
    assert.ok(
      session(primary).additionalContext.includes(guard.describeRole('primary', 'main', 'codex')),
    );
    assert.ok(
      session(merged).additionalContext.includes(
        guard.describeRole('worktree', 'chore/42-merged', 'codex'),
      ),
    );

    const patch = (file) => ({ files: [file], commands: [] });
    const frozen = join(open, 'prototype', 'new', 'fixture.txt');
    assert.strictEqual(guard.decideToolCall('codex', patch(frozen), merged)?.decision, 'remind');
    assert.strictEqual(guard.decideToolCall('claude', patch(frozen), merged)?.decision, 'ask');
    assert.strictEqual(guard.placeOf(other), 'elsewhere');
    const preTool = (tool_name, tool_input) =>
      event('pre-tool', { cwd: merged, tool_name, tool_input });
    assert.strictEqual(
      preTool('Bash', { command: 'git switch -c example', workdir: primary }).permissionDecision,
      'deny',
    );
    assert.strictEqual(
      preTool('Bash', { command: 'git push origin main' }).permissionDecision,
      'deny',
    );
    assert.ok(
      preTool('apply_patch', {
        command: `*** Begin Patch\n*** Add File: ${frozen}\n+x\n*** End Patch`,
      }).additionalContext.includes('冻结的原型'),
    );

    // Simulate an unreadable target while keeping the actual git worktree list query intact.
    const unavailable = () => ({ ok: false, stdout: '' });
    const fallbackDescription = guard.describeWorkspace(primary, {
      query: unavailable,
      merged: () => undefined,
    });
    assert.ok(fallbackDescription.includes(guard.describeRole('primary', 'main')));
    assert.ok(fallbackDescription.includes('不应视为干净'));
    assert.ok(fallbackDescription.includes('登记信息'));
    assert.ok(!fallbackDescription.includes('主目录不在 main 上'));
    assert.ok(
      guard
        .describeWorkspace(open, { query: unavailable })
        .includes(guard.describeRole('worktree', 'chore/43-open')),
    );
    const deps = {
      place: (dir) => guard.placeOf(dir, unavailable),
      rootOf: (dir) => guard.checkoutRoot(dir, unavailable),
    };
    assert.strictEqual(
      guard.decideToolCall('codex', patch(frozen), merged, deps)?.decision,
      'remind',
    );
    assert.strictEqual(
      guard.decideToolCall('claude', patch(frozen), merged, deps)?.decision,
      'ask',
    );
    assert.strictEqual(
      guard.decideToolCall('codex', patch(join(primary, 'prototype', 'fixture.txt')), merged, deps)
        ?.decision,
      'deny',
    );
    assert.strictEqual(
      guard.decideToolCall('codex', patch(join(other, 'prototype', 'fixture.txt')), merged, deps),
      undefined,
    );
    assert.strictEqual(
      guard.decideToolCall('codex', patch(join(open, 'docs', 'fixture.txt')), merged, deps),
      undefined,
    );
  });
});

describe('command line', () => {
  /**
   * Runs the script the way the agents do: the event as JSON on stdin.
   * @param {string} mode
   * @param {string} stdin
   * @param {string} [agent]
   */
  function hook(mode, stdin, agent = 'claude') {
    const result = spawnSync(process.execPath, [SCRIPT, agent, mode], {
      input: stdin,
      encoding: 'utf8',
    });
    return { code: result.status, stdout: result.stdout.trim(), stderr: result.stderr };
  }
  const event = (/** @type {Record<string, unknown>} */ toolInput, toolName = 'Bash') =>
    JSON.stringify({ cwd: tmpdir(), tool_name: toolName, tool_input: toolInput });

  it('pre-tool prints a deny decision and exits 0', () => {
    const { code, stdout } = hook('pre-tool', event({ command: 'gh auth switch' }));
    assert.strictEqual(code, 0);
    assert.partialDeepStrictEqual(JSON.parse(stdout).hookSpecificOutput, {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
    });
    assert.ok(JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason.includes('gh auth'));
  });

  it('prints nothing when it has no objection', () => {
    assert.partialDeepStrictEqual(hook('pre-tool', event({ command: 'git status' })), {
      code: 0,
      stdout: '',
    });
    assert.partialDeepStrictEqual(
      hook('pre-tool', event({ file_path: join(tmpdir(), 'x.txt') }, 'Write')),
      {
        code: 0,
        stdout: '',
      },
    );
    assert.partialDeepStrictEqual(hook('session-start', JSON.stringify({ cwd: tmpdir() })), {
      code: 0,
      stdout: '',
    });
  });

  it('session-start adds the workspace description as context', () => {
    const { code, stdout } = hook('session-start', JSON.stringify({ cwd: REPO }));
    assert.strictEqual(code, 0);
    assert.ok(JSON.parse(stdout).hookSpecificOutput.additionalContext.includes('工作区状态'));
  });

  it('reads a PowerShell command with PowerShell rules', () => {
    const stdin = JSON.stringify({
      cwd: tmpdir(),
      tool_name: 'PowerShell',
      tool_input: { command: 'Set-Location C:\\Temp; gh auth logout' },
    });
    assert.partialDeepStrictEqual(JSON.parse(hook('pre-tool', stdin).stdout).hookSpecificOutput, {
      permissionDecision: 'deny',
    });
  });

  each(['not json', '', '{"tool_input": 5}'])(
    'fails open on unusable input %j: exit 0, no decision',
    (stdin) => {
      const { code, stdout } = hook('pre-tool', stdin);
      assert.strictEqual(code, 0);
      assert.strictEqual(stdout, '');
    },
  );
});

describe('placeByPath', () => {
  const common = resolve('/work/repo/.git');
  const canon = (/** @type {string} */ p) => (process.platform === 'win32' ? p.toLowerCase() : p);

  it('calls a folder inside the primary checkout primary when Git will not look', () => {
    assert.strictEqual(placeByPath(join(PRIMARY, 'docs'), canon(common)), 'primary');
    assert.strictEqual(placeByPath(PRIMARY, canon(common)), 'primary');
  });

  it('leaves sibling worktrees, look-alike names and unknown repositories alone', () => {
    assert.strictEqual(placeByPath(WORKTREE, canon(common)), 'elsewhere');
    assert.strictEqual(placeByPath(OTHER, canon(common)), 'elsewhere');
    assert.strictEqual(placeByPath(PRIMARY, undefined), 'elsewhere');
  });
});

describe('patchPaths', () => {
  it('reads every file marker of an apply_patch patch, in order', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: docs/new.md',
      '+hello',
      '*** Update File: src/a.ts',
      '*** Move to: src/b.ts',
      '@@',
      '-old',
      '+new',
      '*** Delete File: C:/abs/gone.txt',
      '*** End Patch',
    ].join('\n');
    assert.deepStrictEqual(patchPaths(patch), [
      'docs/new.md',
      'src/a.ts',
      'src/b.ts',
      'C:/abs/gone.txt',
    ]);
  });

  it('reads a patch inside a here-document, with CRLF line ends and indented markers', () => {
    const command =
      "apply_patch <<'EOF'\r\n*** Begin Patch\r\n  *** Update File: README.md  \r\n@@\r\n-a\r\n+b\r\n*** End Patch\r\nEOF\r\n";
    assert.deepStrictEqual(patchPaths(command), ['README.md']);
  });

  it('ignores lines that only mention a marker', () => {
    assert.deepStrictEqual(patchPaths('echo "*** Update File: x"\n+*** Add File: y'), []);
  });
});

describe('the adapter: Claude and Codex tool calls get the same decision', () => {
  const tracked = () => false;
  /** @param {string} dir */
  const rootOf = (dir) => {
    const here = place(dir);
    if (here === 'elsewhere') return undefined;
    return here === 'worktree' ? WORKTREE : PRIMARY;
  };
  const deps = { place, ignored: tracked, rootOf };

  /** A Claude edit and the Codex patch that makes the same change. */
  const claudeEdit = (/** @type {string} */ file) =>
    readToolCall('claude', 'Edit', { file_path: file });
  const codexPatch = (/** @type {string} */ file) =>
    readToolCall('codex', 'apply_patch', {
      command: `*** Begin Patch\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch\n`,
    });

  each([
    ['a file of the primary checkout, relative', PRIMARY, 'docs/a.md', 'deny'],
    ['a file of the primary checkout, absolute', WORKTREE, join(PRIMARY, 'docs', 'a.md'), 'deny'],
    ['a file of the worktree', WORKTREE, 'docs/a.md', undefined],
    ['a file of another project', WORKTREE, join(OTHER, 'notes.md'), undefined],
  ])('edit of %s: %s', (_case, cwd, file, expected) => {
    const claude = decideToolCall('claude', claudeEdit(file), cwd, deps);
    const codex = decideToolCall('codex', codexPatch(file), cwd, deps);
    assert.strictEqual(claude?.decision, expected);
    assert.strictEqual(codex?.decision, expected);
    assert.strictEqual(codex?.reason, claude?.reason);
  });

  it('refuses a patch when any one of its files, including a Move to target, is in the primary checkout', () => {
    const call = readToolCall('codex', 'apply_patch', {
      command: `*** Begin Patch\n*** Update File: docs/a.md\n*** Move to: ${join(PRIMARY, 'docs', 'b.md')}\n*** End Patch\n`,
    });
    assert.strictEqual(decideToolCall('codex', call, WORKTREE, deps)?.decision, 'deny');
  });

  it('asks Claude, and reminds Codex, before an edit of the prototype', () => {
    const file = join(WORKTREE, 'prototype', 'game.js');
    const claude = decideToolCall('claude', claudeEdit(file), WORKTREE, deps);
    const codex = decideToolCall('codex', codexPatch(file), WORKTREE, deps);
    assert.strictEqual(claude?.decision, 'ask');
    assert.ok(claude?.reason.includes('确认这次修改属于这样的 Issue 再批准'));
    assert.strictEqual(codex?.decision, 'remind');
    assert.ok(codex?.reason.includes('area:prototype'));
    assert.ok(codex?.reason.includes('撤回'));
  });

  each([
    ['git push origin main', 'deny'],
    ['gh auth switch', 'deny'],
    ['git status', undefined],
    ['git push -u origin chore/42-x', undefined],
  ])('command %j in the worktree: %s for both agents', (command, expected) => {
    const claude = decideToolCall(
      'claude',
      readToolCall('claude', 'Bash', { command }),
      WORKTREE,
      deps,
    );
    const codex = decideToolCall(
      'codex',
      readToolCall('codex', 'Bash', { command }),
      WORKTREE,
      deps,
    );
    assert.strictEqual(claude?.decision, expected);
    assert.strictEqual(codex?.decision, expected);
    assert.strictEqual(codex?.reason, claude?.reason);
  });

  it('reads a Codex command in both shells and refuses if either reading refuses', () => {
    // Bash reads \" as an escaped quote, so the whole rest is one string and nothing runs;
    // PowerShell does not escape with a backslash, so the string ends there and git push runs.
    const command = 'echo "a\\" ; git push origin main ; echo "';
    assert.deepStrictEqual(
      readToolCall('codex', 'Bash', { command }).commands.map(({ shell }) => shell),
      ['bash', 'powershell'],
    );
    assert.strictEqual(refuseCommand(command, WORKTREE, place, 'bash'), undefined);
    assert.ok(refuseCommand(command, WORKTREE, place, 'powershell'));
    assert.strictEqual(
      decideToolCall('codex', readToolCall('codex', 'Bash', { command }), WORKTREE, deps)?.decision,
      'deny',
    );
  });

  it('judges a Codex command in its workdir, not in the session cwd', () => {
    const call = readToolCall('codex', 'Bash', { command: 'git commit -am x', workdir: PRIMARY });
    assert.strictEqual(call.workdir, PRIMARY);
    assert.strictEqual(decideToolCall('codex', call, WORKTREE, deps)?.decision, 'deny');
    const relative = readToolCall('codex', 'Bash', {
      command: 'git commit -am x',
      workdir: '../repo',
    });
    assert.strictEqual(decideToolCall('codex', relative, WORKTREE, deps)?.decision, 'deny');
    const here = readToolCall('codex', 'Bash', { command: 'git commit -am x', workdir: WORKTREE });
    assert.strictEqual(decideToolCall('codex', here, PRIMARY, deps), undefined);
  });

  each([
    [['bash', '-lc', 'git push origin main'], ['bash']],
    [['pwsh', '-NoProfile', '-Command', 'git push origin main'], ['powershell']],
    [['C:/Program Files/PowerShell/7/pwsh.exe', '-Command', 'gh auth switch'], ['powershell']],
  ])('reads the script inside an argument list %j', (argv, shells) => {
    const call = readToolCall('codex', 'Bash', { command: argv });
    assert.deepStrictEqual(
      call.commands.map(({ shell }) => shell),
      shells,
    );
    assert.strictEqual(decideToolCall('codex', call, WORKTREE, deps)?.decision, 'deny');
  });

  it('reads every argument after PowerShell -Command as the script', () => {
    const call = readToolCall('codex', 'Bash', {
      command: ['pwsh', '-Command', 'git', 'push', 'origin', 'main'],
    });
    assert.strictEqual(decideToolCall('codex', call, WORKTREE, deps)?.decision, 'deny');
  });

  it('keeps the boundaries of a directly run argument list, spaces included', () => {
    const call = readToolCall('codex', 'Bash', {
      command: ['C:/Program Files/Git/cmd/git.exe', 'push', 'origin', 'main'],
    });
    assert.strictEqual(decideToolCall('codex', call, WORKTREE, deps)?.decision, 'deny');
    const moved = readToolCall('codex', 'Bash', {
      command: ['git', '-C', `${P}/a dir/..`, 'commit', '-m', "it's"],
    });
    assert.strictEqual(decideToolCall('codex', moved, WORKTREE, deps)?.decision, 'deny');
  });

  it('pairs each patch with the apply_patch that runs it, in its own directory', () => {
    const command = [
      "apply_patch <<'A'",
      '*** Begin Patch',
      '*** Update File: docs/x.md',
      '*** End Patch',
      'A',
      "cd prototype && apply_patch <<'B'",
      '*** Begin Patch',
      '*** Update File: game.js',
      '*** End Patch',
      'B',
    ].join('\n');
    assert.strictEqual(decideShell('codex', command, WORKTREE)?.decision, 'remind');
  });

  it('asks Git about each folder once, however many files a patch has', () => {
    /** @type {string[]} */
    const asked = [];
    const counting = (/** @type {string} */ dir) => (asked.push(dir), place(dir));
    const lines = Array.from({ length: 160 }, (_, i) => `*** Add File: docs/f${i}.md\n+x`);
    const call = readToolCall('codex', 'apply_patch', {
      command: `*** Begin Patch\n${lines.join('\n')}\n*** End Patch\n`,
    });
    assert.strictEqual(call.files.length, 160);
    assert.strictEqual(
      decideToolCall('codex', call, WORKTREE, { ...deps, place: counting }),
      undefined,
    );
    assert.deepStrictEqual(asked, [join(WORKTREE, 'docs')]);
  });

  it('reads any other argument list as its words', () => {
    const call = readToolCall('codex', 'Bash', { command: ['git', 'push', 'origin', 'main'] });
    assert.strictEqual(call.commands[0]?.text, 'git push origin main');
    assert.strictEqual(decideToolCall('codex', call, WORKTREE, deps)?.decision, 'deny');
  });

  it('reads a Claude command only in the shell of its tool', () => {
    assert.deepStrictEqual(
      readToolCall('claude', 'Bash', { command: 'x' }).commands.map(({ shell }) => shell),
      ['bash'],
    );
    assert.deepStrictEqual(
      readToolCall('claude', 'PowerShell', { command: 'x' }).commands.map(({ shell }) => shell),
      ['powershell'],
    );
  });

  /** A shell command that applies a patch to one file, after an optional cd. */
  const shellPatch = (/** @type {string} */ file, cd = '') =>
    `${cd}apply_patch <<'EOF'\n*** Begin Patch\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch\nEOF`;
  const decideShell = (
    /** @type {'claude' | 'codex'} */ agent,
    /** @type {string} */ command,
    /** @type {string} */ cwd,
  ) => decideToolCall(agent, readToolCall(agent, 'Bash', { command }), cwd, deps);

  it('treats apply_patch run from a shell command as an edit of the files in the patch', () => {
    for (const agent of /** @type {const} */ (['claude', 'codex'])) {
      assert.strictEqual(decideShell(agent, shellPatch('docs/x.md'), PRIMARY)?.decision, 'deny');
      assert.strictEqual(decideShell(agent, shellPatch('docs/x.md'), WORKTREE), undefined);
    }
  });

  it('takes relative patch paths from the directory apply_patch runs in, after a cd', () => {
    assert.strictEqual(
      decideShell('codex', shellPatch('game.js', 'cd prototype && '), WORKTREE)?.decision,
      'remind',
    );
    assert.strictEqual(
      decideShell('codex', shellPatch('docs/a.md', `cd ${P} && `), WORKTREE)?.decision,
      'deny',
    );
    // After `cd $SOMEWHERE` the directory is unknown: only an absolute path can be judged.
    assert.strictEqual(
      decideShell('codex', shellPatch('docs/a.md', 'cd $X; '), WORKTREE),
      undefined,
    );
    assert.strictEqual(
      decideShell('codex', shellPatch(`${P}/docs/a.md`, 'cd $X; '), WORKTREE)?.decision,
      'deny',
    );
  });

  it('does not count a command that only prints a patch', () => {
    const command =
      "cat <<'EOF'\n*** Begin Patch\n*** Update File: prototype/game.js\n*** End Patch\nEOF";
    for (const agent of /** @type {const} */ (['claude', 'codex'])) {
      assert.strictEqual(decideShell(agent, command, WORKTREE), undefined);
      assert.strictEqual(decideShell(agent, command, PRIMARY), undefined);
    }
  });

  each([
    ['an unknown tool', 'claude', 'Read', { file_path: 'x' }],
    ['a command that is not text', 'codex', 'Bash', { command: 5 }],
    ['a patch that is not text', 'codex', 'apply_patch', {}],
    ['no input at all', 'claude', 'Edit', undefined],
  ])('reads nothing from %s', (_case, agent, tool, input) => {
    assert.deepStrictEqual(readToolCall(agent, tool, input), { files: [], commands: [] });
  });

  it('writes a reminder as context, and a refusal or question as a decision', () => {
    assert.deepStrictEqual(JSON.parse(hookOutput({ decision: 'remind', reason: 'r' })), {
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'r' },
    });
    assert.deepStrictEqual(JSON.parse(hookOutput({ decision: 'deny', reason: 'r' })), {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'r',
      },
    });
  });

  it('names the skills the way each agent calls them', () => {
    assert.strictEqual(entry('claude', 'start'), '/start');
    assert.strictEqual(entry('codex', 'start'), '$start');
    assert.ok(describeRole('primary', 'main', 'codex').includes('$issue、$start、$done'));
    assert.ok(describeRole('worktree', 'chore/3-x', 'codex').includes('$done 在主目录会话里调用'));
    assert.ok(
      describeUnfinished([{ path: 'p', branch: 'b', issue: 3 }], 'codex')[1]?.includes('$done 3'),
    );
  });
});

describe('command line, Codex format', () => {
  /** @param {string} mode @param {unknown} event */
  function codex(mode, event) {
    const result = spawnSync(process.execPath, [SCRIPT, 'codex', mode], {
      input: JSON.stringify(event),
      encoding: 'utf8',
    });
    return { code: result.status, stdout: result.stdout.trim() };
  }
  const base = {
    session_id: 's',
    hook_event_name: 'PreToolUse',
    model: 'm',
    permission_mode: 'default',
  };

  it('denies a Bash command the same way as for Claude', () => {
    const { code, stdout } = codex('pre-tool', {
      ...base,
      cwd: tmpdir(),
      tool_name: 'Bash',
      tool_input: { command: 'gh auth logout' },
    });
    assert.strictEqual(code, 0);
    assert.partialDeepStrictEqual(JSON.parse(stdout).hookSpecificOutput, {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
    });
  });

  it('reminds when apply_patch changes the real prototype in a worktree, and refuses in the primary checkout', () => {
    // CI checks the repository out as a primary checkout, where every tracked file is refused
    // first; a worktree (as on the owner's machine) gets the reminder.
    const { code, stdout } = codex('pre-tool', {
      ...base,
      cwd: REPO,
      tool_name: 'apply_patch',
      tool_input: {
        command: '*** Begin Patch\n*** Update File: prototype/game.js\n@@\n-a\n+b\n*** End Patch\n',
      },
    });
    assert.strictEqual(code, 0);
    const output = JSON.parse(stdout).hookSpecificOutput;
    if (placeOf(REPO) === 'primary') {
      assert.strictEqual(output.permissionDecision, 'deny');
      assert.ok(output.permissionDecisionReason.includes('不能编辑主目录里的文件'));
    } else {
      assert.ok(output.additionalContext.includes('冻结的原型'));
      assert.strictEqual(output.permissionDecision, undefined);
    }
  });

  it('says nothing about an apply_patch outside this repository', () => {
    assert.partialDeepStrictEqual(
      codex('pre-tool', {
        ...base,
        cwd: tmpdir(),
        tool_name: 'apply_patch',
        tool_input: { command: '*** Begin Patch\n*** Add File: x.txt\n+x\n*** End Patch\n' },
      }),
      { code: 0, stdout: '' },
    );
  });

  it('session-start names the Codex entries', () => {
    const { stdout } = codex('session-start', { cwd: REPO, hook_event_name: 'SessionStart' });
    const context = JSON.parse(stdout).hookSpecificOutput.additionalContext;
    assert.ok(context.includes('工作区状态'));
    assert.ok(context.includes('$start') || context.includes('$done'));
  });

  it('fails open when the agent is missing or unknown', () => {
    for (const args of [['pre-tool'], ['gemini', 'pre-tool']]) {
      const result = spawnSync(process.execPath, [SCRIPT, ...args], {
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh auth logout' } }),
        encoding: 'utf8',
      });
      assert.strictEqual(result.status, 0);
      assert.strictEqual(result.stdout.trim(), '');
    }
  });
});
