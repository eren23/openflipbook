// The main toolbar: submit gating, the upload proxy click, and the setter
// wiring for locale / theme / tier / world-mode cluster. Renders with the
// real English strings so labels match what users see.
import { createRef } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { getStrings } from "@/lib/i18n";

import { QueryToolbar } from "./QueryToolbar";

const t = getStrings("en");

type Props = Parameters<typeof QueryToolbar>[0];

function makeProps(over: Partial<Props> = {}): Props {
  return {
    t,
    input: "",
    onInputChange: vi.fn(),
    onSubmit: vi.fn((e) => e.preventDefault()),
    fileInputRef: createRef<HTMLInputElement | null>(),
    onFileInputChange: vi.fn(),
    busy: false,
    outputLocale: "auto",
    setOutputLocale: vi.fn(),
    theme: "light",
    setTheme: vi.fn(),
    imageTier: "balanced",
    setImageTier: vi.fn(),
    loopKnobs: { maxAttempts: 2, verify: true },
    setLoopKnobs: vi.fn(),
    next: "tap",
    settingsOpen: true,
    setSettingsOpen: vi.fn(),
    paintAhead: false,
    setPaintAhead: vi.fn(),
    planAhead: false,
    setPlanAhead: vi.fn(),
    sessionSpend: null,
    devModel: null,
    setDevModel: undefined,
    worldMode: false,
    setWorldMode: vi.fn(),
    autonomy: "auto",
    setAutonomy: vi.fn(),
    domLabels: false,
    setDomLabels: vi.fn(),
    ...over,
  };
}

