import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const header =
  '房间\t局次\t版本\t双方同意\t左首发秒\t右首发秒\t合拉秒\t合拉情况\t生效增益\t左命中\t左出钩\t右命中\t右出钩\t得分\t重玩';
const version = '7ef6c66';

class InvalidRecord extends Error {}

// Never quote raw cell contents, unknown headers or local paths in diagnostics.
function invalid(line, field, reason) {
  throw new InvalidRecord(`第 ${line} 行「${field}」${reason}`);
}

function parseRow(cells, line) {
  const [
    room,
    round,
    build,
    consent,
    left,
    right,
    jointTime,
    kind,
    buffs,
    lh,
    ls,
    rh,
    rs,
    points,
    again,
  ] = cells;
  if (!/^P[1-5]$/.test(room)) invalid(line, '房间', '应为 P1 至 P5');
  if (!/^[1-3]$/.test(round)) invalid(line, '局次', '应为 1 至 3');
  if (build !== version) invalid(line, '版本', '与冻结的首关版本不符');

  const key = { pair: Number(room[1]), round: Number(round), line };
  if (cells.slice(3).every((value) => value === null)) return key;
  if (consent !== '是') invalid(line, '双方同意', '须先取得双方同意，否则请移除本行数据');

  if (cells.slice(4).every((value) => value === null)) return key;

  function number(value, field, seconds = false) {
    if (value === null) return null;
    const pattern = seconds ? /^\d+(\.\d+)?$/ : /^\d+$/;
    const n = Number(value);
    if (!pattern.test(value) || !Number.isFinite(n) || n > Number.MAX_SAFE_INTEGER) {
      invalid(line, field, seconds ? '请填非负秒数' : '请填非负整数');
    }
    return n;
  }

  function player(side, first, hits, shots) {
    const sec = number(first, side + '首发秒', true);
    const hit = number(hits, side + '命中');
    const shot = number(shots, side + '出钩');
    if (hit !== null && shot !== null && hit > shot) invalid(line, side + '命中', '不能超过出钩数');
    if (sec !== null && shot === 0) invalid(line, side + '首发秒', '出钩为零时应留空');
    return { sec, hit, shot };
  }

  const p1 = player('左', left, lh, ls);
  const p2 = player('右', right, rh, rs);
  const jointSec = number(jointTime, '合拉秒', true);
  const score = number(points, '得分');
  if (score !== null && (score > 3080 || score % 10 !== 0))
    invalid(line, '得分', '应为 0 至 3080 之间的 10 的倍数');
  if (![null, '主动', '提示', '偶合', '无'].includes(kind))
    invalid(line, '合拉情况', '请填主动、提示、偶合或无');
  if (![null, '主动', '提示', '无'].includes(again)) invalid(line, '重玩', '请填主动、提示或无');
  if (
    buffs !== null &&
    buffs !== '无' &&
    (!/^[镜钟快]+$/.test(buffs) || new Set(buffs).size !== buffs.length)
  ) {
    invalid(line, '生效增益', '只可用镜、钟、快各一次，或填无');
  }
  if (kind === '无' && jointSec !== null) invalid(line, '合拉秒', '未合拉时应留空');
  if (jointSec !== null || (kind !== null && kind !== '无')) {
    if ([p1.hit, p1.shot, p2.hit, p2.shot].includes(0) || (score !== null && score < 560)) {
      invalid(line, '合拉情况', '合拉需要双方命中且至少得 560 分');
    }
    if (jointSec !== null && [p1.sec, p2.sec].some((sec) => sec !== null && jointSec < sec)) {
      invalid(line, '合拉秒', '不能早于任一方首次发射');
    }
  }
  // Zero shots rules out a hit even when the hit counter was not transcribed.
  const cannotHit = (p) => p.hit === 0 || p.shot === 0;
  if (cannotHit(p1) && cannotHit(p2)) {
    if (score !== null && score > 0) invalid(line, '得分', '双方均未命中时得分应为零');
    if (buffs !== null && buffs !== '无') invalid(line, '生效增益', '双方均未命中时不能获得增益');
  }
  if ((kind === '无' || cannotHit(p1) || cannotHit(p2)) && score !== null && score > 2780)
    invalid(line, '得分', '未合拉时最多 2780 分');
  return { ...key, played: true, left: p1, right: p2, joint: kind, retry: again, score };
}

export function parseRecords(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0] !== header) invalid(1, '表头', '请使用 UTF-8 的原始 TSV 列名和顺序');
  const rows = [];
  const seen = new Set();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cells = lines[i].split('\t').map((raw) => {
      const v = raw.trim();
      return ['', '-', '?', '？'].includes(v) ? null : v;
    });
    if (cells.length !== header.split('\t').length)
      invalid(i + 1, '列数', '请保留全部 15 列并用制表符分隔');
    const row = parseRow(cells, i + 1);
    const key = row.pair + '/' + row.round;
    if (seen.has(key)) invalid(i + 1, '房间 / 局次', '本局重复');
    seen.add(key);
    if (row.played) rows.push(row);
  }
  for (const row of rows) {
    if (
      row.retry === '无' &&
      rows.some((other) => other.pair === row.pair && other.round > row.round)
    ) {
      invalid(row.line, '重玩', '后面还有已玩局次，请核对是否经提示后重玩');
    }
  }
  return rows;
}

