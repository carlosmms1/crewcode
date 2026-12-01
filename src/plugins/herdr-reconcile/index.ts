// Plugin companheiro de reconciliação de estado do pane.
//
// A integração gerenciada pelo Herdr marca o pane como `blocked` quando o turno falha. Sem
// permission/question pendente, esse estado fica preso e `herdr agent prompt` passa a responder
// `agent_blocked`, exigindo recuperação manual por `herdr pane run`.
//
// Este companheiro observa `session.execution.failed` da sessão RAIZ desta localização, espera um
// tick, confirma que NÃO há permission/question pendente e, só então, envia `pane.report_agent`
// com `state: "idle"` e `seq` maior — reconciliando o estado. Bloqueio legítimo nunca é mascarado:
// em qualquer dúvida (pane não vinculado à sessão, probe indisponível) nada é enviado.
//
// O núcleo testável está em `reconcile.ts`; aqui só vivem a descoberta de eventos e o socket.
import { Plugin } from "@opencode/plugin";
import {
  RECONCILE_STATE,
  REPORT_METHOD,
  REPORT_SOURCE,
  createBlockerTracker,
  createPaneResolver,
  createReconciler,
  createReporter,
  createSocketQuery,
  createSocketTransport,
  encodeReport,
  type PaneQueries,
  type SocketMessage,
} from "./reconcile.ts";

/** Janela para uma pendência legítima se materializar antes de decidir reconciliar. */
const TICK_MS = 250;

/** Limite para encerrar a observação sem segurar o dispose do plugin. */
const DISPOSE_TIMEOUT_MS = 2_000;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

export default Plugin.define({
  id: "herdr.reconcile",
  async setup(ctx) {
    const socketPath = process.env.HERDR_SOCKET_PATH;
    if (process.env.HERDR_ENV !== "1" || socketPath === undefined || socketPath === "") {
      return;
    }

    const query = createSocketQuery(socketPath);
    const send = createSocketTransport(socketPath);
    let messageSeq = 0;
    const message = (method: string, params: Record<string, unknown>): SocketMessage => ({
      id: `${REPORT_SOURCE}:reconcile:${Date.now()}:${messageSeq++}`,
      method,
      params,
    });

    const paneQueries: PaneQueries = {
      get: (paneId) => query(message("pane.get", { pane_id: paneId })),
      list: () => query(message("pane.list", {})),
    };
    const resolvePane = createPaneResolver(paneQueries, process.env.HERDR_PANE_ID);

    const reporter = createReporter();
    const questions = createBlockerTracker();
    const directory = ctx.location.directory;
    const controller = new AbortController();

    const reconciler = createReconciler({
      resolvePane,
      hasPendingBlocker: async (sessionID) => {
        const permissions = await ctx.permission.list({ sessionID });
        return permissions.length > 0 || questions.hasPending(sessionID);
      },
      reportIdle: async (paneId, sessionID): Promise<number> => {
        const { seq, request } = reporter.report(paneId, REPORT_METHOD, {
          state: RECONCILE_STATE,
          agent_session_id: sessionID,
        });
        await send(encodeReport(request));
        return seq;
      },
      waitTick: () => wait(TICK_MS),
    });

    const reconcileFailure = async (sessionID: string): Promise<void> => {
      const session = await ctx.session.get({ sessionID }).catch(() => undefined);
      if (session === undefined) return;
      await reconciler.handle({
        sessionID,
        isChild: session.parentID !== undefined,
        isPaneRoot: session.location.directory === directory,
      });
    };

    const inFlight = new Set<Promise<void>>();
    // A reconciliação espera o tick e os probes: ela precisa correr FORA do `for await` para que
    // o loop continue consumindo eventos e alimentando o rastreador de pendências durante essa
    // janela (um `form.created` que chegue ali é observado antes da decisão).
    const detach = (work: Promise<void>): void => {
      const tracked = work
        .catch((error) => {
          console.warn("herdr.reconcile: reconciliação ignorada após falha de processamento", error);
        })
        .finally(() => {
          inFlight.delete(tracked);
        });
      inFlight.add(tracked);
    };

    const task = (async () => {
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
        try {
          switch (event.type) {
            case "form.created":
              questions.observe("question", event.data.form.sessionID, event.data.form.id);
              break;
            case "form.replied":
            case "form.cancelled":
              questions.answered("question", event.data.sessionID, event.data.id);
              break;
            case "session.deleted":
              questions.clear(event.data.sessionID);
              break;
            case "session.execution.failed":
              detach(reconcileFailure(event.data.sessionID));
              break;
            default:
              break;
          }
        } catch (error) {
          console.warn("herdr.reconcile: evento ignorado após falha de processamento", error);
        }
      }
    })();

    return async () => {
      controller.abort();
      const settled = (async () => {
        await Promise.allSettled([...inFlight]);
        await task.catch(() => {});
      })();
      await Promise.race([settled, wait(DISPOSE_TIMEOUT_MS)]);
    };
  },
});
