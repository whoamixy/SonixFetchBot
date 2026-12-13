import fs from "node:fs";
import path from "node:path";
import { cfg } from "@/lib/config";
import { safeJoin } from "@/lib/security";

/**
 * Storage abstraction. Only the local-disk backend ships; implement this interface
 * (e.g. S3-compatible) and return it from getStorage() to scale beyond one volume.
 */
export interface StorageBackend {
  readonly name: string;
  /** Copies a finished file into the archive under a content-addressed key (dedup by hash). */
  put(srcPath: string, hash: string, ext: string): Promise<{ key: string; existed: boolean }>;
  absolutePath(key: string): string;
  exists(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
}

const SAFE_EXT = /^[a-z0-9]{2,5}$/;
const SAFE_HASH = /^[a-f0-9]{64}$/;

export class LocalStorage implements StorageBackend {
  readonly name = "local";
  constructor(private root: string) {}

  absolutePath(key: string): string {
    return safeJoin(this.root, key);
  }

  async put(srcPath: string, hash: string, ext: string) {
    if (!SAFE_HASH.test(hash) || !SAFE_EXT.test(ext)) throw new Error("Invalid archive key");
    const key = `${hash.slice(0, 2)}/${hash}.${ext}`;
    const dest = this.absolutePath(key);
    if (await this.exists(key)) return { key, existed: true };
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.tmp`;
    await fs.promises.copyFile(srcPath, tmp);
    await fs.promises.rename(tmp, dest);
    return { key, existed: false };
  }

  async exists(key: string) {
    try {
      await fs.promises.access(this.absolutePath(key));
      return true;
    } catch {
      return false;
    }
  }

  async remove(key: string) {
    await fs.promises.rm(this.absolutePath(key), { force: true });
  }
}

let instance: StorageBackend | null = null;
let instanceRoot = "";

export function getStorage(): StorageBackend {
  const root = cfg().storageDir;
  if (!instance || instanceRoot !== root) {
    instance = new LocalStorage(root);
    instanceRoot = root;
  }
  return instance;
}

export async function ensureTmpDir(sub = ""): Promise<string> {
  const dir = sub ? safeJoin(cfg().tmpDir, sub) : cfg().tmpDir;
  await fs.promises.mkdir(dir, { recursive: true });
  return dir;
}

/** Remove temp files older than maxAgeMs (recursively). Returns number of removed files. */
export async function cleanTmp(maxAgeMs = cfg().tmpMaxAgeMin * 60_000): Promise<number> {
  let removed = 0;
  const walk = async (dir: string) => {
    let entries: fs.Dirent[] = [];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else {
        const st = await fs.promises.stat(p).catch(() => null);
        if (st && Date.now() - st.mtimeMs > maxAgeMs) {
          await fs.promises.rm(p, { force: true });
          removed++;
        }
      }
    }
  };
  await walk(cfg().tmpDir);
  return removed;
}
