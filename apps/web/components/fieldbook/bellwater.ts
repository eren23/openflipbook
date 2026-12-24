import { branch, makeBook, type Book, type Leaf } from "./book";
import { panoramaTrack } from "./camera/track";
import { examplePage } from "./examples";
import { importArt } from "./images";

async function art(name: string) {
  const data = document.getElementById("fb-" + name)?.textContent;
  if (data) return "data:image/webp;base64," + data;
  return importArt(await (await fetch("/fieldbook/" + name + ".webp")).blob());
}

export async function bellwaterBook() {
  const [city, market, tower, quay, shop] = await Promise.all([
    art("bellwater"),
    art("market"),
    art("tower"),
    art("quayside"),
    art("workshop"),
  ]);
  const start = makeBook(examplePage("bellwater", city));
  const next = branch(start, {
    intent: "view",
    image: market,
    title: "Spice market",
    space: "generated",
    note: "This AI panorama imagines the market in Bellwater. Open it to look around, frame a shot or record a pan.",
    tracks: { panorama: panoramaTrack(["Canal", "Lanterns", "Market stalls", "Arcade"]) },
  });
  const book = branch(
    next,
    {
      intent: "view",
      image: tower,
      title: "Bell tower",
      space: "generated",
      note: "Look from the belfry toward the market. The original city picture inspired this second panorama.",
      tracks: { panorama: panoramaTrack(["Market island", "East bell", "Brickwork", "West bell"]) },
    },
    start.active,
  );
  const street = branch(
    book,
    {
      intent: "view",
      image: quay,
      title: "Canal street",
      space: "generated",
      note: "A full view along the left bank. Open the picture to see the ceramics shop and the steps in the side street.",
      cameraPin: { x: 0.105, y: 0.62 },
      cameraAim: { x: 0.298, y: 0.315 },
    },
    start.active,
  );
  const cityBook = branch(
    street,
    {
      intent: "view",
      image: shop,
      title: "Boat workshop",
      space: "generated",
      note: "An imagined interior in a waterfront building. Look along the length of the hull toward the canal.",
      cameraPin: { x: 0.914, y: 0.91 },
      cameraAim: { x: 0.798, y: 0.759 },
    },
    start.active,
  );
  return { ...cityBook, active: start.active };
}

export function destination(book: Book, page: Leaf) {
  if (page.example !== "bellwater") return;
  return book.pages.find((p) => p.parent === page.id && p.title === page.marker && p.tracks?.panorama);
}
