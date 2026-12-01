import type { ProvisionError } from "./types.ts";

/**
 * Erro estruturado do harness. `code` é estável e consumível por CLI/plugin;
 * `details` carrega contexto diagnóstico sem vazar segredos.
 */
export class HarnessError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "HarnessError";
    this.code = code;
    this.details = details;
  }

  toProvisionError(): ProvisionError {
    const error: ProvisionError = { code: this.code, message: this.message };
    if (this.details !== undefined) error.details = this.details;
    return error;
  }
}

export function fail(
  code: string,
  message: string,
  details?: Record<string, unknown>,
): never {
  throw new HarnessError(code, message, details);
}

export function isHarnessError(value: unknown): value is HarnessError {
  return value instanceof HarnessError;
}
