import { EXAMPLES, exampleTile } from "@/lib/examples";

/** Finished pages. Each one opens at once, and the reader goes on from there. On a phone they scroll sideways. */
export function ExamplePages() {
  return (
    <ul
      aria-label="Finished pages"
      className="grid snap-x auto-cols-[minmax(10rem,1fr)] grid-flow-col gap-4 overflow-x-auto px-1 pb-3 pt-1"
    >
      {EXAMPLES.map((page) => (
        <li key={page.id} className="snap-start">
          <a
            href={`/play?example=${page.id}`}
            className="paper block h-full p-2 pb-3 transition-transform hover:-translate-y-1 motion-reduce:transition-none"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a small file of the app itself */}
            <img src={exampleTile(page)} alt="" width={480} height={270} className="aspect-[16/9] w-full rounded-[2px] object-cover" />
            <span className="mt-2 block text-pretty px-1 text-sm leading-snug">{page.question}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
