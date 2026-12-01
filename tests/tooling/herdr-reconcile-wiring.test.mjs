// Testes de wiring do plugin companheiro `herdr.reconcile`.
//
// Exercitam o entrypoint real (`index.ts`) contra um socket unix falso no lugar do Herdr: o que
// importa aqui é o que sai no socket — nenhum report quando há pendência real (permission e/ou
// question), quando o evento é de sessão filha ou quando o plugin não está sob o Herdr.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import net from 'node:net';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const WORKTREE = path.resolve(import.meta.dirname, '../..');
const PLUGIN = `${WORKTREE}/src/plugins/herdr-reconcile/index.ts`;

const HERDR_ENV_KEYS = ['HERDR_ENV', 'HERDR_SOCKET_PATH', 'HERDR_PANE_ID'];
const SESSION = 'ses_test_reconcile_root';
const PANE = 'wtest:p1';
const LIST_PANE = 'wtest:p2';
/** Framing do socket do Herdr: cada request/resposta é uma linha terminada por LF. */
const LF = String.fromCharCode(10);

function pane(paneId, sessionID) {
  return { pane_id: paneId, agent: 'opencode', agent_session: { value: sessionID } };
}

/**
 * Sobe um socket no lugar do Herdr. `pane.get` responde com `PANE` vinculado a `getSession`;
 * `pane.list` responde com `LIST_PANE` vinculado a `listSession` (lista vazia quando `null`). Os
 * defaults fazem o pane preferido vencer; os testes de fallback desalinham os dois.
 */
