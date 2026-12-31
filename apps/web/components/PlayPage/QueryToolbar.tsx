"use client";

import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode, type RefObject } from "react";
import type { Autonomy, ImageTier } from "@openflipbook/config";

import { SUPPORTED_LOCALES, type SupportedLocale, type LocaleStrings } from "@/lib/i18n";
import { THEMES, type Theme } from "@/hooks/usePersistedTheme";
import type { LoopKnobs } from "@/hooks/useSpeedPreset";
import type { CostAction } from "@/lib/cost-estimate";
import { CostChip, priceOf, SpeedPreset } from "./SpeedPreset";
import { WishBox } from "./WishBox";

const TIERS: readonly ImageTier[] = ["fast", "balanced", "pro"] as const;

interface Props {
  t: LocaleStrings;
  input: string;
  onInputChange: (value: string) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onFileInputChange: (e: ChangeEvent<HTMLInputElement>) => void;
  busy: boolean;
  outputLocale: SupportedLocale;
  setOutputLocale: (l: SupportedLocale) => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
  imageTier: ImageTier;
  setImageTier: (t: ImageTier) => void;
  loopKnobs: LoopKnobs;
  setLoopKnobs: (k: LoopKnobs) => void;
  /** What the reader does next. The price names it. */
  next: CostAction;
  /** There is no page yet: the box is a big sheet. */
  big?: boolean;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  /** Write the next pages of a book while the reader reads. */
  planAhead: boolean;
  setPlanAhead: (on: boolean) => void;
  /** Paint the next pages of a book while the reader reads. */
  paintAhead: boolean;
  setPaintAhead: (on: boolean) => void;
  sessionSpend?: number | null | undefined;
  devModel?: string | null | undefined;
  setDevModel?: ((m: string | null) => void) | undefined;
  worldMode: boolean;
  setWorldMode: (on: boolean) => void;
  autonomy: Autonomy;
  setAutonomy: (a: Autonomy) => void;
  domLabels: boolean;
  setDomLabels: (on: boolean) => void;
}

