import type { Book } from "./book";

/** A project that is not on the server yet. */
export type Waiting = { book: Book; time: number; remoteId?: string | undefined };
export type SyncStore = {
  read(id: string): Promise<Waiting | undefined>;
  /** Remember the ID of the project on the server. */
  rename(id: string, remoteId: string): Promise<void>;
  /** Remove the mark if the project did not change since `time`. True if it did so. */
  sent(id: string, time: number): Promise<boolean>;
  /** Do not send this project again. */
  keepLocal(id: string): Promise<void>;
};

export const REMOTE_URL = "/api/studio/projects";
export const TIMEOUT_MS = 60_000;
const DELAYS = [5_000, 30_000, 300_000] as const;
const TOO_LARGE = "This project is too large for the server. It stays on this device.";
const TOO_LONG = "More than 60 pages. This project stays on this device.";

/** Sends marked projects in the background: one at a time, always the newest local version. */
export function createUploader(send: typeof fetch, store: SyncStore, newId: () => string) {
  const waiting = new Set<string>();
  const failed = new Set<string>();
  const listeners = new Set<(id: string, state: string) => void>();
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  const emit = (id: string, state: string) => listeners.forEach((listener) => listener(id, state));

  async function post(book: Book) {
    const stop = new AbortController();
    const limit = setTimeout(() => stop.abort(), TIMEOUT_MS);
    try {
      return await send(REMOTE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(book),
        signal: stop.signal,
      });
    } finally {
      clearTimeout(limit);
    }
  }

  async function keepLocal(id: string, why: string) {
    await store.keepLocal(id);
    emit(id, why);
  }

  // A 403 means that the owner cookie is new. Then the project becomes a new one on the server.
  async function postAsOwner(id: string, { book, remoteId }: Waiting) {
    const res = await post({ ...book, id: remoteId ?? id });
    if (res.status !== 403) return res;
    const copy = newId();
    await store.rename(id, copy);
    return post({ ...book, id: copy });
  }

  async function upload(id: string) {
    const item = await store.read(id);
    if (!item) return;
    if (item.book.pages.length > 60) return keepLocal(id, TOO_LONG);
    const res = await postAsOwner(id, item);
    if (res.ok) {
      failures = 0;
      if (await store.sent(id, item.time)) emit(id, "Saved on this device and server");
      return;
    }
    if (res.status === 413 || res.status === 422) return keepLocal(id, TOO_LARGE);
    // No database on the server. The mark stays, so the next save or visit tries again.
    if (res.status === 503) return;
    if (res.status === 409) {
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      if (error) emit(id, `Saved on this device · ${error}`);
    }
    throw new Error("The server did not save the project.");
  }

  function retryLater() {
    if (timer || !failed.size) return;
    timer = setTimeout(() => {
      timer = undefined;
      void add(...failed);
    }, DELAYS[Math.min(failures++, DELAYS.length - 1)]);
  }

  async function drain() {
    for (let [id] = waiting; id !== undefined; [id] = waiting) {
      waiting.delete(id);
      failed.delete(id);
      await upload(id).catch(() => failed.add(id!));
    }
    running = undefined;
    retryLater();
  }

  function add(...ids: string[]) {
    for (const id of ids) waiting.add(id);
    if (waiting.size) running ??= drain();
    return running;
  }

  return {
    add,
    subscribe(listener: (id: string, state: string) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
