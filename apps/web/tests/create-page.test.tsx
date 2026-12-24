import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Page from "@/app/create/page";
import { button, pictureFile, studioBrowser, title } from "./fixtures/studio";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

const missing: string[] = [];
beforeEach(() => {
  studioBrowser();
  missing.length = 0;
  vi.stubEnv("NEXT_PUBLIC_CREATE_STUDIO", "1");
  vi.stubGlobal("fetch", async (url: string) => {
    if (missing.includes(url)) return new Response(null, { status: 404 });
    if (url === "/api/nodes/n1") return Response.json({ id: "n1", session_id: "s1", page_title: "Saved scene" });
    return new Response(pictureFile(url.split("/").at(-1)!));
  });
});
afterEach(() => {
  sessionStorage.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function open(address: string) {
  history.replaceState(null, "", address);
  await act(async () => {
    render(<Page />);
  });
}

it("does not exist while the studio is off", () => {
  vi.stubEnv("NEXT_PUBLIC_CREATE_STUDIO", "");
  expect(() => render(<Page />)).toThrow("not found");
});

it("opens the harbor example", async () => {
  await open("/create");
  await title("Port of Tides");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("opens the city example with its four views", async () => {
  await open("/create?open=bellwater");
  await title("Bellwater");
  expect(screen.getAllByRole("button", { name: /Generated view from 1/ })).toHaveLength(4);
});

it("opens a saved picture and keeps its place in My Worlds", async () => {
  await open("/create?node=n1");
  await title("Saved scene");
  expect(button("Generate a view")).toBeTruthy();
});

it("takes the idea from the home page once and shows the price before it generates", async () => {
  sessionStorage.setItem("ofb-idea", "How do tides work?");
  await open("/create?open=prompt");
  const prompt = await screen.findByLabelText<HTMLTextAreaElement>("Generation instructions");
  expect(prompt.value).toBe("How do tides work?");
  expect(screen.getByText(/Estimated \$0\.\d\d/)).toBeTruthy();
  expect(sessionStorage.getItem("ofb-idea")).toBeNull();
});

it.each([
  ["upload", "Upload a picture"],
  ["draw", "Start with a sketch"],
  ["library", "Your projects"],
  ["start", "What would you like to explore?"],
])("opens the %s window from a home page link", async (action, name) => {
  await open("/create?open=" + action);
  expect(await screen.findByRole("dialog", { name })).toBeTruthy();
});

it("explains a picture that does not open and links back", async () => {
  missing.push("/api/nodes/n1");
  await open("/create?node=n1");
  await title("Cannot open this picture. Check your access in My Worlds.");
  expect(screen.getByRole("link", { name: "My Worlds" }).getAttribute("href")).toBe("/");
});
