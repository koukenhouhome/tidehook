import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { SOURCE, TARGET, compareTrees, readTree, syncTrees } from './sync-skills.mjs';

const SCRIPT = fileURLToPath(new URL('./sync-skills.mjs', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));

const scratch = mkdtempSync(join(tmpdir(), 'tidehook-sync-skills-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

/**
 * @param {string} dir
 * @param {Record<string, string>} files
 */
function write(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    const file = join(dir, ...path.split('/'));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
  }
}

const tree = (/** @type {Record<string, string>} */ files) =>
  new Map(Object.entries(files).map(([path, text]) => [path, Buffer.from(text)]));

describe('compareTrees', () => {
  it('finds nothing when the copy is identical', () => {
    const files = { 'pr/SKILL.md': 'a', 'start/SKILL.md': 'b' };
    assert.deepStrictEqual(compareTrees(tree(files), tree(files)), []);
  });

  it('names missing, changed and extra files', () => {
    assert.deepStrictEqual(
      compareTrees(
        tree({ 'pr/SKILL.md': 'new', 'start/SKILL.md': 'b' }),
        tree({ 'pr/SKILL.md': 'old', 'old/SKILL.md': 'c' }),
      ),
      ['内容不同 pr/SKILL.md', '多余 old/SKILL.md', '缺少 start/SKILL.md'].sort(),
    );
  });

  it('counts a line-ending difference as a difference', () => {
    assert.deepStrictEqual(compareTrees(tree({ a: 'x\n' }), tree({ a: 'x\r\n' })), ['内容不同 a']);
  });
});

describe('syncTrees', () => {
  it('makes the copy hold exactly the source files, nested ones included', () => {
    const source = join(scratch, 'sync', 'source');
    const copy = join(scratch, 'sync', 'copy');
    write(source, { 'pr/SKILL.md': 'pr', 'pr/notes/example.md': 'ex' });
    write(copy, { 'pr/SKILL.md': 'stale', 'gone/SKILL.md': 'gone' });
    assert.deepStrictEqual(syncTrees(source, copy), [
      '内容不同 pr/SKILL.md',
      '多余 gone/SKILL.md',
      '缺少 pr/notes/example.md',
    ]);
    assert.deepStrictEqual(compareTrees(readTree(source), readTree(copy)), []);
    assert.deepStrictEqual(syncTrees(source, copy), []);
  });
});

describe('syncTrees with no source', () => {
  it('refuses and leaves the copy alone when the source is missing or empty', () => {
    const copy = join(scratch, 'empty', 'copy');
    write(copy, { 'pr/SKILL.md': 'keep' });
    mkdirSync(join(scratch, 'empty', 'source'), { recursive: true });
    for (const source of [join(scratch, 'empty', 'source'), join(scratch, 'empty', 'missing')]) {
      assert.throws(() => syncTrees(source, copy), /找不到技能的正本/);
      assert.deepStrictEqual(readTree(copy), tree({ 'pr/SKILL.md': 'keep' }));
    }
  });
});

describe('with the real repository', () => {
  it('keeps the skills of both agents identical (run npm run sync:skills when this fails)', () => {
    const source = readTree(join(REPO, SOURCE));
    assert.ok(source.size >= 4);
    assert.deepStrictEqual(compareTrees(source, readTree(join(REPO, TARGET))), []);
  });

  it('check exits 0 here', () => {
    const result = spawnSync(process.execPath, [SCRIPT, 'check'], { encoding: 'utf8' });
    assert.strictEqual(result.status, 0, result.stderr);
  });

  it('every skill names itself and says what it is for, which both agents need', () => {
    for (const [path, bytes] of readTree(join(REPO, SOURCE))) {
      if (!path.endsWith('/SKILL.md')) continue;
      const text = bytes.toString('utf8');
      const name = path.split('/')[0];
      assert.match(text, new RegExp(`^---\\nname: ${name}\\ndescription: .+`, 'm'), path);
    }
  });

  it('AGENTS.md says where skills are edited and how they are copied', () => {
    const agents = readFileSync(join(REPO, 'AGENTS.md'), 'utf8');
    assert.ok(agents.includes('.agents/skills/'));
    assert.ok(agents.includes('npm run sync:skills'));
  });
});