// A missing observation is distinct from an observed failure.
function launchedByTen(row) {
  if (!row) return null;
  if ([row.left, row.right].some((p) => p.shot === 0 || (p.sec !== null && p.sec > 10)))
    return false;
  return row.left.sec !== null && row.right.sec !== null ? true : null;
}

function cleared(row) {
  return row?.score == null ? null : row.score >= 2200;
}

// An observed success settles an "at least once" question even with missing rounds.
function proactive(rounds, key) {
  if (rounds.some((row) => row?.[key] === '主动')) return true;
  for (const row of rounds) {
    if (row?.[key] == null) return null;
    if (key === 'retry' && row.retry === '无') return false;
  }
  return false;
}

const goals = [
  ['首局双方 10 秒内发射', 4, 5, (rounds) => launchedByTen(rounds[0])],
  ['三局内主动合拉', 3, 5, (rounds) => proactive(rounds, 'joint')],
  ['首局达到 2,200 分', 2, 4, (rounds) => cleared(rounds[0])],
  ['第三局达到 2,200 分', 4, 5, (rounds) => cleared(rounds[2])],
  ['自愿再来', 3, 5, (rounds) => proactive(rounds, 'retry')],
];

export function summarize(rows) {
  const pairs = Array.from({ length: 5 }, () => [null, null, null]);
  for (const row of rows) pairs[row.pair - 1][row.round - 1] = row;

  return goals.map(([name, low, high, evaluate]) => {
    const results = pairs.map(evaluate);
    const yes = results.filter((v) => v === true).length;
    const missing = results.filter((v) => v === null).length;
    const target = high === 5 ? '至少 ' + low + ' 对' : '约 ' + low + '–' + high + ' 对';
    const status = missing ? '待补测' : yes < low ? '未达标' : yes > high ? '高于预期区间' : '达标';
    return { name, target, yes, no: 5 - yes - missing, missing, status };
  });
}

// Synthetic rows go through the same TSV parser as field records.
function demo() {
  const lines = [header];
  for (let pair = 1; pair <= 5; pair++) {
    for (let round = 1; round <= 3; round++) {
      const joint = pair <= 3 && round >= 2;
      const pass = pair <= (round === 1 ? 2 : 4);
      const retry = round === 3 ? '无' : pair <= 3 ? '主动' : '提示';
      lines.push(
        [
          'P' + pair,
          round,
          version,
          '是',
          5,
          pair === 5 ? 11 : 10,
          joint ? 32 : '-',
          joint ? '主动' : '无',
          '镜钟',
          11,
          15,
          10,
          16,
          pass ? 2200 : 1900,
          retry,
        ].join('\t'),
      );
    }
  }
  return lines.join('\n');
}

export function report(text, synthetic = false) {
  const rows = parseRecords(text);
  const pairs = new Set(rows.map((row) => row.pair)).size;
  const metrics = summarize(rows);
  const lines = [
    synthetic ? '## 合成示例 · 不作真人试玩证据' : '## 首轮试玩 · 匿名汇总（待人工复核）',
    '',
    `退潮码头 · 版本 ${version} · 已记录 ${pairs}/5 对，${rows.length}/15 局。`,
    '',
    '| 观察项 | 目标 | 符合（对） | 不符合（对） | 缺测（对） | 判断 |',
    '| --- | --- | ---: | ---: | ---: | --- |',
  ];
  for (const { name, target, yes, no, missing, status } of metrics) {
    lines.push(`| ${name} | ${target} | ${yes} | ${no} | ${missing} | ${status} |`);
  }
  lines.push(
    '',
    '性能与网络单列（本表未测）',
    '',
    '- 目标机 60 FPS、低端机稳定 30 FPS，另附设备类别与测量方法。',
    '- 100 次重复结算无同物品重复加分，另附验证证据。',
    '',
    '仅供小样本复核。缺测不计失败。对偏离目标的项目逐项核实并关联处理决定。',
  );
  return lines.join('\n');
}

function main(args) {
  if (args.length !== 1) {
    console.error('用法　node scripts/playtest.mjs <记录文件.tsv> 或 --demo');
    process.exitCode = 2;
    return;
  }
  try {
    const synthetic = args[0] === '--demo';
    const text = synthetic ? demo() : readFileSync(args[0], 'utf8');
    console.log(report(text, synthetic));
  } catch (error) {
    if (error instanceof InvalidRecord) console.error(error.message);
    else console.error('无法读取记录，请检查本地文件和访问权限。');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
