import { useState, useRef, useEffect, useCallback } from "react";
import {
  branch,
  current,
  makeBook,
  uid,
  readBook,
  update,
  type Book,
  type Addition,
  type Marker,
  type Leaf,
  MAX_PAGES,
  BOOK_LIMIT,
  bookFull,
  projectBytes,
} from "./book";
import { parseCameraTrack } from "./camera/track";
import { bellwaterBook, destination } from "./bellwater";
import { aimAt, viewRequest } from "./view-request";
import { quayBook } from "./quay";
import { districtBook } from "./district";
import { estimateDepth } from "./depth";
import { examplePage, lesson, subjects } from "./examples";
import { cropImage, importArt } from "./images";
import { onSync, restore, resumeSync, saveBook } from "./library";
import {
  localPage,
  message,
  suggested,
  type Client,
  type Draft,
  type Panel,
  type Request,
  type PageIntent,
  type Camera,
  type Action,
} from "./workflow";

const MAX_RESULT = 16 * 1024 * 1024;
function isPanel(action: Action): action is Extract<Action, Panel> {
  return ["mark", "more", "tools", "study", "guide", "notes"].includes(action);
}
const unavailable = "Storage unavailable · Download a copy";
function useStorage(book: Book, initial: Book) {
  const checkpoint = useRef(Promise.resolve(true));
  const [last, set] = useState<{ book: Book; status: string }>({ book: initial, status: "Local project" });
  // The server copy follows in the background. It tells its state for one project.
  useEffect(() => {
    const stop = onSync((id, status) =>
      set((now) => (now.book.id === id && now.status !== unavailable ? { ...now, status } : now)),
    );
    void resumeSync().catch(() => undefined);
    return stop;
  }, []);
  useEffect(() => {
    if (book === initial) return;
    let live = true;
    const mark = (status: string) => {
      if (live) set({ book, status });
    };
    checkpoint.current = saveBook(book)
      .then(() => {
        mark("Saved on this device");
        return true;
      })
      .catch(() => {
        mark(unavailable);
        return false;
      });
    return () => {
      live = false;
    };
  }, [book, initial]);
  const status = last.book === book ? last.status : "Saving locally…";
  return { status, unsaved: status === "Saving locally…" || status === unavailable, checkpoint };
}
function useJob() {
  const [error, warn] = useState("");
  const [busy, note] = useState<{ name: string; paid: boolean }>();
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const work = useCallback(async (name: string, task: (signal: AbortSignal) => Promise<void>, paid = false) => {
    if (job.current) return;
    warn("");
    note({ name, paid });
    const controller = new AbortController();
    job.current = controller;
    try {
      await task(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) warn(message(e));
    } finally {
      job.current = null;
      note(undefined);
    }
  }, []);
  return { error, warn, busy, cancel: () => job.current?.abort(), work };
}
/** A paid result and an unsaved change exist only in this tab. Ask before the tab closes. */
function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}
function useCamera(
  page: Leaf,
  set: (patch: Partial<Leaf>) => void,
  add: (p: Addition) => boolean,
  work: ReturnType<typeof useJob>["work"],
  start?: Camera,
) {
  const [camera, view] = useState<Camera | undefined>(start);
  const [snapshot, retain] = useState<string>();
  const cache = useRef<{ src: string; depth: string } | null>(null);
  function open(scene: Camera["scene"]) {
    if (scene !== "depth") {
      view({ scene });
      return;
    }
    void work("Estimating depth on this device…", async (signal) => {
      const depth =
        cache.current?.src === page.image ? cache.current.depth : await estimateDepth(page.image, signal);
      signal.throwIfAborted();
      cache.current = { src: page.image, depth };
      view({ scene: "depth", depth });
    });
  }
  function change(data: unknown) {
    if (!camera) return;
    const track = parseCameraTrack(data, camera.scene);
    if (track) set({ tracks: { ...page.tracks, [camera.scene]: track } });
  }
  function capture(image: string, title: string) {
    const space = camera?.scene === "depth" ? "estimated" : "authored";
    const kept = add({
      image,
      title,
      intent: "camera",
      space,
      note:
        space === "authored"
          ? "A snapshot of your camera. Return to the previous page to change the view."
          : "A snapshot of the estimated depth mesh. Some edges may stretch or show gaps.",
    });
    if (kept) view(undefined);
    else retain(image);
  }
  return {
    camera,
    open,
    change,
    capture,
    snapshot,
    close: () => {
      retain(undefined);
      view(undefined);
    },
  };
}

