"use client";
import { useEffect, useState } from "react";
import Studio from "@/components/fieldbook/Studio";
import { makeBook, type Book } from "@/components/fieldbook/book";
import { examplePage } from "@/components/fieldbook/examples";
import { importArt } from "@/components/fieldbook/images";
import { message, type Panel } from "@/components/fieldbook/workflow";
import { bellwaterBook } from "@/components/fieldbook/bellwater";
import { client } from "./client";

type Loaded = { initial: Book; city: string; initialPanel?: Panel; idea: string };
async function initialBook(node: string | null, action: string | null, city: string) {
  if (node) return makeBook(await client.source(node));
  if (action === "bellwater") return bellwaterBook();
  return makeBook(examplePage("harbor", city));
}
async function load(): Promise<Loaded> {
  const search = new URLSearchParams(location.search);
  const node = search.get("node");
  const city = await importArt(await (await fetch("/fieldbook/tidal-city.webp")).blob());
  const action = search.get("open");
  const initial = await initialBook(node, action, city);
  const state = { initial, city, idea: action === "prompt" ? sessionStorage.getItem("ofb-idea") || "" : "" };
  if (action === "prompt") return { ...state, initialPanel: "prompt" };
  if (action === "upload") return { ...state, initialPanel: "upload" };
  if (action === "draw" || action === "library" || action === "start")
    return { ...state, initialPanel: action };
  return state;
}
export default function CreatePage() {
  const [data, set] = useState<Loaded>();
  const [error, warn] = useState("");
  useEffect(() => {
    let live = true;
    void load()
      .then((result) => {
        if (!live) return;
        if (result.idea) sessionStorage.removeItem("ofb-idea");
        set(result);
      })
      .catch((e) => {
        if (live) warn(message(e));
      });
    return () => {
      live = false;
    };
  }, []);
  if (data) return <Studio {...data} client={client} />;
  return (
    <main className="fb" style={{ padding: "12vw" }}>
      <h1>{error || "Opening your workspace…"}</h1>
      {error && <a href="/">My Worlds</a>}
    </main>
  );
}