async function fakeHerdr({ getSession = SESSION, listSession = SESSION } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'herdr-reconcile-'));
  const socketPath = path.join(root, 'fake-herdr.sock');
  const received = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index;
      while ((index = buffer.indexOf(LF)) !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        const message = JSON.parse(line);
        received.push(message);
        const result =
          message.method === 'pane.get'
            ? { type: 'pane_info', pane: pane(PANE, getSession) }
            : message.method === 'pane.list'
              ? { type: 'pane_list', panes: listSession === null ? [] : [pane(LIST_PANE, listSession)] }
              : { type: 'ok' };
        socket.write(`${JSON.stringify({ id: message.id, result })}${LF}`);
      }
    });
  });
  await new Promise((resolve) => server.listen(socketPath, resolve));
  return {
    socketPath,
    received,
    async close() {
      server.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

function setEnv({ socketPath, paneId = PANE, herdr = '1' }) {
  const previous = Object.fromEntries(HERDR_ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.HERDR_ENV = herdr;
  process.env.HERDR_SOCKET_PATH = socketPath;
  process.env.HERDR_PANE_ID = paneId;
  return () => {
    for (const key of HERDR_ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  };
}

/** Contexto mínimo do plugin; as pendências são injetadas por teste. */
function fakeContext({ permissions = [], parentID, directory = WORKTREE } = {}) {
  const queued = [];
  const waiters = new Set();
  const wakeAll = () => {
    for (const resolve of [...waiters]) {
      waiters.delete(resolve);
      resolve();
    }
  };
  const ctx = {
    location: { directory },
    permission: { list: async () => permissions },
    session: { get: async ({ sessionID }) => ({ id: sessionID, parentID, location: { directory } }) },
    event: {
      subscribe: ({ signal }) => {
        signal.addEventListener('abort', wakeAll, { once: true });
        return (async function* () {
          while (!signal.aborted) {
            if (queued.length > 0) {
              yield queued.shift();
              continue;
            }
            await new Promise((resolve) => {
              waiters.add(resolve);
            });
          }
        })();
      },
    },
  };
  return {
    ctx,
    emit(event) {
      queued.push(event);
      wakeAll();
    },
  };
}

async function loadPlugin() {
  return (await import(PLUGIN)).default;
}

/**
 * `events` são emitidos em sequência imediata; `midflight` são emitidos com atraso, para exercitar
 * a janela do tick de reconciliação. `getSession`/`listSession` configuram o socket falso.
 */
async function run({
  events,
  midflight = [],
  permissions,
  parentID,
  herdr = '1',
  getSession,
  listSession,
  waitMs = 600,
}) {
  const herdrSocket = await fakeHerdr({ getSession, listSession });
  const restore = setEnv({ socketPath: herdrSocket.socketPath, herdr });
  const { ctx, emit } = fakeContext({ permissions, parentID });
  const plugin = await loadPlugin();
  const cleanup = await plugin.setup(ctx);
  const timers = [];
  try {
    for (const event of events) emit(event);
    for (const step of midflight) timers.push(setTimeout(() => emit(step.event), step.delayMs));
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  } finally {
    for (const timer of timers) clearTimeout(timer);
    if (typeof cleanup === 'function') await cleanup();
    restore();
    await herdrSocket.close();
  }
  return herdrSocket.received;
}

const failure = (sessionID = SESSION) => ({ type: 'session.execution.failed', data: { sessionID } });
const questionCreated = (id) => ({ type: 'form.created', data: { form: { id, sessionID: SESSION } } });
const questionAnswered = (id) => ({ type: 'form.replied', data: { id, sessionID: SESSION } });

function reports(received) {
  return received.filter((message) => message.method === 'pane.report_agent');
}

test('o plugin empacotado observa Herdr somente com opt-in daquela localização', async (t) => {
  const build = await mkdtemp(path.join(tmpdir(), 'crewcode-build-'));
  t.after(() => rm(build, { recursive: true, force: true }));
  await Promise.all([
    promisify(execFile)(
      process.execPath,
      ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json', '--outDir', build],
      { cwd: WORKTREE },
    ),
    symlink(path.join(WORKTREE, 'node_modules'), path.join(build, 'node_modules'), 'junction'),
    writeFile(path.join(build, 'package.json'), '{"type":"module"}\n'),
  ]);
  const restore = setEnv({ socketPath: '/unused-test-socket' });
  t.after(restore);
  const plugin = (await import(pathToFileURL(path.join(build, 'plugins/harness/index.js')).href)).default;
  const observed = [];
  for (const [directory, options] of [['/disabled', {}], ['/enabled', { herdrReconcile: true }]]) {
    const tools = [];
    const cleanup = await plugin.setup({
      location: { directory },
      options,
      tool: {
        async transform(register) {
          register({ add: ({ name }) => tools.push({ id: name }) });
        },
        async list() { return tools; },
      },
      event: {
        async *subscribe() { observed.push(directory); },
      },
    });
    await cleanup?.();
    assert.equal(tools.length, 2);
  }
  assert.deepEqual(observed, ['/enabled']);
});

test('o turno falho sem pendência reconcilia o pane para idle no socket', async () => {
  const received = await run({ events: [failure()] });
  const [report] = reports(received);
  assert.ok(report, 'o pane deve receber o report de reconciliação');
  assert.deepEqual(report.params, {
    pane_id: PANE,
    source: 'herdr:opencode',
    agent: 'opencode',
    seq: report.params.seq,
    state: 'idle',
    agent_session_id: SESSION,
  });
  assert.equal(typeof report.params.seq, 'number');
});

test('permission pendente não produz report', async () => {
  const received = await run({ events: [failure()], permissions: [{ id: 'per_1', sessionID: SESSION }] });
  assert.deepEqual(reports(received), []);
});

test('question pendente (form) não produz report', async () => {
  const received = await run({ events: [questionCreated('frm_1'), failure()] });
  assert.deepEqual(reports(received), []);
});

test('permission e question pendentes ao mesmo tempo não produzem report', async () => {
  const received = await run({
    events: [questionCreated('frm_1'), failure()],
    permissions: [{ id: 'per_1', sessionID: SESSION }],
  });
  assert.deepEqual(reports(received), []);
});

test('form.replied limpa o bloqueio e permite reconciliar depois', async () => {
  const received = await run({ events: [questionCreated('frm_1'), questionAnswered('frm_1'), failure()] });
  const [report] = reports(received);
  assert.ok(report, 'sem pendência remanescente a reconciliação deve ocorrer');
  assert.equal(report.params.state, 'idle');
  assert.equal(report.params.pane_id, PANE);
});

test('question criada durante a janela do tick é observada antes da decisão', async () => {
  const received = await run({
    events: [failure()],
    midflight: [{ delayMs: 60, event: questionCreated('frm_late') }],
  });
  assert.equal(
    reports(received).length,
    0,
    'a pendência surgida na janela impede a reconciliação',
  );
  assert.ok(
    received.some((message) => message.method === 'pane.get'),
    'o handler precisa já estar na janela quando a pendência chegou',
  );
});

test('o resolvedor cai em pane.list quando o pane do processo não hospeda a sessão', async () => {
  const received = await run({ events: [failure()], getSession: 'ses_outra', listSession: SESSION });
  const [report] = reports(received);
  assert.ok(report, 'a segunda tentativa deve reconciliar');
  assert.equal(report.params.pane_id, LIST_PANE);
  assert.equal(report.params.agent_session_id, SESSION);
  const methods = received.map((message) => message.method);
  assert.deepEqual(methods.slice(0, 2), ['pane.get', 'pane.list']);
});

test('sem pane vinculado à sessão o plugin não reporta', async () => {
  const received = await run({ events: [failure()], getSession: 'ses_outra', listSession: null });
  assert.deepEqual(reports(received), []);
});

test('evento de sessão filha não consulta nem reporta o pane', async () => {
  const received = await run({ events: [failure('ses_test_child')], parentID: 'ses_test_parent' });
  assert.deepEqual(received, []);
});

test('sem HERDR_ENV o plugin não observa o socket', async () => {
  const received = await run({ events: [failure()], herdr: '0' });
  assert.deepEqual(received, []);
});