function useProjects(
  save: (book: Book) => void,
  close: () => void,
  checkpoint: ReturnType<typeof useStorage>["checkpoint"],
  work: ReturnType<typeof useJob>["work"],
) {
  const art = useRef<HTMLInputElement>(null),
    file = useRef<HTMLInputElement>(null);
  const [pending, hold] = useState<Book>();
  const stay = () => hold(undefined);
  const open = (next: Book) => {
    close();
    save(next);
  };
  const discard = () => {
    if (pending) open(pending);
    stay();
  };
  const replace = async (next: Book) => {
    if (await checkpoint.current) open(next);
    else hold(next);
  };
  function upload(input: HTMLInputElement, project: boolean) {
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    void work("Opening file…", async (signal) => {
      if (f.size > BOOK_LIMIT) throw new Error(bookFull);
      const next = project
        ? readBook(JSON.parse(await f.text()))
        : makeBook(localPage(await importArt(f), f.name.replace(/\.[^.]+$/, "")));
      signal.throwIfAborted();
      await replace(next);
    });
  }
  function resume(id: string) {
    void work("Opening project…", async (signal) => {
      const next = await restore(id);
      signal.throwIfAborted();
      await replace(next);
    });
  }
  return { art, file, upload, resume, replace, pending, stay, discard };
}

