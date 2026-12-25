import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Writes through a unique temporary file and rename, so readers never see a partial file. */
export async function atomicWrite(
  path: string,
  contents: string,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { encoding: "utf8", flag: "wx" });
    await rename(temporaryPath, path);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

/**
 * A small JSON state file in the user zone. The state is rebuilt whenever the
 * file changes on disk (an imported configuration bundle, a hand edit), and
 * writes are serialized so concurrent commands cannot lose each other's change.
 * A missing or unreadable file yields the empty state.
 */
export class JsonStateFile<State> {
  readonly #path: string | undefined;
  readonly #create: (raw: unknown) => State;
  readonly #serialize: (state: State) => unknown;
  readonly #onUnreadable: () => void;
  #state: State;
  #stamp: string | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: {
    readonly path: string | undefined;
    readonly create: (raw: unknown) => State;
    readonly serialize: (state: State) => unknown;
    readonly onUnreadable: () => void;
  }) {
    this.#path = options.path;
    this.#create = options.create;
    this.#serialize = options.serialize;
    this.#onUnreadable = options.onUnreadable;
    this.#state = options.create(undefined);
  }

  get path(): string | undefined {
    return this.#path;
  }

  async current(): Promise<State> {
    if (this.#path === undefined) return this.#state;
    const stamp = await this.#currentStamp();
    if (stamp === this.#stamp) return this.#state;
    this.#stamp = stamp;
    if (stamp === undefined) {
      this.#state = this.#create(undefined);
      return this.#state;
    }
    try {
      this.#state = this.#create(
        JSON.parse(await readFile(this.#path, "utf8")),
      );
    } catch {
      this.#state = this.#create(undefined);
      this.#onUnreadable();
    }
    return this.#state;
  }

  /** Applies `change` to the freshest state and saves it; a throw saves nothing. */
  update<T>(change: (state: State) => T): Promise<T> {
    const next = this.#queue.then(async () => {
      if (this.#path === undefined)
        throw new Error(
          "Open or select a project folder to change configuration.",
        );
      const state = await this.current();
      try {
        const result = change(state);
        await atomicWrite(
          this.#path,
          `${JSON.stringify(this.#serialize(state), null, 2)}\n`,
        );
        this.#stamp = await this.#currentStamp();
        return result;
      } catch (error) {
        // Forces a re-read, dropping any in-memory change that was not saved.
        this.#stamp = "unsaved";
        throw error;
      }
    });
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #currentStamp(): Promise<string | undefined> {
    if (this.#path === undefined) return undefined;
    try {
      const info = await stat(this.#path);
      return `${info.mtimeMs}:${info.size}`;
    } catch {
      return undefined;
    }
  }
}
