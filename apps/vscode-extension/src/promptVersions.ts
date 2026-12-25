import { randomUUID } from "node:crypto";
import {
  SystemPromptStore,
  type SystemPromptVersion,
} from "@nexa-commons/sdk/resources";
import { JsonStateFile } from "./atomicFile.js";
import type { Logger } from "./logging.js";

export const PROMPT_VERSIONS_FILENAME = "versions.json";

/**
 * Authored system-prompt versions kept in the user zone
 * (`prompts\versions.json`). The commons {@link SystemPromptStore} owns the
 * version rules; this class adds the file, which is re-read when it changes,
 * so an imported configuration bundle applies on the next turn.
 */
export class PromptVersions {
  readonly #file: JsonStateFile<SystemPromptStore>;
  readonly #logger: Logger;

  constructor(path: string | undefined, logger: Logger) {
    this.#logger = logger;
    this.#file = new JsonStateFile({
      path,
      create: (raw) => new SystemPromptStore(raw),
      serialize: (store) => store.snapshot(),
      onUnreadable: () => logger.log("warn", "prompts.versions.unreadable"),
    });
  }

  async list(): Promise<readonly SystemPromptVersion[]> {
    return (await this.#file.current()).list();
  }

  async active(): Promise<SystemPromptVersion | undefined> {
    return (await this.#file.current()).active();
  }

  /** Text appended to the composed prompt; empty when no version is active. */
  async activeText(): Promise<string> {
    return (await this.#file.current()).activeText();
  }

  /** Saves `text` as a new version and makes it the active one. */
  create(label: string, text: string): Promise<SystemPromptVersion> {
    return this.#update((store) => {
      const version = store.create({
        id: randomUUID(),
        label,
        text,
        createdAt: new Date().toISOString(),
      });
      store.activate(version.id);
      return version;
    });
  }

  activate(id: string): Promise<SystemPromptVersion> {
    return this.#update((store) => store.activate(id));
  }

  deactivate(): Promise<void> {
    return this.#update((store) => store.deactivate());
  }

  remove(id: string): Promise<boolean> {
    return this.#update((store) => store.remove(id));
  }

  async #update<T>(change: (store: SystemPromptStore) => T): Promise<T> {
    const result = await this.#file.update(change);
    this.#logger.log("info", "prompts.versions.saved", {
      count: (await this.#file.current()).list().length,
    });
    return result;
  }
}
