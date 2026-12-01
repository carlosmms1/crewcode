// Testes do plugin companheiro `herdr.reconcile`.
//
// Cobrem o núcleo com socket/relógio/probes injetados: protocolo de report do Herdr (socket,
// request em uma linha, `seq`), resolução do pane vinculado à sessão e a decisão de reconciliar
// (erro sem pendência → `idle`; erro com pendência → nada; sessão filha → não interfere).
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  RECONCILE_STATE,
  createBlockerTracker,
  createPaneResolver,
  createReconciler,
  createReporter,
  createReportSequencer,
  createSocketQuery,
  createSocketTransport,
  encodeReport,
  findPaneBySession,
  paneAgentOf,
  paneFromGetResponse,
  paneIdOf,
  paneSessionOf,
  panesFromListResponse,
  socketEndpoint,
} from '../../src/plugins/herdr-reconcile/reconcile.ts';

const CLOCK_START = 1_700_000_000_000;

function fakeSocket() {
  const listeners = new Map();
  const socket = {
    writes: [],
    destroyed: false,
    write(data) {
      socket.writes.push(data);
    },
    on(event, listener) {
      const current = listeners.get(event) ?? [];
      current.push(listener);
      listeners.set(event, current);
      return socket;
    },
    setTimeout(ms, listener) {
      globalThis.setTimeout(listener, ms);
      return socket;
    },
    destroy() {
      socket.destroyed = true;
    },
    emit(event, ...args) {
      for (const listener of listeners.get(event) ?? []) listener(...args);
    },
  };
  return socket;
}

function pane(paneId, sessionID, agent = 'opencode') {
  return { pane_id: paneId, agent, agent_session: { source: 'herdr:opencode', agent, value: sessionID } };
}

// --- protocolo de report ---------------------------------------------------------------

test('a sequência de report é monotônica e acompanha o relógio', () => {
  let clock = CLOCK_START;
  const sequencer = createReportSequencer(() => clock);
  const first = sequencer.next();
  const second = sequencer.next();
  assert.ok(second > first, 'segundo seq deve ser maior que o primeiro');
  assert.equal(sequencer.peek(), second);
  clock += 5_000;
  const third = sequencer.next();
  assert.equal(third, clock * 1000, 'seq avança para o relógio quando ele avança');
});

test('o report replica o formato do protocolo do Herdr', () => {
  let clock = CLOCK_START;
  const reporter = createReporter({
    now: () => clock,
    random: () => 0.25,
    sequencer: createReportSequencer(() => clock),
  });
  const { seq, request } = reporter.report('w1:p2', 'pane.report_agent', {
    state: 'idle',
    agent_session_id: 'ses_root',
  });
  assert.equal(request.method, 'pane.report_agent');
  assert.equal(request.id, `herdr:opencode:${CLOCK_START}:250000`);
  assert.deepEqual(request.params, {
    pane_id: 'w1:p2',
    source: 'herdr:opencode',
    agent: 'opencode',
    seq,
    state: 'idle',
    agent_session_id: 'ses_root',
  });
});

test('o report omite campos opcionais ausentes', () => {
  const reporter = createReporter({ now: () => CLOCK_START });
  const { request } = reporter.report('w1:p2', 'pane.report_agent', {});
  assert.equal('state' in request.params, false);
  assert.equal('agent_session_id' in request.params, false);
});

test('o request vai em uma única linha terminada por \\n', () => {
  const payload = encodeReport({ id: 'x', method: 'pane.report_agent', params: { pane_id: 'w1:p2' } });
  assert.equal(payload.endsWith('\n'), true);
  assert.equal(payload.split('\n').length, 2, 'nenhuma quebra de linha interna');
  assert.deepEqual(JSON.parse(payload), {
    id: 'x',
    method: 'pane.report_agent',
    params: { pane_id: 'w1:p2' },
  });
});

test('o endpoint do socket difere entre POSIX e Windows', () => {
  assert.equal(socketEndpoint('/run/herdr.sock', 'linux'), '/run/herdr.sock');
  assert.equal(socketEndpoint('herdr.sock', 'win32'), '\\\\.\\pipe\\herdr.sock');
});

test('o transporte escreve no socket e resolve na resposta', async () => {
  const socket = fakeSocket();
  let endpoint;
  const send = createSocketTransport('/run/herdr.sock', {
    connect: (value) => {
      endpoint = value;
      return socket;
    },
  });
  const pending = send('payload\n');
  assert.deepEqual(socket.writes, ['payload\n']);
  socket.emit('data', 'ok');
  await pending;
  assert.equal(endpoint, '/run/herdr.sock');
  assert.equal(socket.destroyed, true);
});

test('o transporte resolve em erro e quando o connector falha', async () => {
  const socket = fakeSocket();
  const send = createSocketTransport('/run/herdr.sock', { connect: () => socket });
  const failing = send('payload\n');
  socket.emit('error', new Error('sem socket'));
  await failing;

  const broken = createSocketTransport('/run/herdr.sock', {
    connect: () => {
      throw new Error('socket inexistente');
    },
  });
  await broken('payload\n');
});

