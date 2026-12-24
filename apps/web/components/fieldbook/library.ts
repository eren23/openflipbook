import type { Book } from "./book";

type Entry = { id: string; name: string; count: number; time: number };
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
export async function saveBook(book: Book) {
  const db = await open();
  return new Promise<void>((resolve, reject) => {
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
    const saved: IDBRequest<Book | undefined> = books.get(book.id);
    saved.onsuccess = () => {
      // Another tab can add pages to this project. No action deletes a page, so keep them.
      const others = (saved.result?.pages ?? []).filter((p) => !book.pages.some(({ id }) => id === p.id));
      const all = [...pages, ...others];
      books.put({ ...book, pages: all }, book.id);
      const entry: Entry = { id: book.id, name: all[0]!.title, count: all.length, time: Date.now() };
      tx.objectStore("titles").put(entry, book.id);
    };
  });
}
function read<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function titles(): Promise<Entry[]> {
  const db = await open();
  const result = await read<Entry[]>(db.transaction("titles").objectStore("titles").getAll());
  return result.sort((a, b) => b.time - a.time);
}
export async function restore(id: string): Promise<Book> {
  const db = await open();
  const book = await read<Book>(db.transaction("books").objectStore("books").get(id));
  if (!book) throw new Error("Open a saved project file.");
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
