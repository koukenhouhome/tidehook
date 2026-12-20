import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  CI_FILE,
  REPO,
  apply,
  check,
  compareRuleset,
  diffJson,
  disabledSecurity,
  normalizeRuleset,
  readRuleset,
  requiredContexts,
  workflowJobNames,
} from './ruleset.mjs';

const FILE = {
  name: 'protect-main',
  target: 'branch',
  enforcement: 'active',
  conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
  bypass_actors: [],
  rules: [
    { type: 'deletion' },
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: true,
        required_status_checks: [
          { context: 'B', integration_id: 15368 },
          { context: 'A', integration_id: 15368 },
        ],
      },
    },
  ],
};

/** What GitHub returns for FILE: extra fields, rules and checks in another order. */
const LIVE = {
  id: 7,
  source: 'koukenhouhome/tidehook',
  created_at: '2026-12-20T00:00:00Z',
  _links: {},
  ...structuredClone(FILE),
  rules: [
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: true,
        required_status_checks: [
          { context: 'A', integration_id: 15368 },
          { context: 'B', integration_id: 15368 },
        ],
      },
    },
    { type: 'deletion' },
  ],
};

const ENABLED = {
  secret_scanning: { status: 'enabled' },
  secret_scanning_push_protection: { status: 'enabled' },
};

/** A fake `gh` that answers from a table and records every call. */
function fakeGh({ rulesets = [LIVE], security = ENABLED, created = { id: 9 } } = {}) {
  const calls = [];
  const gh = (args, input) => {
    calls.push({ args, input });
    const rest = args.slice(1).filter((a) => a !== '--paginate' && a !== '--slurp');
    const method = rest[0] === '--method' ? rest[1] : 'GET';
    const path = rest[0] === '--method' ? rest[2] : rest[0];
    if (method === 'GET' && path === `${REPO}/rulesets`) {
      // The list must be read with --paginate --slurp; answer one ruleset per page.
      assert.ok(args.includes('--paginate') && args.includes('--slurp'), 'list not paginated');
      return JSON.stringify(rulesets.map(({ id, name }) => [{ id, name }]));
    }
    if (method === 'GET' && path.startsWith(`${REPO}/rulesets/`))
      return JSON.stringify(rulesets.find((r) => `${r.id}` === path.split('/').pop()));
    if (method === 'GET' && path === REPO)
      return JSON.stringify({ security_and_analysis: security });
    if (method === 'POST') return JSON.stringify(created);
    return '{}';
  };
  return { gh, calls };
}

describe('normalizeRuleset', () => {
  it('drops fields GitHub adds and ignores the order of rules and checks', () => {
    assert.deepEqual(normalizeRuleset(LIVE), normalizeRuleset(FILE));
  });
});

describe('diffJson', () => {
  it('names the path of each difference', () => {
    assert.deepEqual(diffJson({ a: { b: [1, 2] } }, { a: { b: [1, 3] } }), [
      { path: 'a.b[1]', expected: 2, actual: 3 },
    ]);
  });

  it('reports keys present on one side only', () => {
    assert.deepEqual(diffJson({ a: 1 }, { a: 1, b: 2 }), [
      { path: 'b', expected: undefined, actual: 2 },
    ]);
  });
});

describe('compareRuleset', () => {
  it('finds nothing when only order and extra fields differ', () => {
    assert.deepEqual(compareRuleset(FILE, LIVE), []);
  });

  it('reports a rule changed on the web', () => {
    const live = structuredClone(LIVE);
    live.enforcement = 'disabled';
    assert.deepEqual(compareRuleset(FILE, live), [
      { path: 'enforcement', expected: 'active', actual: 'disabled' },
    ]);
  });

  it('reports a missing ruleset', () => {
    assert.equal(compareRuleset(FILE, undefined).length, 1);
  });
});

describe('disabledSecurity', () => {
  it('lists the features that are not enabled', () => {
    assert.deepEqual(disabledSecurity(ENABLED), []);
    assert.deepEqual(
      disabledSecurity({
        secret_scanning: { status: 'enabled' },
        secret_scanning_push_protection: { status: 'disabled' },
      }),
      ['secret_scanning_push_protection'],
    );
    // Without admin rights GitHub leaves the field out.
    assert.deepEqual(disabledSecurity(undefined), [
      'secret_scanning',
      'secret_scanning_push_protection',
    ]);
  });
});

describe('workflowJobNames', () => {
  it('uses the job id when a job has no name, as GitHub does', () => {
    const yaml = ['jobs:', '  named:', '    name: Named', '  bare:', '    runs-on: x'].join('\n');
    assert.deepEqual(
      [...workflowJobNames(yaml)],
      [
        ['named', 'Named'],
        ['bare', 'bare'],
      ],
    );
  });

  it('reads the name of each job and ignores step names', () => {
    const yaml = [
      'name: CI',
      'on:',
      '  pull_request:',
      'jobs:',
      '  first:',
      '    name: 第一（x）',
      '    steps:',
      '      - name: not a job',
      '  second:',
      "    name: 'quoted'",
    ].join('\n');
    assert.deepEqual(
      [...workflowJobNames(yaml)],
      [
        ['first', '第一（x）'],
        ['second', 'quoted'],
      ],
    );
  });
});