test('o transporte resolve por timeout sem resposta', async () => {
  const socket = fakeSocket();
  const send = createSocketTransport('/run/herdr.sock', { connect: () => socket, timeoutMs: 10 });
  await send('payload\n');
  assert.equal(socket.destroyed, true);
});

// --- consultas de pane ----------------------------------------------------------------

test('as consultas extraem panes das respostas do socket', () => {
  const list = { result: { type: 'pane_list', panes: [pane('w1:p1', 'ses_a'), pane('w1:p2', 'ses_b')] } };
  assert.equal(panesFromListResponse(list).length, 2);
  assert.deepEqual(panesFromListResponse({ error: { code: 'invalid_request' } }), []);

  const get = { result: { type: 'pane_info', pane: pane('w1:p2', 'ses_b') } };
  assert.equal(paneIdOf(paneFromGetResponse(get)), 'w1:p2');
  assert.equal(paneSessionOf(paneFromGetResponse(get)), 'ses_b');
  assert.equal(paneAgentOf(paneFromGetResponse(get)), 'opencode');
  assert.equal(paneFromGetResponse({ error: {} }), undefined);
});

test('a busca por sessão ignora panes de outras sessões e outros agentes', () => {
  const panes = [pane('w1:p1', 'ses_a'), { pane_id: 'w1:p9', agent: 'shell' }, pane('w1:p2', 'ses_b', 'outro')];
  assert.equal(findPaneBySession(panes, 'ses_b'), undefined, 'agente diferente não é reconciliado');
  assert.equal(findPaneBySession([...panes, pane('w1:p3', 'ses_b')], 'ses_b'), 'w1:p3');
  assert.equal(findPaneBySession(panes, 'ses_inexistente'), undefined);
});

test('o resolvedor aceita o pane preferido só quando o Herdr confirma o vínculo', async () => {
  const queries = {
    get: async (paneId) => ({ result: { pane: pane(paneId, 'ses_outra') } }),
    list: async () => ({ result: { panes: [pane('w1:p1', 'ses_outra'), pane('w1:p2', 'ses_root')] } }),
  };
  const resolver = createPaneResolver(queries, 'w1:p1');
  assert.equal(await resolver('ses_root'), 'w1:p2', 'cai na lista quando o pane do processo não hospeda a sessão');

  const own = createPaneResolver(
    { get: async (paneId) => ({ result: { pane: pane(paneId, 'ses_root') } }), list: async () => ({ error: {} }) },
    'w1:p1',
  );
  assert.equal(await own('ses_root'), 'w1:p1');

  const missing = createPaneResolver({ get: async () => ({ error: {} }), list: async () => ({ error: {} }) }, 'w1:p1');
  assert.equal(await missing('ses_root'), undefined);
});

test('a consulta resolve com o JSON da primeira linha e não rejeita em falha', async () => {
  const socket = fakeSocket();
  const query = createSocketQuery('/run/herdr.sock', { connect: () => socket, timeoutMs: 20 });
  const pending = query({ id: 'q1', method: 'pane.get', params: { pane_id: 'w1:p2' } });
  assert.equal(socket.writes[0], '{"id":"q1","method":"pane.get","params":{"pane_id":"w1:p2"}}\n');
  socket.emit('data', '{"result":');
  socket.emit('data', '{"panes":[]}}\n');
  assert.deepEqual(await pending, { result: { panes: [] } });

  const broken = fakeSocket();
  const failing = createSocketQuery('/run/herdr.sock', { connect: () => broken, timeoutMs: 20 });
  const failingPending = failing({ id: 'q2', method: 'pane.list', params: {} });
  broken.emit('error', new Error('sem socket'));
  assert.equal(await failingPending, undefined);

  const silent = fakeSocket();
  const timingOut = createSocketQuery('/run/herdr.sock', { connect: () => silent, timeoutMs: 10 });
  assert.equal(await timingOut({ id: 'q3', method: 'pane.list', params: {} }), undefined);
});

// --- pendências -----------------------------------------------------------------------

test('o rastreador de pendências isola por sessão', () => {
  const tracker = createBlockerTracker();
  tracker.observe('question', 'ses_a', 'frm_1');
  assert.equal(tracker.hasPending('ses_a'), true);
  assert.equal(tracker.hasPending('ses_b'), false);
  tracker.answered('question', 'ses_a', 'frm_1');
  assert.equal(tracker.hasPending('ses_a'), false);
  tracker.observe('question', 'ses_a', 'frm_2');
  tracker.clear('ses_a');
  assert.equal(tracker.hasPending('ses_a'), false);
  tracker.observe('question', '', 'frm_3');
  assert.equal(tracker.hasPending(''), false);
});

// --- decisão de reconciliação ---------------------------------------------------------

