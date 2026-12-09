// Workflow contract, guard matrices, and shell execution tests for .github/workflows/aguda-exams.yml.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const WORKFLOW_URL = new URL('../.github/workflows/aguda-exams.yml', import.meta.url);
const DEPLOY_URL = new URL('../.github/workflows/deploy.yml', import.meta.url);

function readWorkflow(url = WORKFLOW_URL) {
  return readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
}

function stepsOf(yaml) {
  const job = yaml.split('\n  collect:\n')[1];
  assert.ok(job, 'collect job exists');
  return job.split(/\n      - /).slice(1);
}

function stepByName(yaml, name) {
  const step = stepsOf(yaml).find((s) => s.startsWith(`name: ${name}\n`));
  assert.ok(step, `step "${name}" exists`);
  return step;
}

function stepRunScript(yaml, name) {
  const block = stepByName(yaml, name);
  const marker = '        run: |\n';
  const idx = block.indexOf(marker);
  assert.notEqual(idx, -1, `step "${name}" has a multiline run script`);
  return block
    .slice(idx + marker.length)
    .split('\n')
    .map((line) => (line.startsWith('          ') ? line.slice(10) : line))
    .join('\n');
}

function findBash() {
  const candidates = process.platform === 'win32'
    ? [
        process.env.GIT_BASH,
        'C:\\Program Files\\Git\\bin\\bash.exe',
        'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
        'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
        'bash',
      ].filter(Boolean)
    : ['bash'];
  for (const candidate of candidates) {
    if (candidate.includes('\\') && !existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ['--noprofile', '--norc', '-c', 'echo ok'], { encoding: 'utf8' });
    if (!probe.error && probe.status === 0 && probe.stdout.trim() === 'ok') return candidate;
  }
  return null;
}

const BASH = findBash();

function requireBash(t) {
  if (BASH) return true;
  if (process.platform === 'win32') {
    t.skip('Git Bash unavailable on Windows; workflow shell checks pending Linux CI');
    return false;
  }
  assert.fail('bash is required to run workflow shell tests on POSIX hosts');
}

function runCollectStep(t, { dryRun = 'false', force = 'false', nodeExit = 0, nodeOut = 'data(aguda): 20 courses (+1)' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aguda-wf-collect-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  mkdirSync(repo, { recursive: true });
  mkdirSync(bin, { recursive: true });

  const nodeStub = [
    '#!/bin/sh',
    'printf \'node\' >> "$STUB_LOG"',
    'for arg in "$@"; do',
    '  printf \' %s\' "$arg" >> "$STUB_LOG"',
    'done',
    'printf \'\\n\' >> "$STUB_LOG"',
    'if [ -n "${STUB_NODE_OUT:-}" ]; then',
    '  printf \'%s\\n\' "$STUB_NODE_OUT"',
    'fi',
    'exit "${STUB_NODE_EXIT:-0}"',
    '',
  ].join('\n');

  writeFileSync(join(bin, 'node'), nodeStub, 'utf8');
  chmodSync(join(bin, 'node'), 0o755);

  const script = [
    'set -eo pipefail',
    'STUB_BIN="$(cd ../bin && pwd)"',
    'export PATH="$STUB_BIN:$PATH"',
    'export STUB_LOG="$(cd .. && pwd)/stub.log"',
    'hash -r',
    stepRunScript(readWorkflow(), 'collect'),
  ].join('\n');

  const result = spawnSync(BASH, ['--noprofile', '--norc', '-c', script], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      DRY_RUN: String(dryRun),
      FORCE: String(force),
      STUB_NODE_EXIT: String(nodeExit),
      STUB_NODE_OUT: nodeOut,
    },
  });

  const logPath = join(dir, 'stub.log');
  const log = existsSync(logPath)
    ? readFileSync(logPath, 'utf8').replace(/\r\n/g, '\n').trim().split('\n').filter(Boolean)
    : [];
  const summaryPath = join(repo, 'summary.txt');
  const summary = existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8').replace(/\r\n/g, '\n') : null;
  return { result, log, summary };
}