/** All switches in one place: language, theme, picture quality, speed and World Mode. */
function Settings({
  t,
  busy,
  outputLocale,
  setOutputLocale,
  theme,
  setTheme,
  imageTier,
  setImageTier,
  loopKnobs,
  setLoopKnobs,
  next,
  planAhead,
  setPlanAhead,
  paintAhead,
  setPaintAhead,
  devModel,
  setDevModel,
  worldMode,
  setWorldMode,
  autonomy,
  setAutonomy,
  domLabels,
  setDomLabels,
}: Props): ReactNode {
  /** What the pressed switch does. The title of a switch needs a mouse, and a phone has none. */
  const [help, setHelp] = useState("");
  return (
    <div
      id="play-settings"
      onClickCapture={(e) => setHelp((e.target as Element).closest("[title]")?.getAttribute("title") ?? "")}
      className="touch-tools flex basis-full flex-wrap items-center gap-2 border-t border-[var(--color-edge)] pb-1 pt-3"
    >
        <select
          value={outputLocale}
          onChange={(e) => setOutputLocale(e.target.value as SupportedLocale)}
          disabled={busy}
          aria-label={t.langLabel}
          title={t.langLabel}
          className="rounded-full border border-[var(--color-edge)] bg-transparent px-2 py-1 text-xs disabled:opacity-40"
        >
          {SUPPORTED_LOCALES.map((loc) => (
            <option key={loc} value={loc}>
              {loc === "auto" ? `${t.langLabel}: ${t.langAuto}` : loc}
            </option>
          ))}
        </select>
        <div
          role="group"
          aria-label="Theme"
          className="flex items-center overflow-hidden rounded-full border border-[var(--color-edge)] text-xs"
          title="Theme — light / sepia / dark"
        >
          {THEMES.map((th) => (
            <button
              key={th}
              type="button"
              onClick={() => setTheme(th)}
              aria-pressed={theme === th}
              className={
                "px-2.5 py-1 transition-colors " +
                (theme === th
                  ? "bg-[var(--color-ink)] text-[var(--color-canvas)]"
                  : "hover:bg-[var(--color-ink)]/5")
              }
            >
              {th === "light"
                ? t.themeLight
                : th === "sepia"
                  ? t.themeSepia
                  : t.themeDark}
            </button>
          ))}
        </div>
        <div
          role="group"
          aria-label="Image quality tier"
          className="flex items-center overflow-hidden rounded-full border border-[var(--color-edge)] text-xs"
          title="Image quality tier — fast (cheap), balanced (default), pro (premium)"
        >
          <span className="px-2 py-1 opacity-60">image</span>
          {TIERS.map((tier) => (
            <button
              key={tier}
              type="button"
              onClick={() => setImageTier(tier)}
              disabled={busy}
              aria-pressed={imageTier === tier}
              className={
                "px-2.5 py-1 transition-colors disabled:opacity-40 " +
                (imageTier === tier
                  ? "bg-[var(--color-ink)] text-[var(--color-canvas)]"
                  : "hover:bg-[var(--color-ink)]/5")
              }
            >
              {tier}
            </button>
          ))}
        </div>
        <SpeedPreset
          busy={busy}
          imageTier={imageTier}
          setImageTier={setImageTier}
          knobs={loopKnobs}
          setKnobs={setLoopKnobs}
          next={next}
          devModel={devModel}
          setDevModel={setDevModel}
        />
        <button
          type="button"
          onClick={() => setPlanAhead(!planAhead)}
          aria-pressed={planAhead}
          title={`Plan ahead: with each page that explains, the pages of its first three words are written. Their tap shows the text and the drawing at once, and the painting comes after about 13 seconds. A page costs ${priceOf({ imageTier, knobs: loopKnobs, planAhead: true }, "page")} and not ${priceOf({ imageTier, knobs: loopKnobs }, "page")}.`}
          className={
            "rounded-full border border-[var(--color-edge)] px-2.5 py-1 text-xs transition-colors " +
            (planAhead ? "bg-[var(--color-ink)] text-[var(--color-canvas)]" : "hover:bg-[var(--color-ink)]/5")
          }
        >
          plan ahead
        </button>
        <button
          type="button"
          onClick={() => setPaintAhead(!paintAhead)}
          aria-pressed={paintAhead}
          title={`Paint ahead: while you read a page that explains, the pages of its first two words are painted. Their tap is instant. A page costs ${priceOf({ imageTier, knobs: loopKnobs, planAhead }, "ahead")} and not ${priceOf({ imageTier, knobs: loopKnobs }, "page")}.`}
          className={
            "rounded-full border border-[var(--color-edge)] px-2.5 py-1 text-xs transition-colors " +
            (paintAhead ? "bg-[var(--color-ink)] text-[var(--color-canvas)]" : "hover:bg-[var(--color-ink)]/5")
          }
        >
          paint ahead
        </button>
        <div
          role="group"
          aria-label="World Mode"
          className="flex items-center overflow-hidden rounded-full border border-[var(--color-edge)] text-xs"
          title="World Mode — tap to ENTER places (immersive scenes / closer sub-maps) instead of explaining a topic; entered places persist and reopen."
        >
          <span className="px-2 py-1 opacity-60">places</span>
          <button
            type="button"
            onClick={() => setWorldMode(!worldMode)}
            aria-pressed={worldMode}
            className={
              "px-2.5 py-1 transition-colors " +
              (worldMode
                ? "bg-[var(--color-ink)] text-[var(--color-canvas)]"
                : "hover:bg-[var(--color-ink)]/5")
            }
          >
            world
          </button>
          {worldMode &&
            (["auto", "semi"] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => setAutonomy(a)}
                aria-pressed={autonomy === a}
                title={
                  a === "auto"
                    ? "Auto — enter straight away"
                    : "Semi — ask a quick question first"
                }
                className={
                  "px-2.5 py-1 transition-colors " +
                  (autonomy === a
                    ? "bg-[var(--color-ink)] text-[var(--color-canvas)]"
                    : "hover:bg-[var(--color-ink)]/5")
                }
              >
                {a}
              </button>
            ))}
          {worldMode && (
            <button
              type="button"
              onClick={() => setDomLabels(!domLabels)}
              aria-pressed={domLabels}
              title="DOM labels — maps render with no baked text; place names overlay the image (crisper lettering, names never break clicks)"
              className={
                "px-2.5 py-1 transition-colors " +
                (domLabels
                  ? "bg-[var(--color-ink)] text-[var(--color-canvas)]"
                  : "hover:bg-[var(--color-ink)]/5")
              }
            >
              labels
            </button>
          )}
        </div>
        <p id="settings-help" aria-live="polite" className="basis-full px-1 text-xs opacity-70 empty:hidden">{help}</p>
    </div>
  );
}

