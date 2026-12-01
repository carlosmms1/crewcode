import { constants } from "node:fs";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

async function installDirectory(source: string, target: string, result: { installed: number; skipped: number }): Promise<void> {
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      await installDirectory(from, to, result);
    } else if (entry.isFile()) {
      try {
        await copyFile(from, to, constants.COPYFILE_EXCL);
        result.installed += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        result.skipped += 1;
      }
    }
  }
}

export async function installAssets(global: boolean): Promise<{ directory: string; installed: number; skipped: number }> {
  const assets = path.resolve(import.meta.dirname, "../../src");
  const directory = global
    ? path.resolve(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "opencode")
    : path.resolve(".opencode");
  const result = { directory, installed: 0, skipped: 0 };
  for (const name of ["agents", "skills"]) {
    await installDirectory(path.join(assets, name), path.join(directory, name), result);
  }
  return result;
}