function runCommitStep(t, {
  diffExit = 1,
  pullFails = 0,
  pushFails = 0,
  conflictDir = '',
  ghExit = 0,
  headSha = '0123456789abcdef0123456789abcdef01234567',
  summary = 'data(aguda): 20 courses (+1, 2 changed)\n',
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aguda-wf-commit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  const state = join(dir, 'state');
  mkdirSync(join(repo, '.git'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  mkdirSync(state, { recursive: true });
  if (summary !== null) writeFileSync(join(repo, 'summary.txt'), summary, 'utf8');

  const gitStub = [
    '#!/bin/sh',
    'printf \'git %s\\n\' "$*" >> "$STUB_LOG"',
    'case "$1" in',
    '  diff)',
    '    exit "${STUB_DIFF_EXIT:-1}"',
    '    ;;',
    '  pull)',
    '    n=0',
    '    if [ -f "$STUB_STATE/pull-count" ]; then n=$(cat "$STUB_STATE/pull-count"); fi',
    '    n=$((n + 1))',
    '    printf \'%s\' "$n" > "$STUB_STATE/pull-count"',
    '    if [ -n "${STUB_CONFLICT_DIR:-}" ]; then',
    '      mkdir -p ".git/$STUB_CONFLICT_DIR"',
    '      exit 1',
    '    fi',
    '    if [ "$n" -le "${STUB_PULL_FAILS:-0}" ]; then',
    '      exit 1',
    '    fi',
    '    exit 0',
    '    ;;',
    '  rev-parse)',
    '    if [ "$2" = "--git-path" ]; then',
    '      printf \'.git/%s\\n\' "$3"',
    '      exit 0',
    '    fi',
    '    if [ "$2" = "HEAD" ]; then',
    '      printf \'%s\\n\' "${STUB_HEAD_SHA}"',
    '      exit 0',
    '    fi',
    '    exit 1',
    '    ;;',
    '  rebase)',
    '    if [ "$2" = "--abort" ]; then',
    '      rm -rf .git/rebase-merge .git/rebase-apply',
    '      exit 0',
    '    fi',
    '    exit 1',
    '    ;;',
    '  push)',
    '    n=0',
    '    if [ -f "$STUB_STATE/push-count" ]; then n=$(cat "$STUB_STATE/push-count"); fi',
    '    n=$((n + 1))',
    '    printf \'%s\' "$n" > "$STUB_STATE/push-count"',
    '    if [ "$n" -le "${STUB_PUSH_FAILS:-0}" ]; then',
    '      exit 1',
    '    fi',
    '    exit 0',
    '    ;;',
    '  add|config|commit)',
    '    exit 0',
    '    ;;',
    '  *)',
    '    printf \'unexpected git command: %s\\n\' "$*" >&2',
    '    exit 99',
    '    ;;',
    'esac',
    '',
  ].join('\n');

  const ghStub = [
    '#!/bin/sh',
    'printf \'gh %s\\n\' "$*" >> "$STUB_LOG"',
    'exit "${STUB_GH_EXIT:-0}"',
    '',
  ].join('\n');

  writeFileSync(join(bin, 'git'), gitStub, 'utf8');
  writeFileSync(join(bin, 'gh'), ghStub, 'utf8');
  chmodSync(join(bin, 'git'), 0o755);
  chmodSync(join(bin, 'gh'), 0o755);

  const script = [
    'set -eo pipefail',
    'STUB_BIN="$(cd ../bin && pwd)"',
    'export PATH="$STUB_BIN:$PATH"',
    'export STUB_LOG="$(cd .. && pwd)/stub.log"',
    'export STUB_STATE="$(cd ../state && pwd)"',
    'hash -r',
    stepRunScript(readWorkflow(), 'commit'),
  ].join('\n');

  const result = spawnSync(BASH, ['--noprofile', '--norc', '-c', script], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      GH_TOKEN: 'stub-token',
      STUB_DIFF_EXIT: String(diffExit),
      STUB_PULL_FAILS: String(pullFails),
      STUB_PUSH_FAILS: String(pushFails),
      STUB_CONFLICT_DIR: conflictDir,
      STUB_GH_EXIT: String(ghExit),
      STUB_HEAD_SHA: headSha,
    },
  });

  const logPath = join(dir, 'stub.log');
  const log = existsSync(logPath)
    ? readFileSync(logPath, 'utf8').replace(/\r\n/g, '\n').trim().split('\n').filter(Boolean)
    : [];
  return { result, log, repo };
}

test('aguda-exams workflow: schedule, pins, permissions, concurrency, timeout, and preserved deploy guard', () => {
  const y = readWorkflow();
  assert.match(y, /^name: aguda-exams\n/m);
  assert.deepEqual([...y.matchAll(/- cron: '([^']+)'/g)].map((m) => m[1]), ['23 3 * * 0']);
  assert.match(y, /\n  workflow_dispatch:\n    inputs:\n      dry_run:[\s\S]*?type: boolean\n        default: false/);
  assert.match(y, /\n      force:[\s\S]*?type: boolean\n        default: false/);
  assert.match(y, /\npermissions:\n  contents: write\n  actions: write\n/);
  assert.match(y, /\nconcurrency:\n  group: aguda-exams\n  cancel-in-progress: false\n/);
  assert.match(y, /\n  collect:\n    runs-on: ubuntu-latest\n[\s\S]*?    timeout-minutes: 25\n/);

  assert.doesNotMatch(
    y,
    /continue-on-error|secrets\.|GH_PUSH_TOKEN|actions\/cache|upload-artifact|repository_dispatch|checks\.yml|browser\.yml/,
  );

  const steps = stepsOf(y);
  assert.equal(steps.length, 5);
  assert.match(steps[0], /^uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\n/);
  assert.match(steps[0], /\n          fetch-depth: 0\n/);
  const refExpr = steps[0].match(/^          ref: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.ok(refExpr, 'checkout ref expression exists');
  const evalRef = Function('github', `return (${refExpr});`);
  assert.equal(evalRef({ event_name: 'schedule', ref: 'refs/heads/main' }), 'main');
  assert.equal(evalRef({ event_name: 'workflow_dispatch', ref: 'refs/heads/main' }), '');
  assert.equal(evalRef({ event_name: 'workflow_dispatch', ref: 'refs/heads/claude/v2.2-b' }), '');

  assert.match(steps[1], /^uses: actions\/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7\n/);
  assert.match(steps[1], /\n          node-version: 24$/);
  assert.equal(steps[2], 'run: npm ci --omit=dev --no-audit --no-fund --ignore-scripts');

  for (const name of ['collect', 'commit']) {
    assert.doesNotMatch(stepRunScript(y, name), /\$\{\{/, `${name} shell has no inline expression interpolation`);
  }

  const commit = stepByName(y, 'commit');
  assert.equal(
    commit.match(/^        if: (.+)$/m)?.[1],
    "success() && !inputs.dry_run && github.ref == 'refs/heads/main'",
  );
  assert.match(commit, /^          GH_TOKEN: \$\{\{ github\.token \}\}$/m);
  assert.match(commit, /git add -- web\/data\/aguda-exams\.json\n/);
  assert.match(commit, /git diff --cached --quiet -- web\/data\/aguda-exams\.json/);
  assert.match(commit, /git config user\.name dolev-benezri\n/);
  assert.match(commit, /git config user\.email 64908772\+dolev-benezri@users\.noreply\.github\.com\n/);
  assert.match(commit, /git commit -q -F summary\.txt -- web\/data\/aguda-exams\.json\n/);
  assert.match(commit, /gh workflow run deploy\.yml --ref main/);
  assert.deepEqual(
    steps.filter((s) => /git add|git commit|git push|gh workflow run/.test(s)),
    [commit],
    'all staging, committing, pushing, and deploy dispatch stay inside the guarded commit step',
  );

  const deploy = readWorkflow(DEPLOY_URL);
  assert.match(deploy, /\n  workflow_dispatch:\n/);
  assert.match(deploy, /\n  test:\n[\s\S]*npm ci --ignore-scripts[\s\S]*\n      - run: npm test\n/);
  assert.match(deploy, /\n  build:\n    needs: test\n/);
  assert.match(deploy, /\n  deploy:\n    needs: build\n/);
});

test('aguda-exams workflow: commit guard matrix allows only successful non-dry runs on main', () => {
  const commit = stepByName(readWorkflow(), 'commit');
  const expr = commit.match(/^        if: (.+)$/m)?.[1];
  assert.equal(expr, "success() && !inputs.dry_run && github.ref == 'refs/heads/main'");
  const evaluate = Function('inputs', 'github', 'success', `return (${expr});`);

  const cases = [
    ['schedule', 'refs/heads/main', {}, true, true],
    ['schedule', 'refs/heads/main', { dry_run: undefined, force: undefined }, true, true],
    ['schedule', 'refs/heads/main', {}, false, false],
    ['schedule', 'refs/heads/claude/v2.2-b', {}, true, false],
    ['workflow_dispatch', 'refs/heads/main', { dry_run: false, force: false }, true, true],
    ['workflow_dispatch', 'refs/heads/main', { dry_run: false, force: true }, true, true],
    ['workflow_dispatch', 'refs/heads/main', { dry_run: true, force: false }, true, false],
    ['workflow_dispatch', 'refs/heads/main', { dry_run: true, force: true }, true, false],
    ['workflow_dispatch', 'refs/heads/main', { dry_run: false, force: false }, false, false],
    ['workflow_dispatch', 'refs/heads/claude/v2.2-b', { dry_run: false, force: false }, true, false],
    ['workflow_dispatch', 'refs/heads/claude/v2.2-b', { dry_run: false, force: true }, true, false],
    ['workflow_dispatch', 'refs/heads/claude/v2.2-b', { dry_run: true, force: true }, true, false],
  ];

  for (const [event_name, ref, inputs, ok, expected] of cases) {
    assert.equal(
      evaluate(inputs, { event_name, ref }, () => ok),
      expected,
      `${event_name} ${ref} inputs=${JSON.stringify(inputs)} ok=${ok}`,
    );
  }
});

test('aguda-exams workflow: collect flag expressions and shell reject force on schedule and keep dry+force non-publishing', (t) => {
  const y = readWorkflow();
  const collect = stepByName(y, 'collect');
  const commit = stepByName(y, 'commit');

  const dryExpr = collect.match(/^          DRY_RUN: \$\{\{ (.+) \}\}$/m)?.[1];
  const forceExpr = collect.match(/^          FORCE: \$\{\{ (.+) \}\}$/m)?.[1];
  const commitExpr = commit.match(/^        if: (.+)$/m)?.[1];
  assert.ok(dryExpr && forceExpr && commitExpr);

  const evalDry = Function('github', 'inputs', `return (${dryExpr});`);
  const evalForce = Function('github', 'inputs', `return (${forceExpr});`);
  const evalCommit = Function('inputs', 'github', 'success', `return (${commitExpr});`);

  const matrix = [
    ['schedule', {}, false, false, true, 'node scripts/aguda-exams.mjs'],
    ['schedule', { force: true }, false, false, true, 'node scripts/aguda-exams.mjs'],
    ['workflow_dispatch', { dry_run: false, force: false }, false, false, true, 'node scripts/aguda-exams.mjs'],
    ['workflow_dispatch', { dry_run: true, force: false }, true, false, false, 'node scripts/aguda-exams.mjs --dry-run'],
    ['workflow_dispatch', { dry_run: false, force: true }, false, true, true, 'node scripts/aguda-exams.mjs --force'],
    ['workflow_dispatch', { dry_run: true, force: true }, true, true, false, 'node scripts/aguda-exams.mjs --dry-run --force'],
  ];

  for (const [event_name, inputs, wantDry, wantForce, wantPublish] of matrix) {
    const github = { event_name, ref: 'refs/heads/main' };
    assert.equal(evalDry(github, inputs), wantDry, `DRY_RUN ${event_name} ${JSON.stringify(inputs)}`);
    assert.equal(evalForce(github, inputs), wantForce, `FORCE ${event_name} ${JSON.stringify(inputs)}`);
    assert.equal(evalCommit(inputs, github, () => true), wantPublish, `commit ${event_name} ${JSON.stringify(inputs)}`);
  }

  if (!requireBash(t)) return;

  for (const [event_name, inputs, wantDry, wantForce, , wantCmd] of matrix) {
    const { result, log, summary } = runCollectStep(t, {
      dryRun: wantDry,
      force: wantForce,
      nodeOut: 'data(aguda): checked 20 courses (no count changes)',
    });
    assert.equal(result.status, 0, `${event_name} ${JSON.stringify(inputs)}: ${result.stderr}`);
    assert.deepEqual(log, [wantCmd]);
    assert.equal(summary, 'data(aguda): checked 20 courses (no count changes)\n');
  }

  const failed = runCollectStep(t, { dryRun: false, force: false, nodeExit: 1, nodeOut: '' });
  assert.notEqual(failed.result.status, 0, 'collector failure must not be masked');
});

test('aguda-exams commit shell: no staged diff skips commit, push, and deploy', (t) => {
  if (!requireBash(t)) return;
  const { result, log } = runCommitStep(t, { diffExit: 0 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /nothing to commit/);
  assert.deepEqual(log, [
    'git add -- web/data/aguda-exams.json',
    'git diff --cached --quiet -- web/data/aguda-exams.json',
  ]);
});

test('aguda-exams commit shell: successful rebase and push dispatches deploy once without evaluating summary text', (t) => {
  if (!requireBash(t)) return;
  const { result, log, repo } = runCommitStep(t, {
    diffExit: 1,
    summary: 'data(aguda): 20 courses (+1) $(touch pwned) `touch pwned2`\n',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(repo, 'pwned')), false);
  assert.equal(existsSync(join(repo, 'pwned2')), false);
  assert.deepEqual(log, [
    'git add -- web/data/aguda-exams.json',
    'git diff --cached --quiet -- web/data/aguda-exams.json',
    'git config user.name dolev-benezri',
    'git config user.email 64908772+dolev-benezri@users.noreply.github.com',
    'git commit -q -F summary.txt -- web/data/aguda-exams.json',
    'git pull --rebase -q',
    'git push',
    'git rev-parse HEAD',
    'gh workflow run deploy.yml --ref main',
  ]);
});

test('aguda-exams commit shell: transient push failure retries and dispatches deploy once', (t) => {
  if (!requireBash(t)) return;
  const { result, log } = runCommitStep(t, { diffExit: 1, pushFails: 1 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(log.filter((line) => line === 'git pull --rebase -q').length, 2);
  assert.equal(log.filter((line) => line === 'git push').length, 2);
  assert.deepEqual(
    log.filter((line) => line.startsWith('gh ')),
    ['gh workflow run deploy.yml --ref main'],
  );
});

test('aguda-exams commit shell: transient pull failure retries without abort and dispatches deploy once', (t) => {
  if (!requireBash(t)) return;
  const { result, log } = runCommitStep(t, { diffExit: 1, pullFails: 1 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(log.filter((line) => line === 'git pull --rebase -q').length, 2);
  assert.equal(log.filter((line) => line === 'git push').length, 1);
  assert.equal(log.some((line) => line.includes('rebase --abort')), false);
  assert.deepEqual(
    log.filter((line) => line.startsWith('gh ')),
    ['gh workflow run deploy.yml --ref main'],
  );
});

test('aguda-exams commit shell: three push failures exit nonzero without deploy', (t) => {
  if (!requireBash(t)) return;
  const { result, log } = runCommitStep(t, { diffExit: 1, pushFails: 3 });
  assert.notEqual(result.status, 0);
  assert.equal(log.filter((line) => line === 'git pull --rebase -q').length, 3);
  assert.equal(log.filter((line) => line === 'git push').length, 3);
  assert.deepEqual(log.filter((line) => line.startsWith('gh ')), []);
});

test('aguda-exams commit shell: rebase conflict aborts rebase and exits nonzero without push or deploy', (t) => {
  if (!requireBash(t)) return;
  for (const conflictDir of ['rebase-merge', 'rebase-apply']) {
    const { result, log, repo } = runCommitStep(t, { diffExit: 1, conflictDir });
    assert.notEqual(result.status, 0, conflictDir);
    assert.equal(log.filter((line) => line === 'git pull --rebase -q').length, 1, conflictDir);
    assert.equal(log.includes('git rebase --abort'), true, conflictDir);
    assert.equal(log.includes('git push'), false, conflictDir);
    assert.deepEqual(log.filter((line) => line.startsWith('gh ')), [], conflictDir);
    assert.equal(existsSync(join(repo, '.git', conflictDir)), false, `${conflictDir} cleaned by abort`);
  }
});

test('aguda-exams commit shell: failed deploy dispatch exits nonzero and logs pushed SHA and recovery command', (t) => {
  if (!requireBash(t)) return;
  const headSha = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
  const { result, log } = runCommitStep(t, { diffExit: 1, ghExit: 1, headSha });
  assert.notEqual(result.status, 0);
  assert.equal(log.filter((line) => line === 'git push').length, 1);
  assert.deepEqual(
    log.filter((line) => line.startsWith('gh ')),
    ['gh workflow run deploy.yml --ref main'],
  );
  assert.match(result.stderr, new RegExp(headSha));
  assert.match(result.stderr, /gh workflow run deploy\.yml --ref main/);
});
