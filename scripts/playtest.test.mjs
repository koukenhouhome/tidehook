import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseRecords, report, summarize } from './playtest.mjs';

const template = readFileSync(new URL('../docs/playtest/template.tsv', import.meta.url), 'utf8');
const [header, ...slots] = template.trimEnd().split(/\r?\n/);
const script = fileURLToPath(new URL('./playtest.mjs', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
const table = (...rows) => [header, ...rows].join('\n');

function row(pair = 1, round = 1, patch = {}) {
  const cells = [
    'P' + pair,
    round,
    '7ef6c66',
    '是',
    7,
    10,
    '-',
    '无',
    '镜快',
    10,
    13,
    11,
    14,
    2200,
    '提示',
  ];
  for (const [name, value] of Object.entries(patch)) {
    const index = header.split('\t').indexOf(name);
    assert.ok(index >= 0, name);
    cells[index] = value;
  }
  return cells.join('\t');
}

function metrics(...rows) {
  return summarize(parseRecords(table(...rows)));
}

it('offers each pair three unique blank slots and never treats them as observed failures', () => {
  assert.equal(slots.length, 15);
  assert.equal(parseRecords(template).length, 0);
  assert.match(report(template), /0\/5 对，0\/15 局/);
  assert.equal(report(template).match(/待补测/g).length, 5);
  assert.match(report(template), /本表未测/);
});

it('accepts UTF-8 BOM, CRLF, mixed row order and empty lines', () => {
  const data = '\uFEFF' + table(row(2, 3), '', row(1)).replaceAll('\n', '\r\n') + '\r\n';
  assert.equal(parseRecords(data).length, 2);
  assert.match(report(data), /2\/5 对，2\/15 局/);
});

it('does not count consent alone as a played round', () => {
  assert.deepEqual(parseRecords(table(slots[0].replace('\t-', '\t是'))), []);
});

it('distinguishes no shot, late shot and unobserved time at the inclusive ten-second threshold', () => {
  const [first] = metrics(
    row(),
    row(2, 1, { 右首发秒: 10.01 }),
    row(3, 1, { 左首发秒: '?', 左命中: 0, 左出钩: 0 }),
    row(4, 1, { 右首发秒: '？' }),
    row(5, 1, { 左首发秒: 0 }),
  );
  assert.deepEqual([first.yes, first.no, first.missing, first.status], [2, 2, 1, '待补测']);
});

it('counts active cooperation and voluntary retries once per pair, never for prompted or accidental attempts', () => {
  const rows = [];
  for (const round of [1, 2, 3]) {
    rows.push(row(1, round, { 合拉情况: '主动', 合拉秒: 28, 重玩: '主动' }));
    rows.push(row(2, round, { 合拉情况: '提示', 合拉秒: 20 }));
    rows.push(row(3, round, { 合拉情况: '偶合', 合拉秒: 32 }));
  }
  const [, joint, , , retry] = metrics(...rows);
  for (const metric of [joint, retry])
    assert.deepEqual([metric.yes, metric.no, metric.missing], [1, 2, 2]);
});

it('preserves an observed success and marks a missing third game separately from refusing a retry', () => {
  const [, joint, first, third, retry] = metrics(
    row(1, 1, { 合拉情况: '主动', 重玩: '无' }),
    row(2, 1, { 得分: '?' }),
  );
  assert.equal(joint.yes, 1);
  assert.equal(first.missing, 4);
  assert.equal(third.no, 0);
  assert.equal(third.missing, 5);
  assert.equal(retry.no, 1);
  assert.equal(retry.missing, 4);
});

it('uses the 2200 threshold, the first-round range and the third-round minimum', () => {
  for (const [count, expected] of [
    [1, '未达标'],
    [2, '达标'],
    [4, '达标'],
    [5, '高于预期区间'],
  ]) {
    const rows = [1, 2, 3, 4, 5].flatMap((pair) =>
      [1, 2, 3].map((round) => row(pair, round, { 得分: pair <= count ? 2200 : 2190 })),
    );
    const [, joint, first, third, retry] = metrics(...rows);
    assert.equal(first.status, expected);
    assert.equal(third.status, count >= 4 ? '达标' : '未达标');
    assert.equal(joint.status, '未达标');
    assert.equal(retry.status, '未达标');
  }
});

it('rejects duplicates and contradictions even across unordered rows', () => {
  assert.throws(() => parseRecords(table(row(), row())), /第 3 行.*重复/);
  assert.throws(() => parseRecords(table(row(1, 3), row(1, 1, { 重玩: '无' }))), /第 3 行.*重玩/);
});

for (const [field, value] of [
  ['房间', 'P6'],
  ['局次', 4],
  ['版本', 'unknown'],
  ['双方同意', '-'],
  ['左首发秒', -1],
  ['右出钩', 4.5],
  ['左命中', 14],
  ['得分', 3090],
  ['得分', 2800],
  ['合拉秒', 25],
  ['合拉情况', 'yes'],
  ['重玩', '偶合'],
  ['生效增益', '镜镜'],
  ['右首发秒', '=1+1'],
]) {
  it('rejects invalid ' + field + ' (' + value + ') and locates the field', () => {
    assert.throws(
      () => parseRecords(table(row(1, 1, { [field]: value }))),
      new RegExp('第 2 行「' + field + '」'),
    );
  });
}

it('checks event order and outcomes without inventing missing timestamps', () => {
  const joint = { 合拉情况: '主动' };
  for (const patch of [
    { ...joint, 合拉秒: 5 },
    { ...joint, 右命中: 0 },
    { ...joint, 得分: 550 },
    { 左出钩: 0, 左命中: 0 },
    { 左命中: 0, 右命中: 0, 得分: 100 },
  ]) {
    assert.throws(() => parseRecords(table(row(1, 1, patch))), /第 2 行/);
  }
  assert.equal(metrics(row(1, 1, joint))[1].yes, 1);
});

it('never echoes row values, extra columns, paths or private fields', () => {
  const secret = 'private-test-string';
  for (const content of [
    secret,
    table(row() + '\t' + secret),
    table(row(1, 1, { 房间: secret })),
  ]) {
    assert.throws(
      () => report(content),
      (error) => !error.message.includes(secret),
    );
  }
  assert.doesNotMatch(report(table(row(1, 1, { 左首发秒: 5.4321 }))), /P1|5\.4321|镜快/);
  const result = cli(secret);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.ok(!result.stderr.includes(secret));
});

it('labels the offline demo and publishes only aggregate counts', () => {
  const result = cli('--demo');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /合成示例.*不作真人试玩证据/);
  assert.match(result.stdout, /5\/5 对，15\/15 局/);
  assert.deepEqual(
    result.stdout
      .split('\n')
      .filter((line) => line.endsWith(' 达标 |'))
      .map((line) => Number(line.split('|')[3])),
    [4, 3, 2, 4, 3],
  );
  assert.doesNotMatch(result.stdout, /P[1-5]|7ef6c66\t/);
});

it('uses zero shots as evidence of zero hits without treating unknown counts as zero', () => {
  const missing = {
    左首发秒: '?',
    右首发秒: '?',
    左命中: '?',
    右命中: '?',
    左出钩: 0,
    右出钩: 0,
    生效增益: '无',
  };
  assert.throws(() => report(table(row(1, 1, missing))), /第 2 行「得分」/);
  assert.throws(
    () => report(table(row(1, 1, { ...missing, 右命中: 0, 右出钩: 2 }))),
    /第 2 行「得分」/,
  );
  assert.throws(
    () => report(table(row(1, 1, { ...missing, 得分: 0, 生效增益: '钟' }))),
    /第 2 行「生效增益」/,
  );
  assert.throws(
    () => report(table(row(1, 1, { ...missing, 右出钩: '?', 合拉情况: '?', 得分: 2800 }))),
    /第 2 行「得分」/,
  );
  assert.equal(metrics(row(1, 1, { ...missing, 得分: 0 }))[2].no, 1);
  assert.equal(metrics(row(1, 1, { ...missing, 右出钩: '?' }))[2].yes, 1);
});