test('AC(a): erro sem pendência reconcilia para idle com seq maior que o report blocked', async () => {
  let clock = CLOCK_START;
  const reporter = createReporter({
    now: () => clock,
    random: () => 0.5,
    sequencer: createReportSequencer(() => clock),
  });
  const blocked = reporter.report('w1:p2', 'pane.report_agent', { state: 'blocked', agent_session_id: 'ses_root' });
  clock += 250;

  const delivered = [];
  const reconciler = createReconciler({
    resolvePane: async () => 'w1:p2',
    hasPendingBlocker: async () => false,
    reportIdle: async (paneId, sessionID) => {
      const { seq, request } = reporter.report(paneId, 'pane.report_agent', {
        state: 'idle',
        agent_session_id: sessionID,
      });
      delivered.push(request);
      return seq;
    },
    waitTick: async () => {},
  });

  const outcome = await reconciler.handle({ sessionID: 'ses_root', isChild: false, isPaneRoot: true });
  assert.equal(outcome.action, 'reconciled');
  assert.equal(outcome.state, RECONCILE_STATE);
  assert.equal(outcome.state, 'idle');
  assert.equal(outcome.paneId, 'w1:p2');
  assert.ok(outcome.seq > blocked.seq, 'seq da reconciliação vence o report blocked');
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].method, 'pane.report_agent');
  assert.deepEqual(delivered[0].params.state, 'idle');
  assert.equal(delivered[0].params.agent_session_id, 'ses_root');
});

test('AC(a): a decisão só ocorre após o tick e após resolver o pane', async () => {
  const order = [];
  const reconciler = createReconciler({
    resolvePane: async () => {
      order.push('resolvePane');
      return 'w1:p2';
    },
    hasPendingBlocker: async () => {
      order.push('probe');
      return false;
    },
    reportIdle: async () => {
      order.push('report');
      return 1;
    },
    waitTick: async () => {
      order.push('tick');
    },
  });
  await reconciler.handle({ sessionID: 'ses_root', isChild: false, isPaneRoot: true });
  assert.deepEqual(order, ['resolvePane', 'tick', 'probe', 'report']);
});

test('AC(b): permission/question pendente não gera nenhum report', async () => {
  let reports = 0;
  const reconciler = createReconciler({
    resolvePane: async () => 'w1:p2',
    hasPendingBlocker: async () => true,
    reportIdle: async () => {
      reports += 1;
      return 1;
    },
    waitTick: async () => {},
  });
  const outcome = await reconciler.handle({ sessionID: 'ses_root', isChild: false, isPaneRoot: true });
  assert.equal(outcome.action, 'skipped');
  assert.equal(outcome.reason, 'pending-blocker');
  assert.equal(reports, 0);
});

test('AC(b): probe indisponível não reconcilia (fail-closed)', async () => {
  let reports = 0;
  const reconciler = createReconciler({
    resolvePane: async () => 'w1:p2',
    hasPendingBlocker: async () => {
      throw new Error('permission indisponível');
    },
    reportIdle: async () => {
      reports += 1;
      return 1;
    },
    waitTick: async () => {},
  });
  const outcome = await reconciler.handle({ sessionID: 'ses_root', isChild: false, isPaneRoot: true });
  assert.equal(outcome.action, 'skipped');
  assert.equal(outcome.reason, 'probe-failed');
  assert.equal(reports, 0);
});

test('AC(c): evento de sessão filha não interfere', async () => {
  let touched = 0;
  const reconciler = createReconciler({
    resolvePane: async () => {
      touched += 1;
      return 'w1:p2';
    },
    hasPendingBlocker: async () => {
      touched += 1;
      return false;
    },
    reportIdle: async () => {
      touched += 1;
      return 1;
    },
    waitTick: async () => {},
  });
  const outcome = await reconciler.handle({ sessionID: 'ses_child', isChild: true, isPaneRoot: true });
  assert.equal(outcome.action, 'skipped');
  assert.equal(outcome.reason, 'child-session');
  assert.equal(touched, 0, 'nenhuma dependência deve ser consultada');
});

test('sessão de outra localização e pane ausente são ignorados', async () => {
  let reports = 0;
  const deps = {
    resolvePane: async () => 'w1:p2',
    hasPendingBlocker: async () => false,
    reportIdle: async () => {
      reports += 1;
      return 1;
    },
    waitTick: async () => {},
  };
  const reconciler = createReconciler(deps);
  const foreign = await reconciler.handle({ sessionID: 'ses_outra', isChild: false, isPaneRoot: false });
  assert.equal(foreign.reason, 'foreign-session');

  const noPane = await createReconciler({ ...deps, resolvePane: async () => undefined }).handle({
    sessionID: 'ses_root',
    isChild: false,
    isPaneRoot: true,
  });
  assert.equal(noPane.reason, 'no-pane');

  const noSession = await reconciler.handle({ sessionID: '', isChild: false, isPaneRoot: true });
  assert.equal(noSession.reason, 'no-session');
  assert.equal(reports, 0);
});