export function useStudio(
  initial: Book,
  city: string,
  client?: Client,
  initialPanel?: Panel,
  initialIdea = "",
  start?: Camera,
) {
  const [book, store] = useState(initial);
  const [newProject, setNewProject] = useState(uid);
  const [panel, show] = useState<Panel | undefined>(initialPanel);
  const [idea, setIdea] = useState(initialIdea);
  const [request, ask] = useState<Request>({ intent: "start", prompt: initialIdea });
  const [draft, review] = useState<Draft>();
  const { status, unsaved, checkpoint } = useStorage(book, initial);
  const job = useJob();
  const close = () => {
    show(undefined);
    job.warn("");
  };
  const page = current(book);
  const room = destination(book, page);
  const undecided = !!draft && (panel === "review" || panel === "director");
  useLeaveWarning(undecided || unsaved || !!job.busy?.paid);
  function save(next: Book) {
    if (projectBytes(next) > BOOK_LIMIT) {
      job.warn(bookFull);
      return false;
    }
    store(next);
    return true;
  }
  const set = (patch: Partial<Leaf>) => save(update(book, patch));
  function add(p: Addition) {
    if (book.pages.length >= MAX_PAGES) {
      job.warn("This project has 60 pages. Start a new project.");
      return false;
    }
    const kept = save(branch(book, p));
    if (kept) close();
    return kept;
  }
  const projects = useProjects(save, close, checkpoint, job.work);
  const studio = useCamera(page, set, add, job.work, start);
  const select = (m: Marker) =>
    set({
      subject: m.name,
      rect: m.rect,
      note: m.note,
      marker: page.example && subjects[page.example].includes(m) ? m.name : null,
    });
  const go = (active: string) => {
    close();
    store({ ...book, active });
  };
  function example(kind: NonNullable<Leaf["example"]>) {
    if (kind !== "bellwater") return projects.replace(makeBook(examplePage(kind, city)));
    void job.work("Opening Bellwater…", async (signal) => {
      const next = await bellwaterBook();
      signal.throwIfAborted();
      await projects.replace(next);
    });
  }
  function direct(png?: string) {
    studio.close();
    review(undefined);
    ask(viewRequest(page, png ? "frame" : "street", "", undefined, png));
    show("director");
  }
  function visit(target = room) {
    if (!target) return;
    studio.close();
    go(target.id);
    if (target.tracks?.panorama) studio.open("panorama");
    else show("photo");
  }
  function redirect(parent: Leaf) {
    go(parent.id);
    review(undefined);
    const origin = page.cameraPin;
    const source = page.cameraAim ? aimAt(parent, page.cameraAim) : parent;
    ask(viewRequest(source, "street", "", origin));
    show("director");
  }
  function map() {
    void job.work("Opening the Guild Quarter…", async (signal) => {
      const next = await districtBook();
      signal.throwIfAborted();
      await projects.replace(next);
    });
  }
  function draw(image: string, title: string) {
    const p = localPage(image, title);
    if (panel === "mark") add({ ...p, intent: "edit" });
    else projects.replace(makeBook(p));
  }
  function learn() {
    const next = lesson(page);
    if (next) add({ ...examplePage(next, city), intent: next === "orrery" ? "related" : "explain" });
  }
  function crop() {
    if (!page.rect) return;
    const rect = page.rect;
    void job.work("Preparing close-up…", async (signal) => {
      const image = await cropImage(page.image, rect);
      signal.throwIfAborted();
      add({
        image,
        title: page.subject || "Close-up",
        intent: "closer",
        space: "reference",
        note: "A crop from the previous page. Choose another detail to continue.",
      });
    });
  }
  function prompt(action: PageIntent) {
    ask(
      action === "start"
        ? { intent: action, prompt: idea }
        : { intent: action, prompt: suggested(action, page), source: page },
    );
    show("prompt");
  }
  function run(action: Action) {
    close();
    if (action === "director") return direct();
    if (isPanel(action)) return show(action);
    if (action === "panorama") return studio.open(action);
    if (action === "visit") return visit();
    switch (action) {
      case "enter":
        return studio.open("garden");
      case "layout":
      case "depth":
        return studio.open(action);
      case "learn":
        return learn();
      case "crop":
        return crop();

      default:
        return prompt(action);
    }
  }
  function attach(f: File) {
    void job.work("Adding a comparison…", async (signal) => {
      const image = await importArt(f);
      signal.throwIfAborted();
      if (book.pages.length >= MAX_PAGES) throw new Error("Save this book and start a new one.");
      const kept = add({
        ...localPage(image, f.name.replace(/\.[^.]+$/, "")),
        intent: "related",
        note: "Your imported comparison. Choose a detail to keep exploring.",
      });
      if (kept) show("compare");
    });
  }
  function generate(input: Request) {
    if (!client) return;
    void job.work("Generating one page…", async (signal) => {
      if (input.source && book.pages.length >= MAX_PAGES)
        throw new Error("Start a new project before you generate another page.");
      ask(input);
      if (input.source && projectBytes(book) + MAX_RESULT > BOOK_LIMIT) throw new Error(bookFull);
      const result = await client.generate(input, signal, input.source ? book.id : newProject);
      signal.throwIfAborted();
      review(result);
      show("review");
    }, true);
  }
  async function keep(p: Addition) {
    if (request.source) {
      add(p);
      return;
    }
    await projects.replace(makeBook(p, newProject));
    setNewProject(uid());
    setIdea("");
  }
  function keepLocal() {
    if (draft) void keep(draft.page);
  }
  function accept() {
    if (!draft) return;
    void job.work("Saving this page…", async (signal) => {
      const origin = await draft.save(signal);
      signal.throwIfAborted();
      await keep({ ...draft.page, origin });
    });
  }
  function publish() {
    if (client)
      void job.work("Saving picture to My Worlds…", async (signal) => {
        const origin = await client.save(page, signal);
        signal.throwIfAborted();
        set({ origin });
      });
  }
  return {
    book,
    page,
    client,
    room,
    undecided,
    direct,
    visit,
    redirect,
    panel,
    show,
    close,
    status,
    job,
    projects,
    studio,
    idea,
    setIdea,
    select,
    go,
    set,
    draw,
    example,
    map,
    quay: () => projects.replace(quayBook()),
    attach,
    run,
    request,
    generate,
    draft,
    accept,
    keepLocal,
    publish,
  };
}
export type Workspace = ReturnType<typeof useStudio>;
