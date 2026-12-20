// @ts-check
// Keeps Claude Code's copy of the workflow skills identical to their source (ADR 0004 rule 3).
//
//   node scripts/sync-skills.mjs sync    copies .agents/skills/ to .claude/skills/, byte for byte,
//                                        and removes files there that the source no longer has
//   node scripts/sync-skills.mjs check   exit 1 and list the differences when the two disagree
//                                        (part of `npm run verify`)
//
// Codex reads skills from .agents/skills/, Claude Code only from .claude/skills/. The copy is a
// plain copy, not a link: symbolic links need developer mode and core.symlinks on Windows (ADR
// 0004, alternatives). It is byte for byte, with Claude's frontmatter fields left in for both
// (#3 decision 3); whether Codex ignores them is checked in the Codex experiment (D2).
//
// Edit only .agents/skills/, then run `npm run sync:skills` and commit both directories.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const SOURCE = join('.agents', 'skills');
export const TARGET = join('.claude', 'skills');

/**
 * Every file under a directory, by its path relative to that directory with forward slashes.
 * @param {string} dir
 * @returns {Map<string, Buffer>} empty when the directory does not exist
 */
export function readTree(dir) {
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    files.set(relative(dir, full).split(sep).join('/'), readFileSync(full));
  }
  return files;
}

/**
 * How the copy differs from the source.
 * @param {Map<string, Buffer>} source
 * @param {Map<string, Buffer>} copy
 * @returns {string[]} one line per file, sorted; empty when they are identical
 */
export function compareTrees(source, copy) {
  /** @type {string[]} */
  const problems = [];
  for (const [path, bytes] of source) {
    const other = copy.get(path);
    if (other === undefined) problems.push(`缺少 ${path}`);
    else if (!other.equals(bytes)) problems.push(`内容不同 ${path}`);
  }
  for (const path of copy.keys()) {
    if (!source.has(path)) problems.push(`多余 ${path}`);
  }
  return problems.sort();
}

/**
 * Makes `copyDir` hold exactly the files of `sourceDir`.
 * @param {string} sourceDir
 * @param {string} copyDir
 * @returns {string[]} what was changed, as compareTrees names it
 * @throws when the source has no files; the copy is then left as it was
 */
export function syncTrees(sourceDir, copyDir) {
  const source = readTree(sourceDir);
  // A missing or empty source is a mistake, not a request to delete every skill.
  if (source.size === 0) throw new Error(`找不到技能的正本 ${sourceDir}，没有改动副本。`);
  const changes = compareTrees(source, readTree(copyDir));
  if (changes.length === 0) return changes;
  rmSync(copyDir, { recursive: true, force: true });
  for (const [path, bytes] of source) {
    const file = join(copyDir, ...path.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  return changes;
}

function main() {
  const mode = process.argv[2];
  const sourceDir = join(ROOT, SOURCE);
  const copyDir = join(ROOT, TARGET);
  if (mode === 'sync') {
    /** @type {string[]} */
    let changes;
    try {
      changes = syncTrees(sourceDir, copyDir);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
    console.log(
      changes.length === 0 ? '技能已一致，没有改动。' : `已同步：\n  ${changes.join('\n  ')}`,
    );
  } else if (mode === 'check') {
    const source = readTree(sourceDir);
    if (source.size === 0) {
      console.error(`找不到技能的正本 ${SOURCE}。`);
      process.exit(1);
    }
    const problems = compareTrees(source, readTree(copyDir));
    if (problems.length > 0) {
      console.error(
        `${TARGET} 和正本 ${SOURCE} 不一致（ADR 0004 第 3 条）：\n  ${problems.join('\n  ')}\n只改 ${SOURCE}，然后运行 npm run sync:skills，两个目录一起提交。`,
      );
      process.exit(1);
    }
    console.log(`技能一致：${source.size} 个文件。`);
  } else {
    console.error('用法：node scripts/sync-skills.mjs <sync|check>');
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
