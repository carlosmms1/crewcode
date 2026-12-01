import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createProvisioner } from '../../src/harness/provisioner.ts';
import { createStore } from '../../src/harness/store.ts';
import {
  AGENT_RESOLUTION_ATTEMPTS,
  AGENT_RESOLUTION_INTERVAL_MS,
  normalizeRequest,
} from '../../src/harness/config.ts';
import { HarnessError } from '../../src/harness/errors.ts';
import { defaultRunner } from '../../src/harness/runner.ts';
import { createHarnessPolicy, crewCodePolicy } from '../../src/policy.ts';

const RICO_MODEL = { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' };

async function harness(overrides = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-core-'));
  const commonDir = path.join(root, '.git');
  await mkdir(commonDir, { recursive: true });
  const worktree = await realpath(root);

  const state = {
    agents: [{ id: 'rico', mode: 'all', model: RICO_MODEL }],
    models: [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high', 'low'] }],
    sessions: new Map(),
    created: [],
    startCalls: [],
    failCreate: false,
    failStart: false,
    skipAgentSession: false,
    mutateSession: undefined,
    gitContext: {
      worktree,
      toplevel: worktree,
      gitDir: path.join(commonDir, 'worktrees/x'),
      commonDir,
      branch: 'task/T-1',
      headCommit: 'abc123',
      linkedWorktree: true,
    },
    panes: new Map([
      ['w1:p2', { paneId: 'w1:p2', workspaceId: 'w1', foregroundCwd: worktree }],
      ['w1:p3', { paneId: 'w1:p3', workspaceId: 'w1', foregroundCwd: worktree }],
    ]),
    processInfo: new Map([
      ['w1:p2', { paneId: 'w1:p2', shellPid: 4242, foreground: [] }],
      ['w1:p3', { paneId: 'w1:p3', shellPid: 4243, foreground: [] }],
    ]),
    agentsWorktree: undefined,
    modelsWorktree: undefined,
    agentReads: [],
    agentsSequence: undefined,
    agentsError: undefined,
    sleeps: [],
    clock: Date.parse('2026-01-01T00:00:00.000Z'),
  };

  let counter = 0;
  const opencode = {
    async listEffectiveAgents(wt) {
      state.agentsWorktree = wt;
      state.agentReads.push(wt);
      // Falha do adapter (CLI/JSON inválido): deve propagar, nunca virar retry.
      if (state.agentsError !== undefined) throw state.agentsError;
      // Sequência explícita (ex.: 1ª leitura sem os agentes do projeto, 2ª com
      // eles) simula o cache frio de worktree nova. Sem sequência, devolve a
      // lista fixa e o comportamento anterior permanece idêntico.
      if (Array.isArray(state.agentsSequence)) {
        const index = Math.min(state.agentReads.length - 1, state.agentsSequence.length - 1);
        return state.agentsSequence[index];
      }
      return state.agents;
    },
    async listModels(worktree) {
      state.modelsWorktree = worktree;
      return state.models;
    },
    async createSession(input) {
      if (state.failCreate) throw new HarnessError('session_create_failed', 'mock create failure');
      counter += 1;
      const id = `ses_${counter}`;
      state.created.push({ id, ...input });
      const session = { id, agent: input.agent, model: input.model, directory: input.directory };
      if (state.mutateSession) state.mutateSession(session);
      state.sessions.set(id, session);
      return { id };
    },
    async getSession(id) {
      const session = state.sessions.get(id);
      if (!session) throw new HarnessError('session_missing', `sessão ${id} não existe`);
      return session;
    },
  };

  const herdr = {
    async getPane(paneId) {
      const pane = state.panes.get(paneId);
      if (!pane) throw new HarnessError('pane_unavailable', `pane ${paneId} indisponível`);
      return pane;
    },
    async getProcessInfo(paneId) {
      const info = state.processInfo.get(paneId);
      if (!info) throw new HarnessError('pane_unavailable', `process-info indisponível: ${paneId}`);
      return info;
    },
    async startAgent(input) {
      state.startCalls.push(input);
      if (state.failStart) throw new HarnessError('agent_start_failed', 'mock start failure');
      const pane = state.panes.get(input.pane);
      if (pane) {
        pane.agent = 'opencode';
        if (!state.skipAgentSession) {
          pane.agentSession = { agent: 'opencode', source: 'herdr:opencode', value: input.sessionId };
        }
        pane.foregroundCwd = input.worktree;
      }
    },
  };

  const git = {
    async inspect() {
      return state.gitContext;
    },
  };

  const deps = {
    policy: crewCodePolicy,
    repositoryDirectory: worktree,
    git,
    opencode,
    herdr,
    storeFactory: (dir) => createStore(dir),
    now: () => new Date((state.clock += 1000)),
    env: {},
    // Determinismo: registra a espera pedida sem agendar timer real.
    sleep: async (ms) => {
      state.sleeps.push(ms);
    },
  };

  Object.assign(state, overrides);
  if (overrides.commonDir === undefined) state.gitContext.commonDir = commonDir;
  return { root, worktree, commonDir, state, deps, provisioner: createProvisioner(deps) };
}

function request(worktree, extra = {}) {
  return { taskId: 'T-1', worker: 'rico', agent: 'rico', worktree, pane: 'w1:p2', ...extra };
}

test('agente/modelo válidos geram sessão com a configuração correta', async () => {
  const { worktree, state, provisioner } = await harness();
  const result = await provisioner.provision(request(worktree));
  assert.equal(result.status, 'active_validated');
  assert.equal(result.sessionId, 'ses_1');
  assert.deepEqual(result.model, RICO_MODEL);
  assert.equal(result.branch, 'task/T-1');
  assert.equal(result.idempotent, false);
  assert.equal(state.created.length, 1);
  assert.deepEqual(state.created[0].model, RICO_MODEL);
});

test('a configuração é resolvida na worktree solicitada', async () => {
  const { worktree, state, provisioner } = await harness();
  await provisioner.provision(request(worktree));
  assert.equal(state.agentsWorktree, worktree);
  assert.equal(state.created[0].directory, worktree);
});

test('agente inexistente é rejeitado', async () => {
  const { worktree, state, provisioner } = await harness({ agents: [] });
  await assert.rejects(() => provisioner.provision(request(worktree)), (error) => error.code === 'agent_not_found');
  assert.equal(state.created.length, 0);
});

test('primeira leitura sem o agente e segunda com o agente conclui o provisionamento', async () => {
  const { worktree, state, provisioner } = await harness({
    agentsSequence: [[], [{ id: 'rico', mode: 'all', model: RICO_MODEL }]],
  });
  const result = await provisioner.provision(request(worktree));
  assert.equal(result.status, 'active_validated');
  assert.equal(result.sessionId, 'ses_1');
  assert.equal(state.agentReads.length, 2, 'deve reconsultar uma única vez');
  assert.deepEqual(
    state.sleeps,
    [AGENT_RESOLUTION_INTERVAL_MS],
    'deve aguardar o intervalo configurado entre as leituras',
  );
  assert.equal(state.created.length, 1);
});

test('agente realmente ausente esgota as tentativas e falha com agent_not_found', async () => {
  const { worktree, state, provisioner } = await harness({ agents: [] });
  await assert.rejects(
    () => provisioner.provision(request(worktree)),
    (error) => {
      assert.equal(error.code, 'agent_not_found');
      assert.equal(error.message, 'agente não encontrado na worktree: rico');
      return true;
    },
  );
  assert.equal(state.agentReads.length, AGENT_RESOLUTION_ATTEMPTS, 'tentativas limitadas, sem loop longo');
  assert.equal(state.sleeps.length, AGENT_RESOLUTION_ATTEMPTS - 1, 'não espera após a última tentativa');
  assert.equal(state.created.length, 0);
});

test('erro do adapter ao listar agentes propaga imediatamente, sem reconsulta', async () => {
  const failure = new HarnessError('opencode_agents_failed', 'opencode debug agents falhou');
  const { worktree, state, provisioner } = await harness({ agentsError: failure });
  await assert.rejects(
    () => provisioner.provision(request(worktree)),
    (error) => {
      assert.equal(error.code, 'opencode_agents_failed');
      assert.equal(error.message, 'opencode debug agents falhou');
      return true;
    },
  );
  assert.equal(state.agentReads.length, 1, 'erro do adapter não deve ser reconsultado');
  assert.deepEqual(state.sleeps, [], 'erro do adapter não deve gerar espera');
  assert.equal(state.created.length, 0);
});

test('agente presente na primeira leitura não reconsulta nem espera', async () => {
  const { worktree, state, provisioner } = await harness();
  const result = await provisioner.provision(request(worktree));
  assert.equal(result.status, 'active_validated');
  assert.equal(state.agentReads.length, 1, 'sem cache frio, uma única leitura');
  assert.deepEqual(state.sleeps, [], 'nenhuma espera quando o agente já está visível');
});

test('retry de agente não relaxa a política: modelo fora da allow-list continua recusado', async () => {
  const { worktree, state, provisioner } = await harness({
    agentsSequence: [
      [],
      [{ id: 'rico', mode: 'all', model: { providerID: 'opencode-go', id: 'glm-5.3-flash' } }],
    ],
    models: [{ providerID: 'opencode-go', id: 'glm-5.3-flash', variants: [] }],
  });
  await assert.rejects(
    () => provisioner.provision(request(worktree)),
    (error) => error.code === 'model_not_allowed',
  );
  assert.equal(state.created.length, 0, 'não deve criar sessão');
  assert.equal(state.startCalls.length, 0, 'não deve iniciar worker');
});

test('agente resolvido no retry em modo subagent continua recusado', async () => {
  const { worktree, provisioner } = await harness({
    agentsSequence: [[], [{ id: 'rico', mode: 'subagent', model: RICO_MODEL }]],
  });
  await assert.rejects(
    () => provisioner.provision(request(worktree)),
    (error) => error.code === 'agent_incompatible',
  );
});

test('agente em modo subagent é rejeitado', async () => {
  const { worktree, provisioner } = await harness({
    agents: [{ id: 'rico', mode: 'subagent', model: RICO_MODEL }],
  });
  await assert.rejects(() => provisioner.provision(request(worktree)), (error) => error.code === 'agent_incompatible');
});

test('modelo autorizado ausente do catálogo é rejeitado', async () => {
  const { worktree, provisioner } = await harness({ models: [] });
  await assert.rejects(
    () => provisioner.provision(request(worktree)),
    (error) => error.code === 'model_unavailable',
  );
});

test('variante autorizada ausente do catálogo é rejeitada', async () => {
  const { worktree, provisioner } = await harness({
    models: [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high'] }],
  });
  await assert.rejects(
    () => provisioner.provision(request(worktree, { modelOverride: 'opencode-go/deepseek-v4.1-flash#low' })),
    (error) => error.code === 'variant_unavailable',
  );
});

test('modelo padrão fora da allow-list é rejeitado como model_not_allowed', async () => {
  const { worktree, state, provisioner } = await harness({
    agents: [{ id: 'rico', mode: 'all', model: { providerID: 'opencode-go', id: 'glm-5.3-flash' } }],
    models: [{ providerID: 'opencode-go', id: 'glm-5.3-flash', variants: [] }],
  });
  await assert.rejects(
    () => provisioner.provision(request(worktree)),
    (error) => error.code === 'model_not_allowed',
  );
  assert.equal(state.created.length, 0, 'não deve criar sessão para modelo não autorizado');
  assert.equal(state.startCalls.length, 0, 'não deve iniciar worker para modelo não autorizado');
});

test('override fora da allow-list é rejeitado como model_not_allowed', async () => {
  const { worktree, state, provisioner } = await harness({
    models: [{ providerID: 'opencode-go', id: 'glm-5.3-flash', variants: [] }],
  });
  await assert.rejects(
    () => provisioner.provision(request(worktree, { modelOverride: 'opencode-go/glm-5.3-flash' })),
    (error) => error.code === 'model_not_allowed',
  );
  assert.equal(state.created.length, 0);
  assert.equal(state.startCalls.length, 0);
});

test('a rejeição por política ocorre antes de criar sessão, iniciar worker e persistir estado', async () => {
  const { worktree, state, provisioner } = await harness({
    models: [{ providerID: 'opencode-go', id: 'glm-5.3-flash', variants: [] }],
  });
  await assert.rejects(
    () => provisioner.provision(request(worktree, { modelOverride: 'opencode-go/glm-5.3-flash' })),
    (error) => error.code === 'model_not_allowed',
  );
  assert.equal(state.created.length, 0, 'nenhuma sessão deve ser criada');
  assert.equal(state.startCalls.length, 0, 'nenhum worker deve ser iniciado');
  const status = await provisioner.status({ taskId: 'T-1', worktree });
  assert.equal(status.found, false, 'nenhum estado deve ter sido persistido');
});

test('variante não autorizada falha mesmo existindo no catálogo', async () => {
  const { worktree, state, provisioner } = await harness({
    models: [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high', 'low', 'max'] }],
  });
  await assert.rejects(
    () => provisioner.provision(request(worktree, { modelOverride: 'opencode-go/deepseek-v4.1-flash#max' })),
    (error) => error.code === 'model_not_allowed',
  );
  assert.equal(state.created.length, 0);
});

test('o erro de política informa agente, modelo solicitado e opções permitidas', async () => {
  const { worktree, provisioner } = await harness({
    models: [{ providerID: 'opencode-go', id: 'glm-5.3-flash', variants: [] }],
  });
  await assert.rejects(
    () => provisioner.provision(request(worktree, { modelOverride: 'opencode-go/glm-5.3-flash' })),
    (error) => {
      assert.equal(error.code, 'model_not_allowed');
      assert.match(error.message, /rico/);
      assert.match(error.message, /opencode-go\/glm-5\.3-flash/);
      assert.deepEqual(error.details.agent, 'rico');
      assert.equal(error.details.requested, 'opencode-go/glm-5.3-flash');
      assert.deepEqual(error.details.allowed, [
        'opencode-go/deepseek-v4.1-flash#high',
        'opencode-go/deepseek-v4.1-flash#low',
      ]);
      return true;
    },
  );
});

test('rico, recruta e kowalski continuam provisionáveis com seus modelos atuais', async () => {
  const cases = [
    {
      agent: 'rico',
      model: { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' },
      models: [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high', 'low'] }],
    },
    {
      agent: 'recruta',
      model: { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' },
      models: [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high', 'low'] }],
    },
    {
      agent: 'kowalski',
      model: { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' },
      models: [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high', 'low'] }],
    },
  ];
  for (const entry of cases) {
    const { worktree, provisioner } = await harness({
      agents: [{ id: entry.agent, mode: 'all', model: entry.model }],
      models: entry.models,
    });
    const result = await provisioner.provision(request(worktree, { agent: entry.agent, worker: entry.agent }));
    assert.equal(result.status, 'active_validated', `agente ${entry.agent}`);
    assert.deepEqual(result.model, entry.model);
  }
});

test('override de review crítico do kowalski (#max) continua autorizado', async () => {
  const { worktree, provisioner } = await harness({
    agents: [
      {
        id: 'kowalski',
        mode: 'all',
        model: { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' },
      },
    ],
    models: [{ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variants: ['high', 'max'] }],
  });
  const result = await provisioner.provision(
    request(worktree, {
      agent: 'kowalski',
      worker: 'kowalski',
      modelOverride: 'opencode-go/deepseek-v4.1-flash#max',
    }),
  );
  assert.equal(result.status, 'active_validated');
  assert.deepEqual(result.model, { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'max' });
});

test('pane ocupado não gera worker pronto', async () => {
  const { worktree, state, provisioner } = await harness();
  const pane = state.panes.get('w1:p2');
  pane.agent = 'opencode';
  pane.agentSession = { agent: 'opencode', source: 'x', value: 'ses_other' };
  await assert.rejects(() => provisioner.provision(request(worktree)), (error) => error.code === 'pane_busy');
  assert.equal(state.created.length, 0);
});

test('pane em worktree divergente é rejeitado', async () => {
  const { worktree, state, provisioner } = await harness();
  state.panes.get('w1:p2').foregroundCwd = '/outra/worktree';
  await assert.rejects(() => provisioner.provision(request(worktree)), (error) => error.code === 'pane_worktree_mismatch');
  assert.equal(state.created.length, 0);
});

test('sessão persistida divergente fica inconsistente e é preservada', async () => {
  const { worktree, state, provisioner } = await harness();
  state.mutateSession = (session) => {
    session.agent = 'outro';
  };
  const result = await provisioner.provision(request(worktree));
  assert.equal(result.status, 'inconsistent');
  assert.equal(result.error.code, 'session_mismatch');
  assert.equal(state.sessions.size, 1, 'a sessão criada não deve ser apagada');
  assert.equal(state.startCalls.length, 0);
});

test('Herdr que não confirma a sessão fica inconsistente e preserva a sessão', async () => {
  const { worktree, state, provisioner } = await harness();
  state.skipAgentSession = true;
  const result = await provisioner.provision(request(worktree));
  assert.equal(result.status, 'inconsistent');
  assert.equal(result.error.code, 'worker_unconfirmed');
  assert.equal(state.sessions.size, 1);
});

test('chamadas repetidas para a mesma tarefa não duplicam workers', async () => {
  const { worktree, state, provisioner } = await harness();
  const first = await provisioner.provision(request(worktree));
  const second = await provisioner.provision(request(worktree));
  assert.equal(state.created.length, 1);
  assert.equal(second.idempotent, true);
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(second.status, 'active_validated');
});

test('conflito de identidade da tarefa é explícito', async () => {
  const { worktree, state, provisioner } = await harness({
    agents: [
      { id: 'rico', mode: 'all', model: RICO_MODEL },
      { id: 'recruta', mode: 'all', model: RICO_MODEL },
    ],
  });
  await provisioner.provision(request(worktree));
  await assert.rejects(
    () => provisioner.provision(request(worktree, { agent: 'recruta', worker: 'recruta' })),
    (error) => error.code === 'task_conflict',
  );
  assert.equal(state.created.length, 1);
});

test('chamadas concorrentes não criam provisionamentos conflitantes', async () => {
  const { worktree, state, provisioner } = await harness();
  const [a, b] = await Promise.allSettled([
    provisioner.provision(request(worktree)),
    provisioner.provision(request(worktree)),
  ]);
  assert.equal(state.created.length, 1);
  const fulfilled = [a, b].filter((entry) => entry.status === 'fulfilled');
  const rejected = [a, b].filter((entry) => entry.status === 'rejected');
  assert.ok(fulfilled.length >= 1);
  if (rejected.length === 1) {
    assert.equal(rejected[0].reason.code, 'task_locked');
  }
});

test('falha parcial preserva a sessão criada', async () => {
  const { worktree, state, provisioner } = await harness({ failStart: true });
  const result = await provisioner.provision(request(worktree));
  assert.equal(result.status, 'session_created');
  assert.equal(result.error.code, 'agent_start_failed');
  assert.equal(state.sessions.size, 1, 'a sessão criada não deve ser apagada');
});

test('retry com outra política retoma a sessão preservada após falha de start', async () => {
  const { worktree, commonDir, state, deps, provisioner } = await harness({ failStart: true });
  const first = await provisioner.provision(request(worktree));
  assert.equal(first.status, 'session_created');
  assert.equal(first.sessionId, 'ses_1');

  const policyConfig = {
    workerModels: { rico: ['opencode-go/deepseek-v4.1-flash#high'] },
    protectedBranches: ['task/T-1'],
    toolAgents: [],
    requireSeparateToolWorktree: true,
  };
  const blocked = createProvisioner({ ...deps, policy: createHarnessPolicy(policyConfig) });
  const recordPath = path.join(createStore(commonDir).dir, 'tasks', 'T-1.json');
  const before = await readFile(recordPath, 'utf8');
  await assert.rejects(() => blocked.provision(request(worktree)), { code: 'protected_branch' });
  assert.equal(await readFile(recordPath, 'utf8'), before);
  assert.equal((await blocked.status({ taskId: 'T-1', worktree })).record.sessionId, first.sessionId);

  state.failStart = false;
  const policy = createHarnessPolicy({ ...policyConfig, protectedBranches: [] });
  const updated = createProvisioner({ ...deps, policy });
  const second = await updated.provision(request(worktree));
  assert.equal(second.status, 'active_validated');
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(second.idempotent, true);
  assert.equal(second.attempts, 2);
  assert.equal(second.error, undefined);
  assert.equal(state.created.length, 1, 'retry não deve criar outra sessão');
  assert.deepEqual(state.startCalls.map((call) => call.sessionId), [first.sessionId, first.sessionId]);
  assert.equal(state.startCalls.length, 2, 'retry deve repetir somente o start');
});

test('uma política alternativa pode autorizar um agente e uma branch fora da política padrão', async () => {
  const model = { providerID: 'provider', id: 'model' };
  const { worktree, state, deps } = await harness({
    agents: [{ id: 'custom', mode: 'primary', model }],
    models: [{ ...model, variants: [] }],
  });
  state.gitContext.branch = 'main';
  const policy = createHarnessPolicy({
    workerModels: { custom: ['provider/model'] },
    protectedBranches: ['release'],
    toolAgents: [],
    requireSeparateToolWorktree: true,
  });
  const result = await createProvisioner({ ...deps, policy }).provision(request(worktree, { agent: 'custom' }));
  assert.equal(result.status, 'active_validated');
  assert.equal(result.agent, 'custom');
  assert.deepEqual(result.model, model);
});

test('falha antes da sessão permite retry com a mesma identidade', async () => {
  const { worktree, state, provisioner } = await harness({ failCreate: true });
  const first = await provisioner.provision(request(worktree));
  assert.equal(first.status, 'failed');
  assert.equal(first.error.code, 'session_create_failed');
  assert.equal(state.created.length, 0);

  state.failCreate = false;
  const second = await provisioner.provision(request(worktree));
  assert.equal(second.status, 'active_validated');
  assert.equal(second.attempts, 2);
  assert.equal(second.error, undefined, 'retry bem-sucedido não deve propagar erro histórico');
  assert.equal(state.created.length, 1);

  // O histórico permanece observável no registro, sem virar erro do resultado.
  const stored = await provisioner.status({ taskId: 'T-1', worktree });
  assert.ok(stored.record.errors.some((entry) => entry.code === 'session_create_failed'));
});

test('status/reconciliação detecta inconsistências sem efeitos colaterais', async () => {
  const { worktree, state, provisioner } = await harness();
  await provisioner.provision(request(worktree));
  const createdBefore = state.created.length;

  state.panes.set('w1:p2', { paneId: 'w1:p2', workspaceId: 'w1', foregroundCwd: '/outra' });
  const status = await provisioner.status({ taskId: 'T-1', worktree });
  assert.equal(status.found, true);
  assert.equal(status.consistent, false);
  assert.ok(status.inconsistencies.some((entry) => entry.startsWith('herdr:')));
  assert.equal(state.created.length, createdBefore, 'status não deve criar sessão');
});

test('status de tarefa desconhecida não cria nada', async () => {
  const { worktree, state, provisioner } = await harness();
  const status = await provisioner.status({ taskId: 'NOPE', worktree });
  assert.equal(status.found, false);
  assert.equal(state.created.length, 0);
});

test('catálogo de modelos é resolvido na worktree', async () => {
  const { worktree, state, provisioner } = await harness();
  await provisioner.provision(request(worktree));
  assert.equal(state.modelsWorktree, worktree);
});

test('agente fora da lista de provisionáveis é rejeitado', async () => {
  const { worktree, provisioner } = await harness({
    agents: [
      { id: 'rico', mode: 'all', model: RICO_MODEL },
      { id: 'skipper', mode: 'primary', model: RICO_MODEL },
      { id: 'luther', mode: 'subagent', model: RICO_MODEL },
    ],
  });
  for (const agent of ['skipper', 'luther']) {
    await assert.rejects(
      () => provisioner.provision(request(worktree, { agent })),
      (error) => error.code === 'agent_not_allowed',
    );
  }
});

test('pane com processo em foreground não é considerado disponível', async () => {
  const { worktree, state, provisioner } = await harness();
  state.processInfo.set('w1:p2', {
    paneId: 'w1:p2',
    shellPid: 4242,
    foreground: [{ name: 'vim', argv: ['vim'], cwd: worktree, pid: 99 }],
  });
  await assert.rejects(() => provisioner.provision(request(worktree)), (error) => error.code === 'pane_busy');
  assert.equal(state.created.length, 0);
});

test('concorrência entre taskIds diferentes preserva ambos os registros', async () => {
  const { worktree, provisioner } = await harness();
  const results = await Promise.all([
    provisioner.provision(request(worktree, { taskId: 'T-1' })),
    provisioner.provision(request(worktree, { taskId: 'T-2', worker: 'recruta', pane: 'w1:p3' })),
  ]);
  assert.deepEqual(
    results.map((entry) => entry.status),
    ['active_validated', 'active_validated'],
  );
  const list = await provisioner.status({ taskId: 'T-1', worktree });
  assert.equal(list.found, true);
  const other = await provisioner.status({ taskId: 'T-2', worktree });
  assert.equal(other.found, true);
});

test('mesmo taskId com worker diferente é conflito explícito', async () => {
  const { worktree, provisioner } = await harness();
  await provisioner.provision(request(worktree, { taskId: 'T-1', worker: 'rico' }));
  await assert.rejects(
    () => provisioner.provision(request(worktree, { taskId: 'T-1', worker: 'outro' })),
    (error) => error.code === 'task_conflict',
  );
});

test('provisionamento recusado no checkout primário', async () => {
  const iso = await harness();
  iso.state.gitContext.linkedWorktree = false;
  await assert.rejects(
    () => iso.provisioner.provision(request(iso.worktree)),
    (error) => error.code === 'worktree_not_isolated',
  );
});

test('provisionamento recusado em branch protegida', async () => {
  const iso = await harness();
  iso.state.gitContext.branch = 'main';
  await assert.rejects(
    () => iso.provisioner.provision(request(iso.worktree)),
    (error) => error.code === 'protected_branch',
  );
});

test('lock antigo não é roubado automaticamente por TTL', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-lock-'));
  const store = createStore(path.join(root, '.git'));
  const locksDir = path.join(store.dir, 'locks');
  await mkdir(locksDir, { recursive: true });
  const lockPath = path.join(locksDir, 'T-LOCK.lock');
  await writeFile(lockPath, JSON.stringify({ taskId: 'T-LOCK', token: 'owner' }));
  const old = new Date(Date.now() - 60 * 60 * 1000);
  await utimes(lockPath, old, old);

  await assert.rejects(() => store.withLock('T-LOCK', async () => undefined), (error) => error.code === 'task_locked');
  assert.equal(JSON.parse(await readFile(lockPath, 'utf8')).token, 'owner');
});

test('runner encerra processo externo pendurado com erro estruturado', async () => {
  await assert.rejects(
    () => defaultRunner(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 50 }),
    (error) => error.code === 'process_timeout',
  );
});

test('normalizeRequest aceita pane do Herdr com sufixo alfanumérico (base36)', () => {
  for (const pane of ['w3:p1J', 'w3:pQ', 'p2']) {
    const normalized = normalizeRequest({
      taskId: 'T-PANE',
      worker: 'rico',
      agent: 'rico',
      worktree: '/tmp/worktree',
      pane,
    });
    assert.equal(normalized.pane, pane);
  }
  assert.throws(
    () =>
      normalizeRequest({
        taskId: 'T-PANE',
        worker: 'rico',
        agent: 'rico',
        worktree: '/tmp/worktree',
        pane: 'w3:t18',
      }),
    (error) => error.code === 'invalid_request',
  );
});