describe("QueryToolbar", () => {
  it("closes the keyboard of a phone after the question, and keeps the cursor on a desktop", () => {
    const pointer = vi.spyOn(window, "matchMedia");
    render(<QueryToolbar {...makeProps({ input: "volcanoes" })} />);
    const box = screen.getByPlaceholderText(t.placeholder);
    for (const coarse of [false, true]) {
      pointer.mockImplementation((query) => ({ matches: coarse && query === "(pointer: coarse)" }) as MediaQueryList);
      box.focus();
      fireEvent.submit(box.closest("form")!);
      expect(document.activeElement).toBe(coarse ? document.body : box);
    }
    pointer.mockRestore();
  });

  it("types into the query box and submits", () => {
    const props = makeProps({ input: "volcanoes" });
    render(<QueryToolbar {...props} />);
    fireEvent.change(screen.getByPlaceholderText(t.placeholder), {
      target: { value: "volcanoes!" },
    });
    expect(props.onInputChange).toHaveBeenCalledWith("volcanoes!");
    fireEvent.click(screen.getByRole("button", { name: t.go }));
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });

  it("sends with Enter, but never an empty box or twice", () => {
    const props = makeProps({ input: "a port" });
    const { rerender } = render(<QueryToolbar {...props} />);
    const box = () => screen.getByPlaceholderText(t.placeholder);
    fireEvent.keyDown(box(), { key: "a" });
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    expect(props.onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
    for (const over of [{ input: " " }, { busy: true }]) {
      rerender(<QueryToolbar {...props} {...over} />);
      fireEvent.keyDown(box(), { key: "Enter" });
    }
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });

  it("shows all of a long description until it is sent", () => {
    const wish = "A huge old twin city, cut in two by a wide, slow, muddy river.";
    const props = makeProps();
    const { rerender } = render(<QueryToolbar {...props} />);
    const box = () => screen.getByPlaceholderText(t.placeholder);
    const tall = () => box().className.includes("basis-full");
    expect(box().tagName).toBe("TEXTAREA");
    fireEvent.change(box(), { target: { value: "a port\n  with ships" } });
    expect(props.onInputChange).toHaveBeenCalledWith("a port with ships");
    rerender(<QueryToolbar {...props} input="a port with ships" />);
    expect(tall()).toBe(false);
    rerender(<QueryToolbar {...props} input={wish} />);
    expect(tall()).toBe(true);
    // The text stays in the box, but it must not push the picture down.
    fireEvent.click(screen.getByRole("button", { name: t.go }));
    expect(tall()).toBe(false);
    rerender(<QueryToolbar {...props} input={wish + " With docks."} />);
    expect(tall()).toBe(true);
  });

  it("keeps one line when the address of the page brought the text", () => {
    render(<QueryToolbar {...makeProps({ input: "a port with ships and cranes ".repeat(5) })} />);
    expect(screen.getByPlaceholderText(t.placeholder).className).not.toContain("basis-full");
  });

  it("keeps the switches behind one button, and the price in sight", () => {
    const props = makeProps({ settingsOpen: false, next: "page", worldMode: true });
    const { rerender } = render(<QueryToolbar {...props} />);
    const settings = () => screen.getByRole("button", { name: t.settings });
    const groups = () => screen.queryAllByRole("group").map((g) => g.getAttribute("aria-label"));
    expect(groups()).toEqual([]);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByTestId("cost-chip").textContent).toContain("$0.05/tap");
    expect(settings().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(settings());
    expect(props.setSettingsOpen).toHaveBeenCalledWith(true);
    rerender(<QueryToolbar {...props} settingsOpen />);
    expect(groups()).toEqual(["Theme", "Image quality tier", "Speed / quality preset", "World Mode"]);
    expect(document.getElementById(settings().getAttribute("aria-controls")!)).toBeTruthy();
    fireEvent.click(settings());
    expect(props.setSettingsOpen).toHaveBeenLastCalledWith(false);
  });

  it("says what paint ahead costs before it is on", () => {
    const props = makeProps({ next: "page" });
    const { rerender } = render(<QueryToolbar {...props} />);
    const ahead = () => screen.getByRole("button", { name: "paint ahead" });
    expect(ahead().getAttribute("aria-pressed")).toBe("false");
    expect(ahead().title).toContain("Each of these pages costs about $0.05, also when nobody opens it.");
    fireEvent.click(ahead());
    expect(props.setPaintAhead).toHaveBeenCalledWith(true);
    rerender(<QueryToolbar {...props} next="ahead" paintAhead />);
    expect(ahead().getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("cost-chip").textContent).toContain("$0.11–0.16/tap");
  });

  it("says what plan ahead gives and costs", () => {
    const props = makeProps({ next: "page" });
    const { rerender } = render(<QueryToolbar {...props} planAhead />);
    const plan = () => screen.getByRole("button", { name: "plan ahead" });
    expect(plan().getAttribute("aria-pressed")).toBe("true");
    expect(plan().title).toContain("$0.09 and not $0.05");
    expect(screen.getByTestId("cost-chip").textContent).toContain("$0.09/tap");
    fireEvent.click(plan());
    expect(props.setPlanAhead).toHaveBeenCalledWith(false);
    rerender(<QueryToolbar {...props} next="page" planAhead={false} />);
    expect(screen.getByTestId("cost-chip").textContent).toContain("$0.05/tap");
  });

  it("is a big sheet before the first page, and names the price of a new page", () => {
    const { rerender } = render(<QueryToolbar {...makeProps({ next: "query", big: true, settingsOpen: false })} />);
    const sheet = () => screen.getByPlaceholderText(t.placeholder).closest("form")!.className;
    expect(sheet()).toContain("ask-sheet");
    expect(screen.getByRole("heading", { name: "What do you want to know?" })).toBeTruthy();
    expect(screen.getByTestId("cost-chip").textContent).toContain("$0.05–0.25 for a new page");
    rerender(<QueryToolbar {...makeProps({ next: "query", big: true, settingsOpen: false, planAhead: true })} />);
    expect(screen.getByTestId("cost-chip").textContent).toContain("$0.09–0.25 for a new page");
    rerender(<QueryToolbar {...makeProps({ next: "page", settingsOpen: false })} />);
    expect(sheet()).not.toContain("ask-sheet");
  });

  it("gates Go on non-blank input and busy", () => {
    const { rerender } = render(<QueryToolbar {...makeProps({ input: "   " })} />);
    const go = () => screen.getByRole("button", { name: t.go }) as HTMLButtonElement;
    expect(go().disabled).toBe(true); // whitespace-only doesn't count

    rerender(<QueryToolbar {...makeProps({ input: "ok" })} />);
    expect(go().disabled).toBe(false);

    rerender(<QueryToolbar {...makeProps({ input: "ok", busy: true })} />);
    // Busy: the submit shows the generating glyph and stays disabled.
    const busyBtn = screen.getByRole("button", { name: t.generating }) as HTMLButtonElement;
    expect(busyBtn.disabled).toBe(true);
  });

  it("the upload button proxies a click to the hidden file input", () => {
    const props = makeProps();
    render(<QueryToolbar {...props} />);
    const fileInput = props.fileInputRef.current!;
    const click = vi.spyOn(fileInput, "click");
    fireEvent.click(screen.getByRole("button", { name: t.upload }));
    expect(click).toHaveBeenCalledTimes(1);
    fireEvent.change(fileInput);
    expect(props.onFileInputChange).toHaveBeenCalledTimes(1);
  });

  it("changes the output locale", () => {
    const props = makeProps();
    render(<QueryToolbar {...props} />);
    fireEvent.change(screen.getByRole("combobox", { name: t.langLabel }), {
      target: { value: "fr" },
    });
    expect(props.setOutputLocale).toHaveBeenCalledWith("fr");
  });

  it("theme + tier segmented controls report presses and mark the active one", () => {
    const props = makeProps();
    render(<QueryToolbar {...props} />);
    fireEvent.click(screen.getByRole("button", { name: t.themeSepia }));
    expect(props.setTheme).toHaveBeenCalledWith("sepia");
    const light = screen.getByRole("button", { name: t.themeLight });
    expect(light.getAttribute("aria-pressed")).toBe("true");

    // Scoped: SpeedPreset renders its own tier words elsewhere in the bar.
    const tierGroup = within(screen.getByRole("group", { name: "Image quality tier" }));
    fireEvent.click(tierGroup.getByRole("button", { name: "pro" }));
    expect(props.setImageTier).toHaveBeenCalledWith("pro");
    const balanced = tierGroup.getByRole("button", { name: "balanced" });
    expect(balanced.getAttribute("aria-pressed")).toBe("true");
  });

  it("world mode OFF hides the autonomy + labels sub-toggles", () => {
    const props = makeProps();
    render(<QueryToolbar {...props} />);
    expect(screen.queryByRole("button", { name: "semi" })).toBeNull();
    expect(screen.queryByRole("button", { name: "labels" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "world" }));
    expect(props.setWorldMode).toHaveBeenCalledWith(true);
  });

  it("world mode ON exposes autonomy + DOM-labels toggles and flips them", () => {
    const props = makeProps({ worldMode: true, autonomy: "auto", domLabels: false });
    render(<QueryToolbar {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "semi" }));
    expect(props.setAutonomy).toHaveBeenCalledWith("semi");
    fireEvent.click(screen.getByRole("button", { name: "labels" }));
    expect(props.setDomLabels).toHaveBeenCalledWith(true);
    // The world button toggles back off from the same cluster.
    fireEvent.click(screen.getByRole("button", { name: "world" }));
    expect(props.setWorldMode).toHaveBeenCalledWith(false);
  });
});

describe("Settings", () => {
  it("says below the switches what the pressed one does and costs", () => {
    render(<QueryToolbar {...makeProps()} />);
    const help = document.getElementById("settings-help")!;
    expect(help.textContent).toBe("");
    const ahead = screen.getByRole("button", { name: "paint ahead" });
    fireEvent.click(ahead);
    expect(help.textContent).toBe(ahead.title);
    expect(help.textContent).toMatch(/^Paint ahead: .*\$/);
    fireEvent.click(screen.getByRole("button", { name: t.themeSepia })); // the group has the text
    expect(help.textContent).toMatch(/^Theme/);
  });

  it("closes with Escape and gives the focus back to its button", () => {
    const props = makeProps();
    render(<QueryToolbar {...props} />);
    const theme = screen.getByRole("button", { name: t.themeSepia });
    theme.focus();
    fireEvent.keyDown(theme, { key: "Escape" });
    expect(props.setSettingsOpen).toHaveBeenCalledWith(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: t.settings }));
  });

  it("leaves Escape alone while it is closed", () => {
    const props = makeProps({ settingsOpen: false });
    render(<QueryToolbar {...props} />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(props.setSettingsOpen).not.toHaveBeenCalled();
  });
});