describe('protect-main.json', () => {
  const ruleset = readRuleset();

  // Rulesets match a required check by the check run's name, which is the job's `name:` and not
  // its id. A renamed job would leave the check waiting forever and the merge button disabled.
  it('requires exactly the jobs of ci.yml, by their display names', () => {
    const jobs = [...workflowJobNames(readFileSync(CI_FILE, 'utf8')).values()].sort();
    assert.ok(jobs.length > 0, 'no job names read from ci.yml');
    assert.deepEqual([...requiredContexts(ruleset)].sort(), jobs);
  });

  it('pins every required check to GitHub Actions', () => {
    const rule = ruleset.rules.find((r) => r.type === 'required_status_checks');
    for (const c of rule.parameters.required_status_checks) assert.equal(c.integration_id, 15368);
    assert.equal(rule.parameters.strict_required_status_checks_policy, true);
  });

  it('blocks deletion and force pushes, requires squash-merged PRs, has no bypass', () => {
    const types = ruleset.rules.map((r) => r.type).sort();
    assert.deepEqual(types, [
      'deletion',
      'non_fast_forward',
      'pull_request',
      'required_status_checks',
    ]);
    const pr = ruleset.rules.find((r) => r.type === 'pull_request');
    assert.deepEqual(pr.parameters.allowed_merge_methods, ['squash']);
    assert.deepEqual(ruleset.bypass_actors, []);
    assert.equal(ruleset.enforcement, 'active');
    assert.deepEqual(ruleset.conditions.ref_name.include, ['~DEFAULT_BRANCH']);
  });
});

describe('check', () => {
  it('passes when the live ruleset matches and security is on', () => {
    const { gh } = fakeGh();
    const result = check({ gh, file: FILE });
    assert.equal(result.ok, true, result.lines.join('\n'));
  });

  it('fails and names the field when the live ruleset drifted', () => {
    const live = structuredClone(LIVE);
    live.rules[0].parameters.strict_required_status_checks_policy = false;
    const { gh } = fakeGh({ rulesets: [live] });
    const result = check({ gh, file: FILE });
    assert.equal(result.ok, false);
    assert.match(result.lines.join('\n'), /strict_required_status_checks_policy/);
  });

  it('finds the ruleset on a later page of the list', () => {
    const { gh } = fakeGh({ rulesets: [{ ...LIVE, id: 1, name: 'other' }, LIVE] });
    assert.equal(check({ gh, file: FILE }).ok, true);
  });

  it('only ever addresses the pinned repository', () => {
    const { gh, calls } = fakeGh();
    check({ gh, file: FILE });
    apply({ gh, file: FILE });
    for (const c of calls)
      assert.ok(
        c.args.some((a) => a.startsWith(REPO)),
        c.args.join(' '),
      );
    assert.ok(!calls.some((c) => c.args.some((a) => a.includes('{owner}'))));
  });

  it('fails when there is no live ruleset', () => {
    const { gh } = fakeGh({ rulesets: [] });
    assert.equal(check({ gh, file: FILE }).ok, false);
  });

  it('fails when push protection is off', () => {
    const { gh } = fakeGh({
      security: { ...ENABLED, secret_scanning_push_protection: { status: 'disabled' } },
    });
    const result = check({ gh, file: FILE });
    assert.equal(result.ok, false);
    assert.match(result.lines.join('\n'), /secret_scanning_push_protection/);
  });
});

describe('apply', () => {
  it('creates the ruleset when none has its name', () => {
    const { gh, calls } = fakeGh({ rulesets: [] });
    apply({ gh, file: FILE });
    const post = calls.find((c) => c.args.includes('POST'));
    assert.deepEqual(post.args, ['api', '--method', 'POST', `${REPO}/rulesets`, '--input', '-']);
    assert.deepEqual(JSON.parse(post.input), FILE);
    assert.ok(!calls.some((c) => c.args.includes('PUT')));
  });

  it('updates the ruleset with the same name instead of creating a second one', () => {
    const { gh, calls } = fakeGh();
    const result = apply({ gh, file: FILE });
    assert.ok(calls.some((c) => c.args.includes(`${REPO}/rulesets/7`) && c.args.includes('PUT')));
    assert.ok(!calls.some((c) => c.args.includes('POST')));
    assert.equal(result.ok, true);
  });

  it('enables only the security features that are off', () => {
    const { gh, calls } = fakeGh({
      security: { ...ENABLED, secret_scanning_push_protection: { status: 'disabled' } },
    });
    apply({ gh, file: FILE });
    const patch = calls.find((c) => c.args.includes('PATCH'));
    assert.deepEqual(JSON.parse(patch.input), {
      security_and_analysis: { secret_scanning_push_protection: { status: 'enabled' } },
    });
  });

  it('leaves security alone when it is already on', () => {
    const { gh, calls } = fakeGh();
    apply({ gh, file: FILE });
    assert.ok(!calls.some((c) => c.args.includes('PATCH')));
  });
});
