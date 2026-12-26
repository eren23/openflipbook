import {
  Aperture,
  ArrowUpRight,
  Box,
  BookOpen,
  Camera,
  ChevronRight,
  CircleEllipsis,
  Compass,
  Crop,
  DoorOpen,
  Expand,
  FilePenLine,
  Focus,
  HelpCircle,
  Layers,
  Lightbulb,
  Pencil,
  ScanEye,
  Shapes,
  Sparkles,
} from "lucide-react";
import { labels, type Leaf } from "./book";
import { hasModel, lesson } from "./examples";
import type { Action } from "./workflow";

export type Controls = {
  page: Leaf;
  run: (action: Action) => void;
  online: boolean;
  room?: string | undefined;
};
function DefaultAction({ page, run, online }: Controls) {
  if (page.tracks?.layout)
    return (
      <button className="fb-main" onClick={() => run("layout")}>
        <Layers />
        Edit 3D layout
        <ChevronRight />
      </button>
    );
  if (hasModel(page))
    return (
      <>
        <button
          className="fb-main"
          title="Sample 3D room (built-in demo scene, not read from your painting)"
          onClick={() => run("enter")}
        >
          <DoorOpen />
          {page.example === "harbor" ? "Enter glasshouse" : "Open 3D model"}
          <ChevronRight />
        </button>
        <small>Sample 3D room (built-in demo)</small>
      </>
    );
  if (lesson(page))
    return (
      <button className="fb-main" onClick={() => run("learn")}>
        <Lightbulb />
        {page.example === "gears" ? "Find a related idea" : "Explain how it works"}
        <ChevronRight />
      </button>
    );
  if (page.rect)
    return (
      <button className={online ? "" : "fb-main"} onClick={() => run("crop")}>
        <Crop />
        Look closer
        <ChevronRight />
      </button>
    );
  return (
    <button className={online ? "" : "fb-main"} onClick={() => run("depth")}>
      <Box />
      Try in 3D
      <ChevronRight />
    </button>
  );
}
function Second({ page, run, online }: Controls) {
  const next = lesson(page);
  if (next && hasModel(page))
    return (
      <button onClick={() => run("learn")}>
        <Pencil />
        {next === "sketch" ? "See the sketch" : "See the design"}
      </button>
    );
  if (next || hasModel(page))
    return (
      <button onClick={() => run("crop")}>
        <Crop />
        Look closer
      </button>
    );
  if (online)
    return (
      <button onClick={() => run("explain")}>
        <Lightbulb />
        Explain
      </button>
    );
  return (
    <button onClick={() => run("mark")}>
      <Pencil />
      Draw on picture
    </button>
  );
}
function Primary(props: Controls) {
  const { room, page, run } = props;
  if (room)
    return (
      <button className="fb-main" onClick={() => run("visit")}>
        <DoorOpen />
        Enter {room.toLowerCase()}
        <ChevronRight />
      </button>
    );
  if (page.tracks?.panorama)
    return (
      <button className="fb-main" onClick={() => run("panorama")}>
        <Compass />
        Look around in 360°
        <ChevronRight />
      </button>
    );
  return <DefaultAction {...props} />;
}

function StartActions(props: Controls) {
  const { page, run, online, room } = props;
  if (!online) return <Primary {...props} />;
  const { panorama, layout } = page.tracks ?? {};
  const ready = room || panorama || layout || hasModel(page) || lesson(page);
  const generate = (
    <button className={ready ? "fb-imagine" : "fb-main"} onClick={() => run("director")}>
      <Sparkles />
      Generate a view
      <ChevronRight />
    </button>
  );
  return (
    <>
      {!ready && generate}
      <Primary {...props} />
      {ready && generate}
    </>
  );
}

