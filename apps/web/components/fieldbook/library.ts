import { uid, type Book } from "./book";
import { createUploader, REMOTE_URL, TIMEOUT_MS, type SyncStore } from "./sync";

type Entry = {
  id: string;
  name: string;
  count: number;
  time: number;
  /** False after the server has this version. Old entries have no mark and are sent once. */
  pending?: boolean;
  localOnly?: boolean | undefined;
  remoteId?: string | undefined;
};
const unsent = (entry: Entry) => !entry.localOnly && entry.pending !== false;
let database: Promise<IDBDatabase> | undefined;
function open() {
  const opening = (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("openflipbook-creator", 2);
    req.onupgradeneeded = () => {
      for (const name of ["books", "titles", "images"]) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close();
        database = undefined;
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Close other copies of OpenFlipbook and reload this page."));
  }));
  // Do not remember a failure. The next change tries again.
  opening.catch(() => {
    if (database === opening) database = undefined;
  });
  return opening;
}

// A page image is immutable. New branches get their own ID.
const written = new Set<string>();
const key = (bookId: string, pageId: string) => bookId + "/" + pageId;
async function fetchRemoteTitles(): Promise<Entry[]> {
  try {
    const res = await fetch(REMOTE_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return [];
    const data = (await res.json()) as { projects?: Entry[] };
    return Array.isArray(data.projects) ? data.projects : [];
  } catch {
    return [];
  }
}

async function fetchRemoteBook(id: string): Promise<Book | null> {
  try {
    const res = await fetch(`${REMOTE_URL}/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const data = (await res.json()) as { project?: Book };
    return data.project ?? null;
  } catch {
    return null;
  }
}

export async function saveBook(book: Book) {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["books", "titles", "images"], "readwrite");
    const keys: string[] = [];
    tx.oncomplete = () => {
      for (const id of keys) written.add(id);
      resolve();
    };
    tx.onabort = () => reject(tx.error);
    const pages = book.pages.map((p) => {
      const id = key(book.id, p.id);
      if (!written.has(id)) {
        tx.objectStore("images").put(p.image, id);
        keys.push(id);
      }
      return { ...p, image: "" };
    });
    const books = tx.objectStore("books");
    const titles = tx.objectStore("titles");
    const saved: IDBRequest<Book | undefined> = books.get(book.id);
    saved.onsuccess = () => {
      // Another tab can add pages to this project. No action deletes a page, so keep them.
      const others = (saved.result?.pages ?? []).filter((p) => !book.pages.some(({ id }) => id === p.id));
      const all = [...pages, ...others];
      books.put({ ...book, pages: all }, book.id);
      const known: IDBRequest<Entry | undefined> = titles.get(book.id);
      known.onsuccess = () => {
        const old = known.result;
        titles.put(
          {
            id: book.id,
            name: all[0]!.title,
            count: all.length,
            // The time also names the version, so it always goes up.
            time: Math.max(Date.now(), (old?.time ?? 0) + 1),
            pending: !old?.localOnly,
            localOnly: old?.localOnly,
            remoteId: old?.remoteId,
          } satisfies Entry,
          book.id,
        );
      };
    };
  });
  void uploader.add(book.id);
}
function read<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function localTitles() {
  const db = await open();
  return read<Entry[]>(db.transaction("titles").objectStore("titles").getAll());
}
async function entryOf(id: string) {
  const db = await open();
  return read<Entry | undefined>(db.transaction("titles").objectStore("titles").get(id));
}
async function mark(id: string, change: (entry: Entry) => Partial<Entry>) {
  const db = await open();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("titles", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    const titles = tx.objectStore("titles");
    const known: IDBRequest<Entry | undefined> = titles.get(id);
    known.onsuccess = () => {
      if (known.result) titles.put({ ...known.result, ...change(known.result) }, id);
    };
  });
}

const store: SyncStore = {
  async read(id) {
    const entry = await entryOf(id);
    const book = entry && unsent(entry) ? await localBook(id) : undefined;
    return book && { book, time: entry!.time, remoteId: entry!.remoteId };
  },
  rename: (id, remoteId) => mark(id, () => ({ remoteId })),
  async sent(id, time) {
    let same = false;
    await mark(id, (entry) => {
      same = entry.time === time;
      return same ? { pending: false } : {};
    });
    return same;
  },
  keepLocal: (id) => mark(id, () => ({ pending: false, localOnly: true })),
};
const uploader = createUploader((...args) => fetch(...args), store, uid);
export const onSync = uploader.subscribe;
/** Send the projects that are not on the server yet. */
export async function resumeSync() {
  const entries = await localTitles();
  await uploader.add(...entries.filter(unsent).map((entry) => entry.id));
}

export async function titles(): Promise<Entry[]> {
  const [local, remote] = await Promise.all([localTitles(), fetchRemoteTitles()]);
  // A copy on the server under another ID is the same project.
  const copies = new Set(local.map((entry) => entry.remoteId));
  const byId = new Map<string, Entry>();
  for (const entry of [...remote.filter((e) => !copies.has(e.id)), ...local]) {
    const prev = byId.get(entry.id);
    if (!prev || entry.time >= prev.time) byId.set(entry.id, entry);
  }
  return Array.from(byId.values()).sort((a, b) => b.time - a.time);
}
async function localBook(id: string): Promise<Book | undefined> {
  const db = await open();
  const book = await read<Book | undefined>(db.transaction("books").objectStore("books").get(id));
  if (!book) return;
  const images = db.transaction("images").objectStore("images");
  const pages = await Promise.all(
    book.pages.map(async (page) => {
      if (page.image) return page;
      const image = await read<string>(images.get(key(id, page.id)));
      if (!image) throw new Error("Cannot find a picture. Open a downloaded copy of the project.");
      return { ...page, image };
    }),
  );
  return { ...book, pages };
}
export async function restore(id: string): Promise<Book> {
  const book = await localBook(id);
  if (!book) {
    const remote = await fetchRemoteBook(id);
    if (remote) return remote;
    throw new Error("Open a saved project file.");
  }
  const remote = await fetchRemoteBook((await entryOf(id))?.remoteId ?? id);
  const additions = remote?.pages.filter(p => !book.pages.some(current => current.id === p.id)) ?? [];
  return { ...book, pages: [...book.pages, ...additions] };
}
