import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const wrapper = path.join(repositoryRoot, 'src/scripts/start-herdr-worker.sh');

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, options);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function git(args, cwd) {
  const result = await run('git', args, { cwd });
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

const OPENCODE_MOCK = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.MOCK_LOG, 'opencode ' + args.join(' ') + '\\n');
const out = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === 'debug' && args[1] === 'agents') {
  out([{ id: process.env.MOCK_AGENT, mode: 'all', model: { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' } }]);
} else if (args[0] === 'api' && args[1] === 'get' && args[2].startsWith('/api/model')) {
  const models = process.env.MOCK_MODELS
    ? JSON.parse(process.env.MOCK_MODELS)
    : [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high'] }];
  out({ location: { directory: '.' }, data: models });
} else if (args[0] === 'api' && args[1] === 'post' && args[2] === '/api/session') {
  const payload = JSON.parse(args[args.indexOf('--data') + 1]);
  const session = { id: 'ses_test', agent: payload.agent, model: payload.model, location: payload.location, title: payload.title };
  fs.writeFileSync(process.env.MOCK_SESSION_FILE, JSON.stringify(session));
  out({ location: payload.location, data: session });
} else if (args[0] === 'api' && args[1] === 'get' && args[2] === '/api/session/ses_test') {
  out({ location: { directory: '.' }, data: JSON.parse(fs.readFileSync(process.env.MOCK_SESSION_FILE, 'utf8')) });
} else {
  process.exit(2);
}
`;

const HERDR_MOCK = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.MOCK_LOG, 'herdr ' + args.join(' ') + '\\n');
const out = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === 'pane' && args[1] === 'get') {
  const pane = { pane_id: args[2], workspace_id: 'w1', tab_id: 'w1:t1', cwd: process.env.MOCK_WORKTREE, foreground_cwd: process.env.MOCK_WORKTREE };
  if (fs.existsSync(process.env.MOCK_STATE)) {
    pane.agent = 'opencode';
    pane.agent_session = { agent: 'opencode', source: 'herdr:opencode', value: fs.readFileSync(process.env.MOCK_STATE, 'utf8').trim() };
    pane.agent_status = 'idle';
  }
  out({ id: 'cli:pane:get', result: { pane }, type: 'pane_info' });
} else if (args[0] === 'pane' && args[1] === 'process-info') {
  const foreground = process.env.MOCK_FOREGROUND
    ? [{ name: process.env.MOCK_FOREGROUND, argv: [process.env.MOCK_FOREGROUND], cwd: process.env.MOCK_WORKTREE, pid: 99 }]
    : [];
  out({ id: 'cli:pane:process_info', result: { process_info: { pane_id: args[args.indexOf('--pane') + 1], shell_pid: 4242, foreground_processes: foreground } }, type: 'pane_process_info' });
} else if (args[0] === 'agent' && args[1] === 'start') {
  fs.writeFileSync(process.env.MOCK_STATE, args[args.indexOf('--session') + 1]);
  out({ result: { agent: args[2], status: 'idle' } });
} else {
  process.exit(2);
}
`;

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-wrapper-'));
  const primary = path.join(root, 'primary');
  const worktree = path.join(root, 'task-wt');
  const worktreeB = path.join(root, 'task-wt-b');
  const bin = path.join(root, 'bin');
  await mkdir(bin);
  await mkdir(primary);
  await git(['init', '-q', '-b', 'main'], primary);
  await git(['config', 'user.email', 'harness@example.invalid'], primary);
  await git(['config', 'user.name', 'Harness Test'], primary);
  await writeFile(path.join(primary, 'README.md'), '# fixture\n');
  await git(['add', '.'], primary);
  await git(['commit', '-q', '-m', 'fixture'], primary);
  await git(['worktree', 'add', '-q', '-b', 'task/T-1', worktree], primary);
  await git(['worktree', 'add', '-q', '-b', 'task/T-2', worktreeB], primary);

  await writeFile(path.join(bin, 'opencode'), OPENCODE_MOCK);
  await writeFile(path.join(bin, 'herdr'), HERDR_MOCK);
  await chmod(path.join(bin, 'opencode'), 0o755);
  await chmod(path.join(bin, 'herdr'), 0o755);

  return {
    root,
    primary,
    worktree,
    worktreeB,
    bin,
    log: path.join(root, 'calls.log'),
    state: path.join(root, 'herdr-state'),
    sessionFile: path.join(root, 'session.json'),
  };
}

function envFor(fx, extra = {}) {
  return {
    ...process.env,
    HERDR_ENV: '1',
    HARNESS_REPO_DIR: fx.primary,
    MOCK_LOG: fx.log,
    MOCK_STATE: fx.state,
    MOCK_SESSION_FILE: fx.sessionFile,
    MOCK_WORKTREE: fx.worktree,
    MOCK_AGENT: 'rico',
    PATH: `${fx.bin}:${process.env.PATH}`,
    ...extra,
  };
}

function argsFor(fx, extra = []) {
  return [
    wrapper,
    '--name',
    'rico',
    '--agent',
    'rico',
    '--worktree',
    fx.worktree,
    '--pane',
    'w1:p2',
    ...extra,
  ];
}

test('provisiona e confirma o worker pela interface herdada do shell', async () => {
  const fx = await fixture();
  const result = await run('bash', argsFor(fx), { env: envFor(fx) });
  assert.equal(result.code, 0, result.stderr);
  const payload = JSON.parse(result.stdout.trim());
  assert.equal(payload.worker, 'rico');
  assert.equal(payload.agent, 'rico');
  assert.equal(payload.model, 'opencode-go/deepseek-v4.1-flash#high');
  assert.equal(payload.session, 'ses_test');
  assert.equal(payload.status, 'active_validated');
  assert.equal(payload.worktree, fx.worktree);

  const calls = await readFile(fx.log, 'utf8');
  assert.match(calls, /opencode debug agents/);
  assert.match(calls, /location\[directory\]/, 'o catálogo de modelos deve consultar a worktree');
  assert.match(calls, /herdr pane get w1:p2/);
  assert.match(calls, /herdr pane process-info --pane w1:p2/);
  assert.match(calls, /herdr agent start rico --kind opencode --pane w1:p2/);
  assert.match(calls, /--session ses_test/);
});

test('chamadas repetidas não duplicam sessão nem worker', async () => {
  const fx = await fixture();
  const first = await run('bash', argsFor(fx, ['--task-id', 'T-1']), { env: envFor(fx) });
  assert.equal(first.code, 0, first.stderr);
  const second = await run('bash', argsFor(fx, ['--task-id', 'T-1']), { env: envFor(fx) });
  assert.equal(second.code, 0, second.stderr);
  const payload = JSON.parse(second.stdout.trim());
  assert.equal(payload.idempotent, true);
  assert.equal(payload.session, 'ses_test');

  const calls = await readFile(fx.log, 'utf8');
  assert.equal(calls.match(/opencode api post \/api\/session/g).length, 1);
  assert.equal(calls.match(/herdr agent start/g).length, 1);
});

test('variante fora da allow-list é rejeitada antes de criar sessão', async () => {
  const fx = await fixture();
  const result = await run('bash', argsFor(fx, ['--model', 'opencode-go/deepseek-v4.1-flash#max']), {
    env: envFor(fx),
  });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /model_not_allowed/);
  const calls = await readFile(fx.log, 'utf8');
  assert.doesNotMatch(calls, /api post \/api\/session/);
  assert.doesNotMatch(calls, /herdr agent start/);
});

test('modelo autorizado ausente do catálogo é rejeitado antes de criar sessão', async () => {
  const fx = await fixture();
  const result = await run('bash', argsFor(fx), {
    env: envFor(fx, { MOCK_MODELS: '[]' }),
  });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /model_unavailable/);
  const calls = await readFile(fx.log, 'utf8');
  assert.doesNotMatch(calls, /api post \/api\/session/);
  assert.doesNotMatch(calls, /herdr agent start/);
});

test('variante autorizada ausente do catálogo é rejeitada antes de criar sessão', async () => {
  const fx = await fixture();
  const result = await run('bash', argsFor(fx, ['--model', 'opencode-go/deepseek-v4.1-flash#low']), {
    env: envFor(fx),
  });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /variant_unavailable/);
  const calls = await readFile(fx.log, 'utf8');
  assert.doesNotMatch(calls, /api post \/api\/session/);
  assert.doesNotMatch(calls, /herdr agent start/);
});

test('agente ausente é rejeitado', async () => {
  const fx = await fixture();
  const result = await run('bash', argsFor(fx), { env: envFor(fx, { MOCK_AGENT: 'outro' }) });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /agent_not_found/);
  const calls = await readFile(fx.log, 'utf8');
  assert.doesNotMatch(calls, /api post \/api\/session/);
});

