// Plugin local OpenCode v2 do harness de provisionamento.
//
// Carregado automaticamente a partir de `.opencode/plugins/`. Não inicia
// workers no carregamento: apenas registra as ferramentas tipadas que delegam
// ao mesmo Provisioner Core usado pelo CLI.
import { Plugin } from "@opencode/plugin";
import reconcile from "../herdr-reconcile/index.ts";
import { registerHarnessTools, verifyHarnessTools, type HarnessPluginContext } from "./tools.ts";

export default Plugin.define({
  id: "harness.provisioner",
  async setup(ctx) {
    const context = ctx as unknown as HarnessPluginContext;
    await registerHarnessTools(context);
    // Auto-verificação: a location só fica "active" se as duas tools foram
    // efetivamente registradas no catálogo do servidor. Assim, `GET /api/plugin`
    // com status "active" prova que `harness_provision_worker` e
    // `harness_worker_status` estão disponíveis.
    await verifyHarnessTools(context);
    if (ctx.options.herdrReconcile === true) {
      return reconcile.setup(ctx);
    }
  },
});
