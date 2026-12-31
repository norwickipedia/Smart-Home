import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";

/** Tiny JSON file store in the add-on's persistent /data folder. */
export class JsonStore<T> {
  private path: string;
  private value: T;

  constructor(dataDir: string, file: string, initial: T) {
    this.path = join(dataDir, file);
    this.value = initial;
    if (existsSync(this.path)) {
      try {
        this.value = JSON.parse(readFileSync(this.path, "utf8")) as T;
      } catch (err) {
        console.error(`[store] ignoring unreadable ${this.path}:`, err);
      }
    }
  }

  get(): T {
    return this.value;
  }

  set(value: T): void {
    this.value = value;
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2));
    renameSync(tmp, this.path);
  }
}