test('pane ocupado não gera worker pronto', async () => {
  const fx = await fixture();
  await writeFile(fx.state, 'ses_occupying');
  const result = await run('bash', argsFor(fx), { env: envFor(fx) });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /pane_busy/);
  const calls = await readFile(fx.log, 'utf8');
  assert.doesNotMatch(calls, /api post \/api\/session/);
});

test('pane com comando em foreground não gera worker pronto', async () => {
  const fx = await fixture();
  const result = await run('bash', argsFor(fx), { env: envFor(fx, { MOCK_FOREGROUND: 'vim' }) });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /pane_busy/);
  const calls = await readFile(fx.log, 'utf8');
  assert.doesNotMatch(calls, /api post \/api\/session/);
});

test('provisionamento recusado fora de worktree vinculada', async () => {
  const fx = await fixture();
  const result = await run(
    'bash',
    [wrapper, '--name', 'rico', '--agent', 'rico', '--worktree', fx.primary, '--pane', 'w1:p2'],
    { env: envFor(fx) },
  );
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /worktree_not_isolated/);
});

test('exige execução dentro do Herdr', async () => {
  const fx = await fixture();
  const result = await run('bash', argsFor(fx), { env: envFor(fx, { HERDR_ENV: '0' }) });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Herdr/);
  await assert.rejects(() => access(fx.log));
});