export function Actions(props: Controls) {
  const { page, run } = props;
  const relief = page.rect || page.tracks?.layout;
  return (
    <div className="fb-actions">
      <StartActions {...props} />
      <Second {...props} />
      {relief ? (
        <button onClick={() => run("depth")}>
          <Camera />
          Place a camera
        </button>
      ) : (
        <button onClick={() => run("layout")}>
          <Layers />
          Build from map
        </button>
      )}
      <button className="fb-link" onClick={() => run("more")}>
        <CircleEllipsis />
        More ways to explore
      </button>
    </div>
  );
}
const choices = [
  ["explore", Compass, "Follow a question"],
  ["explain", Lightbulb, "Make a diagram"],
  ["closer", Focus, "Imagine finer detail"],
  ["inside", DoorOpen, "Imagine an interior"],
  ["wider", Expand, "Extend the scene"],
  ["related", Shapes, "Try a different idea"],
  ["edit", Sparkles, "Describe a change"],
] as const;
export function More({ page, run, online }: Controls) {
  return (
    <>
      <p className="fb-kicker">On this device · Free</p>
      <div className="fb-grid">
        {page.rect && (
          <button onClick={() => run("crop")}>
            <Crop />
            Crop selection
          </button>
        )}
        {lesson(page) && (
          <button onClick={() => run("learn")}>
            <BookOpen />
            Next illustration
          </button>
        )}
        <button onClick={() => run("panorama")}>
          <Compass />
          Open as 360°
        </button>
        {hasModel(page) && (
          <button onClick={() => run("enter")}>
            <Box />
            Walk in 3D
          </button>
        )}
        <button onClick={() => run("depth")}>
          <Aperture />
          Depth &amp; film
        </button>
        <button onClick={() => run("layout")}>
          <Layers />
          Build from map
        </button>
        <button onClick={() => run("mark")}>
          <Pencil />
          Draw on picture
        </button>
        <button onClick={() => run("notes")}>
          <FilePenLine />
          Write a note
        </button>
        <button onClick={() => run("study")}>
          <ScanEye />
          Plan a model test
        </button>
        <button onClick={() => run("guide")}>
          <HelpCircle />
          Camera guide
        </button>
      </div>
      {online ? (
        <>
          <p className="fb-kicker">Generate a page · Review price first</p>
          <div className="fb-grid">
            {choices.map(([key, Icon, detail]) => (
              <button key={key} onClick={() => run(key)}>
                <Icon />
                <span>
                  {labels[key]}
                  <small>{detail}</small>
                </span>
              </button>
            ))}
          </div>
          <button onClick={() => run("tools")}>
            <Layers />
            My Worlds, Sketch &amp; 3D editor
            <ArrowUpRight />
          </button>
        </>
      ) : (
        <p>
          Open Create in the web app to generate new illustrations, explore a larger world or edit a scene in
          Sketch.
        </p>
      )}
    </>
  );
}
export function Guide({ online }: { online: boolean }) {
  return (
    <>
      <h3>Explore Bellwater</h3>
      <p>
        Select New and choose Bellwater. Enter the spice market. Drag to turn, then use Change location to
        visit the bell tower. Select Canal street or Boat workshop for a full view in one direction.
      </p>
      {online && (
        <>
          <h3>Generate a view</h3>
          <p>
            Choose Generate a view. Drag from the camera toward the subject. Choose a view type and describe
            the scene. Check the estimate before you select Generate this view. To use a shot from the camera
            editor, select Generate from this camera.
          </p>
        </>
      )}
      <h3>Move inside a place</h3>
      <p>
        In Port of Tides, select pin 1 and choose Enter glasshouse. Move the camera on the floor plan. Drag
        the view to aim it. The scene uses an artist’s interpretation of the picture.
      </p>
      <h3>Build from a map</h3>
      <p>
        Upload an overhead map and choose Build from map. Check the preview. Tap any incorrect roofs to skip
        them. Select Add buildings or draw by hand. Use Find roofs to look again. Choose Place camera, drag
        along a street and select Eye level.
      </p>
      <h3>Give a picture depth</h3>
      <p>
        Upload an image. Tap a detail and choose Place a camera. Depth Anything V2 Small estimates which
        pixels sit closer to you. Try a small sideways move. A single picture cannot reveal hidden walls or
        measure a street.
      </p>
      <h3>Film a move</h3>
      <p>
        Adjust a camera and save its view. Add another camera, move it and save again. Play the path to travel
        between them. Record the viewport to download a movie. A snapshot creates a page you can explore.
      </p>
    </>
  );
}
