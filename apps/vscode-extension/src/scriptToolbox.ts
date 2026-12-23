import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  MAX_SCRIPT_FILE_BYTES,
  MAX_SCRIPT_RELEASE_BYTES,
  SCRIPT_RELEASE_FILE,
  SCRIPT_SIGNATURE_FILE,
  ScriptReleaseError,
  verifyScriptRelease,
  type TrustedScriptKey,
  type VerifiedScriptRelease,
} from "@nexa-harness/runtime";
import type { Logger } from "./logging.js";

const HIGHEST_VERSION_KEY = "nexa.scripts.highestVersion";
const REVOKED_KEYS_KEY = "nexa.scripts.revokedKeyIds";
const CACHE_PREFIX = "v";

/** Subset of VS Code's Memento used to keep the rollback floor and revocations. */
export interface ScriptToolboxState {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void> | Promise<void>;
}

export interface ScriptToolboxOptions {
  readonly app: string;
  readonly extensionVersion: string;
  /** Publisher-synced scripts folder (contains release.json). */
  readonly publisherDir: string;
  readonly localOverrideDir?: string;
  /** Extension-owned folder for the last verified release. */
  readonly cacheDir: string;
  readonly state: ScriptToolboxState;
  readonly trustedKeys: readonly TrustedScriptKey[];
  readonly revokedKeyIds: readonly string[];
  readonly minSnapshotVersion: number;
  readonly logger: Logger;
}

export type ScriptToolboxSource = "remote" | "publisher" | "cache";

/**
 * Reads one release path (`release.json`, `catalog.json`, `javascript/x.js`) from
 * the publisher's hosted scripts folder. Returns undefined when the file is absent
 * and throws on transport failures or when the body exceeds `limit`.
 */
export type ScriptReleaseReader = (
  path: string,
  limit: number,
) => Promise<Uint8Array | undefined>;

/** What happened to the hosted release during a refresh. */
export type ScriptRemoteOutcome = "skipped" | "applied" | "absent" | "failed";

type LoadResult = VerifiedScriptRelease | "absent" | "rejected";

async function readBounded(
  path: string,
  limit: number,
): Promise<Uint8Array | undefined> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > limit) return undefined;
    return await readFile(path);
  } catch {
    return undefined;
  }
}

function releaseFilePath(root: string, path: string): string {
  return join(root, ...path.split("/"));
}

/**
 * Loads publisher scripts only after their signed release verifies, and holds
 * the verified bytes in memory so later disk changes cannot alter what runs.
 */
export class ScriptToolbox {
  readonly #options: ScriptToolboxOptions;
  #release: VerifiedScriptRelease | undefined;
  #refreshing: Promise<ScriptRemoteOutcome> | undefined;

  constructor(options: ScriptToolboxOptions) {
    this.#options = options;
  }

  /** The verified release, or undefined when no trusted release is available. */
  get current(): VerifiedScriptRelease | undefined {
    return this.#release;
  }

