/**
 * Layer 4 — adaptive interface defaults (R12).
 *
 * The /persona "Adaptive interface" card saves preferences. These helpers turn the
 * saved output length into a draft length, the saved mode into the default mode
 * for /cognitive Decide, the saved density into list and card spacing, and the saved
 * navigation into the page you land on after sign-in. Pure: no database access.
 */

export type DraftLength = "short" | "medium" | "long";
export type CognitiveMode = "operator" | "founder" | "architect";

/** Word targets for each saved length. */
export const LENGTH_WORDS: Record<DraftLength, number> = { short: 60, medium: 120, long: 220 };

/**
 * Explicit platform caps, mirroring PLATFORM_CONSTRAINTS in output/generator.ts:
 * LinkedIn "max 250 words", X "each post under 280 characters" (about 6 characters
 * per word, counting the space). Platforms without a stated cap are not limited here.
 */
const PLATFORM_LENGTH_CAPS: Partial<Record<string, { words?: number; chars?: number }>> = {
  linkedin: { words: 250 },
  x: { chars: 280 },
};

const CHARS_PER_WORD = 6;

export function resolveDraftLength(preferred: string | null | undefined, platform: string) {
  const name: DraftLength = preferred === "short" || preferred === "medium" || preferred === "long" ? preferred : "medium";
  const base = LENGTH_WORDS[name];
  const cap = PLATFORM_LENGTH_CAPS[platform];
  let words = base;
  if (cap?.words) words = Math.min(words, cap.words);
  if (cap?.chars) words = Math.min(words, Math.floor(cap.chars / CHARS_PER_WORD));
  return { preferred: name, words, capped: words < base };
}

export function resolveDefaultMode(preferred: string | null | undefined): CognitiveMode {
  return preferred === "founder" || preferred === "architect" ? preferred : "operator";
}

/* ── Density ─────────────────────────────────────────────────────────────
   Applied as data-density on <html>; globals.css swaps the --space-card, --space-list
   and --space-stack tokens (and the list row heights, never below 44px). */

export type UiDensity = "comfortable" | "compact";
export const DENSITY_OPTIONS: ReadonlyArray<{ value: UiDensity; label: string }> = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
];
/** localStorage key that lets the shell apply density before the profile loads. */
export const DENSITY_STORAGE_KEY = "ip.density";

/** Saved density, or comfortable. The old default "minimal" reads as comfortable. */
export function resolveDensity(saved: string | null | undefined): UiDensity {
  return saved === "compact" ? "compact" : "comfortable";
}

/* ── Start page ──────────────────────────────────────────────────────────
   The saved navigation preference is the page you land on after signing in. */

export type StartPage = "console" | "ask" | "memory" | "cognitive" | "content";
export const START_PAGES: ReadonlyArray<{ value: StartPage; label: string; path: string }> = [
  { value: "console", label: "Console", path: "/console" },
  { value: "ask", label: "Ask", path: "/ask" },
  { value: "memory", label: "Memory", path: "/memory" },
  { value: "cognitive", label: "Cognitive", path: "/cognitive" },
  { value: "content", label: "Content", path: "/content" },
];
export const DEFAULT_LANDING_PATH = "/console";

/** Saved start page, or console. The old default "single-primary-action" reads as console. */
export function resolveStartPage(saved: string | null | undefined): StartPage {
  return START_PAGES.some((p) => p.value === saved) ? (saved as StartPage) : "console";
}

export function resolveLandingPath(saved: string | null | undefined): string {
  const page = resolveStartPage(saved);
  return START_PAGES.find((p) => p.value === page)?.path ?? DEFAULT_LANDING_PATH;
}

/**
 * Where to go after sign-in. A specific page the person was sent from (a deep link,
 * already checked as same-origin) wins. No page, or the app's default home, means
 * "nowhere in particular", so the saved start page is used.
 */
export function resolvePostSignInPath(input: { safeNext: string | null; savedNavigation: string | null | undefined }): string {
  const next = input.safeNext;
  if (next && next !== DEFAULT_LANDING_PATH) return next;
  return resolveLandingPath(input.savedNavigation);
}
