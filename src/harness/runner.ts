import { spawn } from "node:child_process";
import { HarnessError } from "./errors.ts";

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  /** Timeout finito para o processo externo. Default: 120000 ms. */
  timeoutMs?: number;
}

export type Runner = (
  command: string,
  args: string[],
  options?: RunOptions,
) => Promise<CommandResult>;

export const DEFAULT_RUN_TIMEOUT_MS = 120_000;

/**
 * Runner padrão: executa `command` diretamente (sem shell), com argv explícito.
 * Usar argv — e não uma string de shell — elimina injeção via argumentos.
 * Um timeout finito encerra processos externos pendurados e devolve erro
 * estruturado, evitando provisionamento preso segurando o lock.
 */
export const defaultRunner: Runner = (command, args, options = {}) =>
  new Promise<CommandResult>((resolve, reject) => {
    const timeoutMs = options.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (settle: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      settle();
    };
    timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() =>
        reject(
          new HarnessError("process_timeout", `${command} excedeu ${timeoutMs}ms`, {
            command,
            args,
            timeoutMs,
          }),
        ),
      );
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", (error) => {
      finish(() =>
        reject(new HarnessError("process_spawn_failed", `falha ao executar ${command}: ${error.message}`)),
      );
    });
    child.on("close", (code) => {
      finish(() => resolve({ code: code ?? -1, stdout, stderr }));
    });
    if (options.input !== undefined) {
      child.stdin.end(options.input);
    } else {
      child.stdin.end();
    }
  });

export interface JsonEnvelope {
  data?: unknown;
  result?: unknown;
  error?: unknown;
}

export function parseJson(text: string, context: string): unknown {
  const trimmed = text.trim();
  if (trimmed === "") {
    throw new HarnessError("empty_output", `${context}: saída vazia`);
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new HarnessError("invalid_output", `${context}: saída não é JSON válido`, {
      preview: trimmed.slice(0, 200),
    });
  }
}

export function asRecord(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HarnessError("invalid_output", `${context}: estrutura JSON inesperada`);
  }
  return value as Record<string, unknown>;
}
