import { createRoot } from "react-dom/client";
import Studio from "../components/fieldbook/Studio";
import { makeBook } from "../components/fieldbook/book";
import { quayBook } from "../components/fieldbook/quay";
import { bellwaterBook } from "../components/fieldbook/bellwater";
import { districtBook } from "../components/fieldbook/district";
import { examplePage } from "../components/fieldbook/examples";

const city = "data:image/webp;base64," + document.getElementById("fb-city")!.textContent;
const root = createRoot(document.getElementById("root")!);
async function openStudio() {
  const view = location.hash.slice(1);
  const harbor = makeBook(examplePage("harbor", city));
  const locations = ["bellwater", "market", "tower", "street", "workshop"];
  const stop = locations.indexOf(view);
  if (stop >= 0) {
    const book = await bellwaterBook();
    if (stop)
      root.render(
        <Studio
          city={city}
          initial={{ ...book, active: book.pages[stop]!.id }}
          {...(stop <= 2 ? { start: { scene: "panorama" as const } } : { initialPanel: "photo" as const })}
        />,
      );
    else root.render(<Studio city={city} initial={book} />);
  } else if (view === "auto-map") {
    root.render(<Studio city={city} initial={quayBook()} start={{ scene: "layout" }} />);
  } else if (view === "map") {
    root.render(<Studio city={city} initial={await districtBook()} start={{ scene: "layout" }} />);
  } else if (view === "camera") {
    root.render(<Studio city={city} initial={harbor} start={{ scene: "garden" }} />);
  } else if (view === "lesson" || view === "sketch") {
    const page = examplePage(view === "lesson" ? "wheel" : "sketch", city);
    root.render(<Studio city={city} initial={makeBook(page)} />);
  } else {
    root.render(<Studio city={city} initial={harbor} />);
  }
}
void openStudio().catch(() =>
  root.render(
    <p>
      Cannot open this example. <a href="./index.html">Open the main workspace</a>
    </p>,
  ),
);
