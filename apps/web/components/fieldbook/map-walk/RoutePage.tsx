import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { Leaf } from "../book";
import Planner, { inspectMap, type PlannerProps } from "./Planner";
import type { Source } from "./route";
import "./walk.css";

type Props = { page: Leaf; close: () => void; drafts: PlannerProps["drafts"] };
export default function RoutePage({ page, close, drafts }: Props) {
  const [source, set] = useState<Source>();
  const [error, warn] = useState("");
  useEffect(() => {
    let live = true;
    inspectMap(page.title, page.image)
      .then((map) => {
        if (live) set(map);
      })
      .catch((e) => {
        if (live) warn(e instanceof Error ? e.message : "Choose another map.");
      });
    return () => {
      live = false;
    };
  }, [page.title, page.image]);
  return (
    <section className="mw-root">
      <div className="mw">
        <header>
          <h1>Plan a route</h1>
          <button onClick={close}>
            <ArrowLeft />
            Back to project
          </button>
        </header>
        {error && <p role="alert">{error}</p>}
        {source && <p>Save the camera plan to keep your cameras. A project does not contain them.</p>}
        {source && (
          <Planner
            drafts={drafts}
            book={{ source, title: page.title, points: [], frames: [], landmarks: [] }}
          />
        )}
      </div>
    </section>
  );
}
