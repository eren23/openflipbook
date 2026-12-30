"use client";
import { ArrowRight, Aperture, FolderOpen, ImagePlus, PenLine } from "lucide-react";
import styles from "./Launch.module.css";

export default function Launch() {
  return (
    <section className={styles.launch} aria-label="Create">
      <div>
        <h2>Make your own picture in the studio</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const idea = String(new FormData(e.currentTarget).get("idea") || "").trim();
            if (!idea) return;
            try {
              sessionStorage.setItem("ofb-idea", idea);
            } catch {
              location.assign("/create?open=start");
              return;
            }
            location.assign("/create?open=prompt");
          }}
        >
          <input
            aria-label="Describe an idea"
            name="idea"
            required
            maxLength={160}
            placeholder="A city built inside a seashell…"
          />
          <button>
            Review idea <ArrowRight size={17} />
          </button>
        </form>
        <nav>
          <a href="/create?open=upload">
            <ImagePlus size={17} />
            Upload a picture
          </a>
          <a href="/create?open=draw">
            <PenLine size={17} />
            Draw
          </a>
          <a href="/create?open=library">
            <FolderOpen size={17} />
            Local projects
          </a>
        </nav>
      </div>
      <a className={styles.preview} href="/create">
        <span>
          <Aperture size={18} />
          Visit Port of Tides in 3D <ArrowRight size={16} />
        </span>
      </a>
    </section>
  );
}
