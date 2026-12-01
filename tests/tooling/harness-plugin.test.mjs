import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  PROVISION_TOOL,
  STATUS_TOOL,
  registerHarnessTools,
  verifyHarnessTools,
} from '../../src/plugins/harness/tools.ts';
import { createStore } from '../../src/harness/store.ts';
import { HarnessError } from '../../src/harness/errors.ts';
import { createHarnessPolicy } from '../../src/policy.ts';

const MODEL = { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' };

async function fakeDeps() {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-plugin-'));
  const commonDir = path.join(root, '.git');
  await mkdir(commonDir, { recursive: true });
  const worktree = await realpath(root);
  const created = [];
  const sessions = new Map();
  let started = false;
  const deps = {
    git: {
      async inspect() {
        return {
          worktree,
          toplevel: worktree,
          gitDir: path.join(commonDir, 'worktrees/x'),
          commonDir,
          branch: 'task/T-1',
          headCommit: 'abc',
          linkedWorktree: true,
        };
      },
    },
    opencode: {
      async listEffectiveAgents() {
        return [{ id: 'rico', mode: 'all', model: MODEL }];
      },
      async listModels() {
        return [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high'] }];
      },      async createSession(input) {
        const id = `ses_${created.length + 1}`;
        created.push({ id, ...input });
        sessions.set(id, { id, agent: input.agent, model: input.model, directory: input.directory });
        return { id };
      },
      async getSession(id) {
        const session = sessions.get(id);
        if (!session) throw new HarnessError('session_missing', 'ausente');
        return session;
      },
    },
    herdr: {
      async getPane() {
        const pane = { paneId: 'w1:p2', workspaceId: 'w1', foregroundCwd: worktree };
        if (started) {
          pane.agent = 'opencode';
          pane.agentSession = { agent: 'opencode', source: 'herdr:opencode', value: 'ses_1' };
        }
        return pane;
      },
      async startAgent() {
        started = true;
      },
      async getProcessInfo() {
        return { paneId: 'w1:p2', shellPid: 4242, foreground: [] };
      },
    },
    storeFactory: (dir) => createStore(dir),
    now: () => new Date(),
    env: {},
  };
  return { deps, worktree, created, sessions };
}

function fakeContext({ sessionAgent = 'skipper', directory = process.cwd(), sessionDirectory } = {}) {
  const tools = new Map();
  const context = {
    location: { directory },
    session: {
      async get() {
        return { agent: sessionAgent, directory: sessionDirectory ?? directory };
      },
    },
    tool: {
      async transform(callback) {
        callback({ add: (tool) => tools.set(tool.name, tool) });
        return { dispose() {} };
      },
      async list() {
        return [...tools.keys()].map((id) => ({ id }));
      },
    },
  };
  return { context, tools };
}

function callInput(worktree, extra = {}) {
  return { taskId: 'T-1', worker: 'rico', agent: 'rico', worktree, pane: 'w1:p2', ...extra };
}

test('o plugin registra exatamente as duas ferramentas do harness', async () => {
  const { context, tools } = fakeContext();
  await registerHarnessTools(context);
  assert.deepEqual([...tools.keys()].sort(), [STATUS_TOOL, PROVISION_TOOL].sort());
});

test('o registro não inicia workers automaticamente', async () => {
  const { deps, created } = await fakeDeps();
  const { context } = fakeContext();
  await registerHarnessTools(context, deps);
  assert.equal(created.length, 0);
});

test('a auto-verificação confirma que as duas tools estão no catálogo', async () => {
  const { context } = fakeContext();
  await registerHarnessTools(context);
  await verifyHarnessTools(context);
});

test('a auto-verificação falha quando uma tool não está registrada', async () => {
  const context = {
    location: { directory: '/repo' },
    session: { async get() { return { agent: 'skipper' }; } },
    tool: {
      async transform() { return { dispose() {} }; },
      async list() { return [{ id: PROVISION_TOOL }]; },
    },
  };
  await assert.rejects(() => verifyHarnessTools(context), (error) => error.code === 'tools_not_registered');
});

test('agente não autorizado é rejeitado pela identidade efetiva', async () => {
  const { deps, worktree, created } = await fakeDeps();
  const { context, tools } = fakeContext({ sessionAgent: 'rico' });
  await registerHarnessTools(context, deps);
  const tool = tools.get(PROVISION_TOOL);
  const result = await tool.execute(callInput(worktree), { sessionID: 'ses_x', agent: 'rico' });
  const payload = JSON.parse(result.content);
  assert.equal(payload.ok, false);
  assert.equal(payload.error.code, 'unauthorized_agent');
  assert.equal(created.length, 0, 'a ferramenta não deve delegar ao core quando não autorizada');
});

test('divergência entre contexto e sessão efetiva é rejeitada', async () => {
  const { deps, worktree } = await fakeDeps();
  const { context, tools } = fakeContext({ sessionAgent: 'build' });
  await registerHarnessTools(context, deps);
  const tool = tools.get(PROVISION_TOOL);
  const result = await tool.execute(callInput(worktree), { sessionID: 'ses_x', agent: 'skipper' });
  const payload = JSON.parse(result.content);
  assert.equal(payload.error.code, 'unauthorized_session');
});

test('worktree igual à localização do orquestrador é recusada', async () => {
  const { deps, worktree } = await fakeDeps();
  const { context, tools } = fakeContext({ directory: worktree });
  await registerHarnessTools(context, deps);
  const tool = tools.get(PROVISION_TOOL);
  const result = await tool.execute(callInput(`${worktree}/`), { sessionID: 'ses_x', agent: 'skipper' });
  const payload = JSON.parse(result.content);
  assert.equal(payload.error.code, 'invalid_request');
});

test('input sem worktree retorna invalid_request estruturado', async () => {
  const { deps } = await fakeDeps();
  const { context, tools } = fakeContext();
  await registerHarnessTools(context, deps);
  const tool = tools.get(PROVISION_TOOL);
  const result = await tool.execute(
    { taskId: 'T-1', worker: 'rico', agent: 'rico', pane: 'w1:p2' },
    { sessionID: 'ses_x', agent: 'skipper' },
  );
  const payload = JSON.parse(result.content);
  assert.equal(payload.ok, false);
  assert.equal(payload.error.code, 'invalid_request');
});

test('provisionamento autorizado delega ao mesmo core usado pelo CLI', async () => {
  const { deps, worktree, created, sessions } = await fakeDeps();
  const { context, tools } = fakeContext();
  await registerHarnessTools(context, deps);
  const tool = tools.get(PROVISION_TOOL);
  const result = await tool.execute(callInput(worktree), { sessionID: 'ses_x', agent: 'skipper' });
  const payload = JSON.parse(result.content);
  assert.equal(payload.ok, true);
  assert.equal(payload.status, 'active_validated');
  assert.equal(payload.sessionId, 'ses_1');
  assert.equal(created.length, 1);
  assert.equal(sessions.size, 1);
});

test('variante fora da allow-list é rejeitada pela mesma política do core', async () => {
  const { deps, worktree, created } = await fakeDeps();
  const { context, tools } = fakeContext();
  await registerHarnessTools(context, deps);
  const tool = tools.get(PROVISION_TOOL);
  const result = await tool.execute(
    callInput(worktree, { modelOverride: 'opencode-go/deepseek-v4.1-flash#max' }),
    { sessionID: 'ses_x', agent: 'skipper' },
  );
  const payload = JSON.parse(result.content);
  assert.equal(payload.ok, false);
  assert.equal(payload.error.code, 'model_not_allowed');
  assert.equal(created.length, 0, 'a política deve ser aplicada antes de criar a sessão');
});

test('o plugin usa a política injetada para autorizar tanto o chamador quanto o worker', async () => {
  const { deps, worktree, created } = await fakeDeps();
  const { context, tools } = fakeContext({ sessionAgent: 'custom' });
  const config = {
    workerModels: { rico: ['opencode-go/deepseek-v4.1-flash#low'] },
    protectedBranches: [],
    toolAgents: ['custom'],
    requireSeparateToolWorktree: true,
  };
  assert.throws(
    () => createHarnessPolicy({ ...config, workerModels: { rico: ['provider/model#'] } }),
    { code: 'invalid_policy' },
  );
  await registerHarnessTools(context, deps, createHarnessPolicy(config));
  const result = await tools.get(PROVISION_TOOL).execute(callInput(worktree), {
    sessionID: 'ses_x',
    agent: 'custom',
  });
  assert.equal(JSON.parse(result.content).error.code, 'model_not_allowed');
  assert.equal(created.length, 0);
});

test('harness_worker_status consulta sem criar sessão', async () => {
  const { deps, worktree, created } = await fakeDeps();
  const { context, tools } = fakeContext();
  await registerHarnessTools(context, deps);
  const tool = tools.get(STATUS_TOOL);
  const result = await tool.execute({ taskId: 'NOPE', worktree }, { sessionID: 'ses_x', agent: 'skipper' });
  const payload = JSON.parse(result.content);
  assert.equal(payload.ok, true);
  assert.equal(payload.found, false);
  assert.equal(created.length, 0);
});

test('harness_worker_status exige identidade autorizada', async () => {
  const { deps, worktree } = await fakeDeps();
  const { context, tools } = fakeContext({ sessionAgent: 'rico' });
  await registerHarnessTools(context, deps);
  const tool = tools.get(STATUS_TOOL);
  const result = await tool.execute({ taskId: 'T-1', worktree }, { sessionID: 'ses_x', agent: 'rico' });
  const payload = JSON.parse(result.content);
  assert.equal(payload.ok, false);
  assert.equal(payload.error.code, 'unauthorized_agent');
});

test('as ferramentas recusam worktrees de outro repositório antes de consultar ou criar estado', async () => {
  const local = await fakeDeps();
  const foreign = await fakeDeps();
  const inspectLocal = local.deps.git.inspect;
  local.deps.git.inspect = (directory) => directory === foreign.worktree
    ? foreign.deps.git.inspect(directory)
    : inspectLocal(directory);
  const stores = [];
  local.deps.storeFactory = (directory) => {
    stores.push(directory);
    return createStore(directory);
  };
  const { context, tools } = fakeContext({ directory: local.worktree });
  await registerHarnessTools(context, local.deps);
  const caller = { sessionID: 'ses_x', agent: 'skipper' };
  for (const name of [PROVISION_TOOL, STATUS_TOOL]) {
    const result = await tools.get(name).execute(callInput(foreign.worktree), caller);
    assert.equal(JSON.parse(result.content).error.code, 'external_worktree');
  }
  assert.deepEqual(stores, []);
  assert.deepEqual(local.created, []);
});

test('o schema de entrada não permite comandos arbitrários', async () => {
  const { deps } = await fakeDeps();
  const { context, tools } = fakeContext();
  await registerHarnessTools(context, deps);
  const schema = tools.get(PROVISION_TOOL).input;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual([...schema.required].sort(), ['agent', 'pane', 'taskId', 'worker', 'worktree']);
  assert.equal(schema.properties.command, undefined);
  assert.equal(schema.properties.shell, undefined);
});
