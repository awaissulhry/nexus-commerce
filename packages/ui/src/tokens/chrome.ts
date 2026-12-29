/**
 * TB — app chrome tokens (tier 3, `--nds-chrome-*`).
 *
 * The top bar and the nav rail are ONE surface: a deliberately dark frame around a light
 * workspace. This file is that surface's single palette.
 *
 * ── Why these are LITERALS, and why that is the point ─────────────────────────────────────────
 *
 * Chrome is **theme-independent**. It is dark in light mode and dark in dark mode, the way the
 * frame of an application is not part of the document it displays. Every value below is therefore
 * a literal, not a `var()` alias — which removes three whole classes of bug that the first cut of
 * the top bar hit in a single afternoon:
 *
 *   1. **The alias scope trap.** `--nds-topbar-bg: var(--nds-rail-bg)` declared on `:root`
 *      resolves the ROOT rail colour there and inherits that literal downward, so redefining
 *      `--nds-rail-bg` on an ancestor of the bar never reached it. Measured: a #f1f3f5 bar
 *      against a #f1f4f8 rail. A literal has no scope to resolve in, so it cannot drift.
 *   2. **The per-shell pin.** `.app-rail-host`, `.h10-shell` and `body[data-nds-has-h10-shell]` each
 *      re-declared the rail palette to a DIFFERENT light value, so "the rail colour" was never
 *      one colour — the bar could only match it on some routes. Chrome ends that: one palette,
 *      every shell.
 *   3. **The `.dark` re-declaration.** An alias must be restated inside `.dark` or it silently
 *      keeps its light value (`scripts/check-dark-alias-scope.mjs` enforces this). Literals are
 *      exempt by construction, so there is no dark block to forget.
 *
 * ── Where the values come from ───────────────────────────────────────────────────────────────
 *
 * These are NOT new colours. They are the dark rail palette that already existed in the `.dark`
 * block of `tokens/css-vars.ts`, promoted from theme-conditional to always-on. Adopting dark
 * chrome therefore introduces zero new hues — it makes an existing, already-designed palette
 * unconditional.
 *
 * Contrast measured on the rendered bar (2026-08-31), against `field-bg` / `bg` as appropriate:
 * input text 11.81:1 · placeholder 5.51:1 · lead icon 5.51:1 · icon buttons 7.38:1. The light
 * chrome this replaced put its own placeholder — the bar's most prominent label — at 2.04:1.
 */

export interface ChromeCssVar {
  section?: string
  name: string
  value: string
}

export const chromeVars: ReadonlyArray<ChromeCssVar> = [
  {
    section:
      'Tier 3: app chrome (tokens/chrome.ts — top bar + rail, ONE dark surface; literals so there is no alias scope to resolve. 🔴 NO LONGER FULLY THEME-INDEPENDENT: --nds-chrome-bg takes a DARK value from the dark list in css-vars.ts (D-#540), because in dark the page is #14223a and this ground was #18263b — 1.05:1, a rail with no boundary. Every OTHER chrome token here is still theme-independent by design.)',
    name: '--nds-chrome-bg',
    value: '#18263b',
  },
  // 🔴 #6b7f99, not #26323f. The old value was 1.17:1 against its own chrome ground in BOTH themes
  // — a border invisible on the surface it divides. That went unnoticed because the rail's OUTER
  // edge is read against the page (12.04 light), and nobody measured the pair that three of its six
  // production sites actually draw: `.h10-subsub`'s left rule, `.h10-ws`'s button border and
  // `.h10-railft-wrap`'s footer divider are all edges INSIDE the chrome, where the page is not the
  // ground. One value clears 3:1 on all four grounds — light chrome 3.71 / light page 3.79 / dark
  // chrome 3.21 / dark page 3.88 — so this token stays theme-independent and only `--nds-chrome-bg`
  // needed a dark step (D-#540/#559).
  { name: '--nds-chrome-border', value: '#6b7f99' },

  // Type + icons
  { name: '--nds-chrome-fg', value: '#aab6c2' },
  { name: '--nds-chrome-fg-2', value: '#97a3b1' },
  { name: '--nds-chrome-fg-strong', value: '#e7ebf1' },
  { name: '--nds-chrome-icon', value: '#8a94a6' },
  { name: '--nds-chrome-chev', value: '#6f7b8b' },
  { name: '--nds-chrome-ft', value: '#6f7b8b' },

  // Item states (rail rows, icon buttons)
  { name: '--nds-chrome-item-hover', value: '#223247' },
  { name: '--nds-chrome-item-hover-2', value: '#1d2a3c' },

  // Chips (the rail's channel/count chips)
  { name: '--nds-chrome-chip-bg', value: '#243345' },
  { name: '--nds-chrome-chip-active-bg', value: '#1d3a5f' },
  { name: '--nds-chrome-chip-active-fg', value: '#cfe1fb' },

  // The rail's current sub-row (Bulk operations SHELL-1, 2026-12-08). It was the page's `--nds-primary`: blue-600 on
  // this ground measured 3.18:1 in light. The dark rail's own current colour, made theme-independent like the rest:
  // 7.76:1 on the light chrome ground, 6.71:1 on the dark one, 6.63:1 on the row hover (#223247).
  { name: '--nds-chrome-current-fg', value: '#98bbf0' },

  /*
   * Controls sitting ON the chrome — the search field, the account trigger, the bell button.
   *
   * These exist because the DS's own field/button surfaces are light: dropped onto dark chrome
   * unchanged, `AccountSwitcher` rendered a white pill and `NotificationsBell` a white circle,
   * both reading as bright blobs rather than controls. A DS component placed on chrome reads
   * these instead of its default surface.
   */
  { name: '--nds-chrome-control-bg', value: '#1f2c3d' },
  { name: '--nds-chrome-control-border', value: '#2f3a4a' },
  { name: '--nds-chrome-control-fg', value: '#e7ebf1' },
  /* 5.51:1 on --nds-chrome-control-bg. In the bar this text is the control's LABEL, not a hint,
     so it is held to body-text contrast rather than the DS's --nds-text-disabled (2.04:1). */
  { name: '--nds-chrome-control-placeholder', value: '#97a3b1' },
  { name: '--nds-chrome-control-hover', value: '#26364a' },

  /* The rail's hover-expand shadow. On a dark ground the light-shell value (a soft slate) is
     invisible; this is the only geometry-bearing chrome value, and it lives here so the shell
     stylesheet holds no literals at all. */
  { name: '--nds-chrome-shadow-rail', value: '8px 0 30px rgba(0, 0, 0, 0.35)' },

  // Keycap on chrome (the ⌘K hint)
  { name: '--nds-chrome-kbd-bg', value: '#2f3a4a' },
  { name: '--nds-chrome-kbd-border', value: '#46505f' },
  { name: '--nds-chrome-kbd-fg', value: '#aab6c2' },
]

/** Every emitted name — used by the TB conformance probe. */
export const CHROME_TOKEN_NAMES: ReadonlyArray<string> = chromeVars.map((v) => v.name)
