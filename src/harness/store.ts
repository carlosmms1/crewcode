import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { HarnessError } from "./errors.ts";
import type { WorkerRecord } from "./types.ts";

export interface Store {
  readonly dir: string;
  get(taskId: string): Promise<WorkerRecord | undefined>;
  list(): Promise<WorkerRecord[]>;
  upsert(record: WorkerRecord): Promise<WorkerRecord>;
  withLock<T>(taskId: string, fn: () => Promise<T>): Promise<T>;
}

interface LockHandle {
  path: string;
  token: string;
}

function fileNameFor(taskId: string): string {
  // encodeURIComponent preserva a unicidade entre taskIds (ex.: "a:b" != "a@b")
  // e mantém o nome seguro para o filesystem.
  return `${encodeURIComponent(taskId)}.json`;
}

async function writeAtomic(file: string, contents: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  await writeFile(tmp, contents, "utf8");
  await rename(tmp, file);
}

export function createStore(commonDir: string): Store {
  const dir = path.join(commonDir, "harness");
  const tasksDir = path.join(dir, "tasks");
  const locksDir = path.join(dir, "locks");

  const readTask = async (taskId: string): Promise<WorkerRecord | undefined> => {
    const file = path.join(tasksDir, fileNameFor(taskId));
    try {
      const raw = await readFile(file, "utf8");
      const parsed = JSON.parse(raw) as WorkerRecord;
      if (typeof parsed !== "object" || parsed === null || parsed.taskId !== taskId) {
        throw new HarnessError("store_corrupt", "registro de tarefa com estrutura inválida", { file });
      }
      return parsed;
    } catch (error) {
      if (error instanceof HarnessError) throw error;
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new HarnessError("store_unreadable", "não foi possível ler o registro da tarefa", {
        file,
        cause: (error as Error).message,
      });
    }
  };

  const acquire = async (taskId: string): Promise<LockHandle> => {
    await mkdir(locksDir, { recursive: true });
    const lockPath = path.join(locksDir, `${encodeURIComponent(taskId)}.lock`);
    const attempt = async (): Promise<LockHandle | undefined> => {
      const token = randomUUID();
      try {
        const handle = await open(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
        await handle.writeFile(JSON.stringify({ taskId, pid: process.pid, at: new Date().toISOString(), token }));
        await handle.close();
        return { path: lockPath, token };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        return undefined;
      }
    };

    const first = await attempt();
    if (first !== undefined) return first;

    // Não rouba locks por TTL: um processo externo pode continuar ativo além de
    // qualquer prazo arbitrário. A recuperação de lock órfão é deliberadamente
    // manual, evitando abrir uma segunda execução concorrente da mesma tarefa.
    throw new HarnessError("task_locked", `já existe um provisionamento em andamento para a tarefa ${taskId}`, {
      taskId,
    });
  };

  // Release condicional: só remove o lock se o token ainda for do detentor
  // atual. Impede que um detentor antigo (ou expirado) apague o lock de um
  // novo detentor após roubo por TTL.
  const release = async (lock: LockHandle): Promise<void> => {
    try {
      const raw = await readFile(lock.path, "utf8");
      const parsed = JSON.parse(raw) as { token?: unknown };
      if (parsed.token === lock.token) {
        await unlink(lock.path);
      }
    } catch {
      // lock já removido ou substituído; nada a fazer
    }
  };

  return {
    dir,
    async get(taskId: string): Promise<WorkerRecord | undefined> {
      return readTask(taskId);
    },
    async list(): Promise<WorkerRecord[]> {
      let entries: string[];
      try {
        entries = await readdir(tasksDir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
      const records: WorkerRecord[] = [];
      for (const entry of entries) {
        if (!entry.endsWith(".json")) continue;
        try {
          const raw = await readFile(path.join(tasksDir, entry), "utf8");
          records.push(JSON.parse(raw) as WorkerRecord);
        } catch {
          // Registro ilegível não deve impedir a listagem dos demais.
        }
      }
      return records;
    },
    async upsert(record: WorkerRecord): Promise<WorkerRecord> {
      // Cada tarefa tem seu próprio arquivo: mutações concorrentes de taskIds
      // diferentes não competem pelo mesmo estado.
      await mkdir(tasksDir, { recursive: true });
      const file = path.join(tasksDir, fileNameFor(record.taskId));
      await writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
      return record;
    },
    async withLock<T>(taskId: string, fn: () => Promise<T>): Promise<T> {
      const lock = await acquire(taskId);
      try {
        return await fn();
      } finally {
        await release(lock);
      }
    },
  };
}
