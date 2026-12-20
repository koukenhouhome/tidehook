// AGENTS.md is the one source of the rules both agents follow; CLAUDE.md only imports it and adds
// what is Claude's alone (ADR 0004 rule 2).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = (/** @type {string} */ path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('AGENTS.md and CLAUDE.md', () => {
  it('CLAUDE.md starts by importing AGENTS.md and imports nothing else', () => {
    const claude = read('CLAUDE.md');
    assert.strictEqual(claude.split('\n')[0], '@AGENTS.md');
    assert.deepStrictEqual(claude.match(/^@\S+/gm), ['@AGENTS.md']);
  });

  it('CLAUDE.md has one section, the Claude-only notes', () => {
    assert.deepStrictEqual(read('CLAUDE.md').match(/^#+ .*/gm), ['## Claude Code 专用']);
  });

  // The rules ADR 0004 rule 2 moves into the repository, by a phrase each must keep.
  for (const [rule, phrase] of [
    ['GitHub account check', 'gh api user --jq .login'],
    ['no account switching', 'gh auth switch'],
    ['Machine trailer', 'Machine:'],
    ['Agent trailer', 'Agent:'],
    ['Chinese issues and PRs', 'Issue、PR 的正文和评论用中文'],
    ['reference format', '`PR #编号（简短说明）`'],
    ['primary checkout stays on main', '永远停在 `main`'],
    ['frozen prototype', 'area:prototype'],
    ['handover comment', '[<机器名>][codex]'],
    ['skill source', '.agents/skills/'],
    ['users merge', '合并只由用户做'],
  ]) {
    it(`AGENTS.md states the rule: ${rule}`, () => {
      assert.ok(read('AGENTS.md').includes(phrase), phrase);
    });
  }
});
