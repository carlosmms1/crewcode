#!/usr/bin/env node
import { crewCodePolicy } from "../policy.ts";
import { createDefaultDeps, getWorkerStatus, provisionWorker } from "./index.ts";
import { formatModelRef } from "./config.ts";
import { HarnessError, isHarnessError } from "./errors.ts";
import { installAssets } from "./install-assets.ts";
import type { ProvisionRequest } from "./types.ts";

interface ParsedArgs {
  _: string[];
  flags: Record<string, string>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string> = {};
  const rest: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        index += 1;
      } else {
        flags[key] = "true";
      }
    } else {
      rest.push(token);
    }
  }
  return { _: rest, flags };
}

function printError(error: unknown): void {
  const payload = isHarnessError(error)
    ? { error: error.toProvisionError() }
    : { error: { code: "unexpected_error", message: (error as Error).message } };
  process.stderr.write(`${JSON.stringify(payload)}\n`);
}

function usage(): void {
  process.stderr.write(
    [
      "Uso:",
      "  crewcode provision --task-id <id> --name <worker> --agent <agente> --worktree <dir> --pane <pane> [--model <provider/model#variant>] [--timeout <ms>]",
      "  crewcode status --task-id <id> | --worktree <dir> [--pane <pane>]",
      "  crewcode install-assets [--global]",
    ].join("\n") + "\n",
  );
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const command = argv[0];
  const { flags } = parseArgs(argv.slice(1));

  if (command === undefined || command === "--help" || command === "-h" || command === "help") {
    usage();
    return command === undefined ? 2 : 0;
  }

  if (command === "install-assets") {
    const installArgs = argv.slice(1);
    if (installArgs.length > 1 || (installArgs.length === 1 && installArgs[0] !== "--global")) {
      usage();
      return 2;
    }
    const result = await installAssets(installArgs[0] === "--global");
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (command === "provision") {
    const request: ProvisionRequest = {
      taskId: flags["task-id"] ?? flags.taskId ?? "",
      worker: flags.name ?? flags.worker ?? "",
      agent: flags.agent ?? "",
      worktree: flags.worktree ?? "",
      pane: flags.pane ?? "",
    };
    if (flags.model !== undefined) request.modelOverride = flags.model;
    if (flags.timeout !== undefined) request.timeoutMs = Number(flags.timeout);
    const result = await provisionWorker(request, createDefaultDeps(crewCodePolicy));
    // Visão compatível com a interface histórica do shell (session/model string),
    // acrescida do estado estruturado de provisionamento.
    const view = {
      worker: result.worker,
      agent: result.agent,
      model: formatModelRef(result.model),
      worktree: result.worktree,
      pane: result.pane,
      session: result.sessionId,
      sessionId: result.sessionId,
      taskId: result.taskId,
      branch: result.branch,
      workspace: result.workspace,
      status: result.status,
      idempotent: result.idempotent,
      attempts: result.attempts,
      ...(result.error !== undefined ? { error: result.error } : {}),
    };
    process.stdout.write(`${JSON.stringify(view)}\n`);
    return result.error !== undefined ? 1 : 0;
  }

  if (command === "status") {
    const result = await getWorkerStatus(
      { taskId: flags["task-id"] ?? flags.taskId, worktree: flags.worktree, pane: flags.pane },
      createDefaultDeps(crewCodePolicy),
    );
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return result.found ? (result.consistent ? 0 : 1) : 1;
  }

  usage();
  return 2;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    if (error instanceof HarnessError || isHarnessError(error)) {
      printError(error);
      process.exit(1);
    }
    printError(error);
    process.exit(1);
  });