const QUIET_BUTTON = "rounded-full border border-[var(--color-edge)] px-3 py-1 text-xs hover:bg-[var(--color-ink)]/5 disabled:opacity-40";

export function QueryToolbar(props: Props) {
  const { t, input, onInputChange, onSubmit, fileInputRef, onFileInputChange, busy, imageTier, loopKnobs, next, planAhead, big = false, settingsOpen, setSettingsOpen, sessionSpend } = props;
  const [sent, setSent] = useState(input); // the page below shows this text
  const settingsButton = useRef<HTMLButtonElement>(null);
  return (
    <>
      <form
        onSubmit={(e) => {
          setSent(input);
          onSubmit(e);
          // The keyboard of a phone lies over the page that comes now.
          if (window.matchMedia("(pointer: coarse)").matches) (document.activeElement as HTMLElement | null)?.blur();
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !settingsOpen) return;
          setSettingsOpen(false);
          if ((e.target as Element).closest("#play-settings")) settingsButton.current?.focus();
        }}
        className={big
          ? "ask-sheet paper"
          : "flex flex-wrap items-center gap-2 rounded-lg border border-[var(--color-edge)] bg-[var(--color-canvas)]/80 px-4 py-2 shadow-sm sm:rounded-[2rem]"}
      >
        {big && <h1>What do you want to know?</h1>}
        <WishBox
          autoFocus
          rows={big ? 2 : 1}
          placeholder={t.placeholder}
          value={input}
          onChange={(e) => onInputChange(e.target.value.replace(/\s*\n\s*/g, " "))}
          tall={big || (input.length > 60 && input !== sent)}
        />
        <div className="touch-tools ml-auto flex flex-wrap items-center justify-end gap-2">
          <span className="price text-xs"><CostChip imageTier={imageTier} knobs={loopKnobs} planAhead={planAhead} next={next} sessionSpend={sessionSpend} /></span>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            className={QUIET_BUTTON}
            title="Upload an image as the starting page. Tap on it to explore regions."
          >
            {t.upload}
          </button>
          <button
            ref={settingsButton}
            type="button"
            onClick={() => setSettingsOpen(!settingsOpen)}
            aria-expanded={settingsOpen}
            aria-controls="play-settings"
            className={QUIET_BUTTON}
            title="Language, theme, picture quality, speed and World Mode. It stays open until you close it."
          >
            {t.settings}
          </button>
          <button
            type="submit"
            disabled={busy || input.trim().length === 0}
            className="rounded-full bg-[var(--color-ink)] px-4 py-1 text-[var(--color-canvas)] disabled:opacity-40"
          >
            {busy ? t.generating : t.go}
          </button>
        </div>
        {settingsOpen && <Settings {...props} />}
      </form>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onFileInputChange}
      />
    </>
  );
}