  /**
   * Re-verifies the available releases. With `remote`, the hosted release is
   * tried first; otherwise (or when it is absent or rejected) the local
   * publisher folder and then the verified cache are used.
   */
  refresh(
    options: { readonly remote?: ScriptReleaseReader } = {},
  ): Promise<ScriptRemoteOutcome> {
    this.#refreshing ??= this.#refresh(options.remote).finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  async #refresh(
    remote: ScriptReleaseReader | undefined,
  ): Promise<ScriptRemoteOutcome> {
    const logger = this.#options.logger;
    if (this.#options.trustedKeys.length === 0) {
      this.#release = undefined;
      logger.log("info", "scripts.toolbox.unavailable", {
        reason: "no-trusted-keys",
      });
      return "skipped";
    }
    let outcome: ScriptRemoteOutcome = "skipped";
    if (remote !== undefined) {
      const fromRemote = await this.#load(remote, "remote");
      if (typeof fromRemote === "object") {
        const persisted = await this.#accept(fromRemote, "remote");
        return persisted ? "applied" : "failed";
      }
      outcome = fromRemote === "absent" ? "absent" : "failed";
      logger.log(
        fromRemote === "absent" ? "info" : "warn",
        `scripts.remote.${outcome}`,
      );
    }
    const local =
      (root: string): ScriptReleaseReader =>
      (path, limit) =>
        readBounded(releaseFilePath(root, path), limit);
    const fromPublisher = await this.#load(
      local(this.#options.localOverrideDir ?? this.#options.publisherDir),
      "publisher",
    );
    if (typeof fromPublisher === "object") {
      await this.#accept(fromPublisher, "publisher");
      return outcome;
    }
    const cached = await this.#latestCacheDir();
    const fromCache = cached
      ? await this.#load(local(cached), "cache")
      : "absent";
    if (typeof fromCache === "object") {
      await this.#accept(fromCache, "cache");
      return outcome;
    }
    // Keep a release already verified in this session; otherwise stay unavailable.
    if (this.#release === undefined)
      logger.log("info", "scripts.toolbox.unavailable", {
        reason: "no-verified-release",
      });
    return outcome;
  }

  async #load(
    read: ScriptReleaseReader,
    source: ScriptToolboxSource,
  ): Promise<LoadResult> {
    let releaseBytes: Uint8Array | undefined;
    let signature: Uint8Array | undefined;
    try {
      releaseBytes = await read(SCRIPT_RELEASE_FILE, MAX_SCRIPT_RELEASE_BYTES);
      if (releaseBytes === undefined) return "absent";
      signature = await read(SCRIPT_SIGNATURE_FILE, 1024);
    } catch {
      this.#options.logger.log("warn", "scripts.release.rejected", {
        reason: source,
        errorCode: "release.read",
      });
      return "rejected";
    }
    if (signature === undefined) {
      this.#options.logger.log("warn", "scripts.release.rejected", {
        reason: source,
        errorCode: "release.signature_missing",
      });
      return "rejected";
    }
    const state = this.#options.state;
    try {
      return await verifyScriptRelease(
        {
          releaseBytes,
          signature: Buffer.from(signature).toString("utf8"),
          readFile: (path) => read(path, MAX_SCRIPT_FILE_BYTES),
        },
        {
          app: this.#options.app,
          extensionVersion: this.#options.extensionVersion,
          trustedKeys: this.#options.trustedKeys,
          revokedKeyIds: new Set([
            ...this.#options.revokedKeyIds,
            ...(state.get<string[]>(REVOKED_KEYS_KEY) ?? []),
          ]),
          minSnapshotVersion: Math.max(
            this.#options.minSnapshotVersion,
            state.get<number>(HIGHEST_VERSION_KEY) ?? 0,
          ),
        },
      );
    } catch (error) {
      this.#options.logger.log("warn", "scripts.release.rejected", {
        reason: source,
        errorCode:
          error instanceof ScriptReleaseError ? error.code : "release.error",
      });
      return "rejected";
    }
  }

  async #accept(
    release: VerifiedScriptRelease,
    source: ScriptToolboxSource,
  ): Promise<boolean> {
    const state = this.#options.state;
    const revoked = new Set(state.get<string[]>(REVOKED_KEYS_KEY) ?? []);
    const before = revoked.size;
    for (const keyId of release.revokedKeyIds) revoked.add(keyId);
    if (revoked.size !== before)
      await state.update(REVOKED_KEYS_KEY, [...revoked]);
    if (release.snapshotVersion > (state.get<number>(HIGHEST_VERSION_KEY) ?? 0))
      await state.update(HIGHEST_VERSION_KEY, release.snapshotVersion);
    this.#release = release;
    const cached = source === "cache" || (await this.#writeCache(release));
    const installed =
      source === "publisher" ||
      (this.#options.localOverrideDir === undefined &&
        (await this.#installPublisherRelease(release)));
    this.#options.logger.log("info", "scripts.toolbox.ready", {
      reason: source,
      count: release.catalog.entries.length,
    });
    return cached || installed;
  }

  async #latestCacheDir(): Promise<string | undefined> {
    let names: string[];
    try {
      names = await readdir(this.#options.cacheDir);
    } catch {
      return undefined;
    }
    const versions = names
      .filter((name) => /^v\d{1,15}$/u.test(name))
      .map((name) => Number(name.slice(CACHE_PREFIX.length)))
      .sort((a, b) => b - a);
    return versions.length === 0
      ? undefined
      : join(this.#options.cacheDir, `${CACHE_PREFIX}${versions[0]}`);
  }

  /** The config sync can replace this directory; recover it from the verified cache. */
  async #installPublisherRelease(
    release: VerifiedScriptRelease,
  ): Promise<boolean> {
    const target = this.#options.publisherDir;
    const root = dirname(target);
    const id = randomUUID();
    const staging = join(root, `.scripts-stage-${id}`);
    const previous = join(root, `.scripts-previous-${id}`);
    let movedPrevious = false;
    let installed = false;
    try {
      if (!(await lstat(root)).isDirectory())
        throw new Error("Not a publisher configuration directory.");
      await mkdir(staging);
      await this.#writeReleaseFiles(staging, release);
      const current = await lstat(target).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        },
      );
      if (current !== undefined) {
        if (!current.isDirectory())
          throw new Error("Not a publisher scripts directory.");
        await rename(target, previous);
        movedPrevious = true;
      }
      await rename(staging, target);
      installed = true;
      this.#options.logger.log("info", "scripts.publisher.installed", {
        count: release.catalog.entries.length,
      });
    } catch {
      this.#options.logger.log("warn", "scripts.publisher.install_failed");
      if (movedPrevious) {
        try {
          await rename(previous, target);
        } catch {
          this.#options.logger.log("warn", "scripts.publisher.restore_failed");
        }
      }
    } finally {
      try {
        await rm(installed ? previous : staging, {
          recursive: true,
          force: true,
        });
      } catch {
        this.#options.logger.log("warn", "scripts.publisher.cleanup_failed");
      }
    }
    return installed;
  }

  async #writeReleaseFiles(
    root: string,
    release: VerifiedScriptRelease,
  ): Promise<void> {
    await writeFile(join(root, SCRIPT_RELEASE_FILE), release.releaseBytes);
    await writeFile(join(root, SCRIPT_SIGNATURE_FILE), release.signature);
    for (const [path, bytes] of release.files) {
      const file = releaseFilePath(root, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
  }

  /** Persists the verified bytes for offline startup; the cache is re-verified when used. */
  async #writeCache(release: VerifiedScriptRelease): Promise<boolean> {
    const root = this.#options.cacheDir;
    const target = join(root, `${CACHE_PREFIX}${release.snapshotVersion}`);
    const temp = join(root, `.tmp-${randomUUID()}`);
    let written = false;
    try {
      await mkdir(temp, { recursive: true });
      await this.#writeReleaseFiles(temp, release);
      await rm(target, { recursive: true, force: true });
      await rename(temp, target);
      written = true;
      for (const name of await readdir(root))
        if (name !== `${CACHE_PREFIX}${release.snapshotVersion}`)
          await rm(join(root, name), { recursive: true, force: true });
    } catch {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined);
      this.#options.logger.log("warn", "scripts.cache.write_failed", {
        errorCode: "cache.write",
      });
    }
    return written;
  }
}
