/**
 * Color tokens — the canonical H10 palette.
 *
 * Three tiers (see ../docs/TOKENS.md):
 *   palette   → raw ramps (primitive). Not consumed directly by components.
 *   color     → semantic roles (text/surface/border/primary/status). Use THESE.
 *   badge     → component tokens for the program/targeting chips.
 *
 * Values are the curated canon distilled from the ~251 hex literals in the ads
 * stylesheets (most are near-duplicate drift — see ../studies/01-color-drift.md).
 * Frequencies in comments are occurrences across the four ads CSS files.
 *
 * Kept in sync with ../styles/tokens.css (same values as CSS vars). JS consumers
 * that need a real color (e.g. Recharts) import from here; CSS uses var(--nds-*).
 * TODO(Phase 7): generate tokens.css from this file to remove the hand-sync.
 */

// ── Tier 1: primitive ramps ─────────────────────────────────────────

export const palette = {
  white: '#ffffff', // 337×

  /** Brand blue. 800 is THE primary since R-65 (2026-09-24); 600 held that role before (383×). */
  blue: {
    50: '#eef5ff', // 28× selected/hover wash
    100: '#e7f0fd', // 11× soft fill
    200: '#cfe0fb', //  4× ghost-button border
    600: '#1f6fde', // 383× primary
    700: '#1a60c4', // 15× primary hover
    800: '#134da3', //  6× dark / auto-targeting
    900: '#0a4ba8', //  2× status-pill "ok" text
  },

  /** Cool slate neutral ramp — text, surfaces, borders. */
  grey: {
    25: '#f7f9fb', // 48× raised/hover surface, table header
    50: '#f4f6f9', // 22× app canvas
    75: '#f1f4f8', // 73× hover surface
    100: '#eef1f5', // 88× sunken / neutral pill
    150: '#e6e9ee', // 115× subtle border
    200: '#d8dde4', // 96× default border
    300: '#c2c9d3', // 48× strong border / disabled text
    400: '#aeb6c2', // 45× placeholder / disabled
    450: '#98a2b3', // 44× muted glyph
    500: '#8a93a1', // 207× tertiary text / icons
    600: '#5b6573', // 178× secondary text
    700: '#3a4452', // 71× control text
    800: '#2b3440', // 57× menu/option text
    900: '#1c2530', // 324× primary text
  },

  /** Rail surface is a hair cooler than canvas (measured off H10). */
  railBg: '#f1f3f5', // 20×
  railBorder: '#e3e7ec', // 26×

  green: {
    soft: '#dcfce7',
    500: '#1e9e62', // live dot
    600: '#15a34a', // 13× success action
    700: '#15803d', // execution-history success
  },
  red: {
    soft: '#fde8e8',
    500: '#e5484d', // 15× danger / nav badge
    600: '#d4493f', // 12× danger hover
    700: '#c0392b', // execution-history fail
  },
  amber: {
    soft: '#fdf3d3', // status-pill "warn" bg
    600: '#b87503',
    700: '#c2410c',
    text: '#6b4800', // status-pill "warn" text — R-49 (A-51): 7.42 on amber.soft (#9a6700 was 4.39)
  },
  /**
   * Progress bars (2026-09-26) — the BRIGHT signal hues the Owner asked for ("bright green / red / yellow"), light and
   * dark steps. Only `--nds-progress-*` uses them. `yellowEdge` is the 1px edge bright yellow needs to reach 3:1.
   */
  signal: { red: '#dc2626', redDark: '#f87171', yellow: '#eab308', yellowEdge: '#a16207', yellowDark: '#facc15', greenDark: '#22c55e', trackDark: '#3a4758' },
  /** Manual targeting + Sponsored-Products chip. */
  purple: { bg: '#f3e8ff', 600: '#7400bc', 700: '#6d28d9' },
  /** Sponsored Display chip. */
  cyan: { bg: '#e0f2fe', 700: '#0e7490' },

  /** Amazon brand mark. */
  amazon: '#232f3e', // 8×
} as const

// ── Tier 3: bespoke token groups (their only home) ───────────────────

/**
 * Account-identity palette — a FIXED set, never a free colour picker.
 *
 * These hexes are PERSISTED: `ChannelConnection.accountColor` stores the string
 * and the API validates against this list, so a value here is data, not styling.
 * Snapping one onto the nearest ramp step would orphan every account already
 * carrying the old value. They live here (rather than as literals in
 * components/AccountSwitcher.tsx) so the switcher, the flat-file header, the
 * orders inbox and the cross-account console all read one definition.
 *
 * Five sit on the ramp; teal / violet / slate are identity-only hues with no
 * ramp counterpart, pinned deliberately. Checked against both grounds.
 */
export const accountIdentity = [
  { name: 'Blue', hex: palette.blue[600] },
  { name: 'Teal', hex: '#0f8b8d' },
  { name: 'Green', hex: palette.green[600] },
  { name: 'Amber', hex: palette.amber[600] },
  { name: 'Orange', hex: palette.amber[700] },
  { name: 'Red', hex: palette.red[600] },
  { name: 'Purple', hex: '#7c3aed' },
  { name: 'Slate', hex: '#475569' },
] as const satisfies ReadonlyArray<{ name: string; hex: string }>

/**
 * Tag swatches — the closed set the tag colour picker offers.
 *
 * PERSISTED, for exactly the reason `accountIdentity` above is: `products/next/TagDialog.tsx`
 * seeds its state from `SWATCHES[0].hex` and stores the chosen string on the tag, so a value
 * here is data and not styling — re-snapping one onto a nearer ramp step would orphan every
 * tag already carrying the old value.
 *
 * They live here rather than as literals in primitives/ColorSwatchPicker.tsx so the picker and
 * anything rendering an already-saved tag read ONE definition, and so the DS token-guard — which
 * forbids raw hex anywhere outside the token tier — has a legitimate home to point at.
 *
 * Seven sit on the ramp; the rest are identity-only hues with no ramp counterpart, pinned at
 * their measured values the way teal / violet / slate are above.
 *
 * 🔴 MEASURED, not chosen by eye. A swatch is a graphical mark, so the bar is WCAG 1.4.11's 3:1 —
 * and it must clear it on BOTH surfaces, light (#ffffff) and dark (#18263b), because the same hex
 * is the dot in both themes. The eight added 2026-08-28 all do:
 *   Orange 3.56/4.28 · Lime 3.09/4.93 · Emerald 3.77/4.04 · Indigo 4.47/3.41
 *   Violet 4.23/3.60 · Fuchsia 4.71/3.23 · Rose 3.67/4.15 · Stone 4.62/3.29
 *
 * 🔴 KNOWN DEFECT in the original eight, measured the same way: Purple (1.79), Teal (2.84),
 * Pink (2.52) and Grey (2.58) FAIL 3:1 on the dark surface. They are left as they are because
 * changing a hex changes nothing already saved (a tag stores its own value) but does change a
 * palette operators recognise — a call to make deliberately, not a silent edit. Identity no
 * longer rests on colour alone regardless: every tag can carry a glyph (`Tag.icon`).
 *
 * 🔴 THESE NUMBERS ARE THE **PAGE** GROUNDS, AND A GRID ROW IS NOT ONE (hub #737 / P15). A swatch
 * drawn inside the sheet sits on `--nds-grid-child-bg` (#eef1f5, the variation rows), a hover, a
 * selection wash, or a state tint composited onto one of those — and on the first of those Lime
 * falls to 2.73 and Green to 2.91, both certified as passing HERE. The list above is right about a
 * ground that is not always the one being drawn on. `scripts/check-grid-swatch-contrast.mjs`
 * derives the grid certification from these swatches and the generated tokens (nothing hand-kept);
 * run it before putting any swatch on a grid surface, and read its REPORTED tier as well as its
 * enforced one.
 */
export const tagSwatches = [
  { name: 'Blue', hex: palette.blue[600] },
  { name: 'Green', hex: palette.green[600] },
  { name: 'Emerald', hex: '#059669' },
  { name: 'Lime', hex: '#65a30d' },
  { name: 'Amber', hex: palette.amber[600] },
  { name: 'Orange', hex: '#ea580c' },
  { name: 'Red', hex: palette.red[500] },
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Pink', hex: '#be185d' },
  { name: 'Fuchsia', hex: '#c026d3' },
  { name: 'Purple', hex: palette.purple[600] },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Indigo', hex: '#6366f1' },
  { name: 'Teal', hex: palette.cyan[700] },
  { name: 'Stone', hex: '#8d6e63' },
  { name: 'Grey', hex: palette.grey[600] },
] as const satisfies ReadonlyArray<{ name: string; hex: string }>

/**
 * @deprecated Chart inks as light-only literals — use the data-viz roles instead: `'var(--nds-viz-cat-1)'` (actual),
 * `'var(--nds-viz-bad)'` (cap), `'var(--nds-viz-neutral)'` (reference). A `var()` string resolves in a recharts
 * presentation attribute, so it follows `.dark` (D1, 2026-12-14; the DS charts BurnDownChart and PerformanceGraph moved).
 * Kept for the app callers that still pass a series colour from here (ads Google / Meta, reviews trend cards).
 */
export const chart = {
  actual: palette.blue[600],
  cap: '#b3261e',
  reference: '#667080',
  // Still read by apps/factory-web's charts (axis, grid, cursor and the by-type bar parts); unchanged values.
  axis: palette.grey[500],
  grid: palette.grey[100],
  cursor: palette.grey[300],
  // Parts of a stacked "by type" bar (eBay feedback: positive, neutral, negative; 2026-10-26). Ramp steps of the
  // success and danger roles; neutral is the reference grey.
  positive: palette.green[600],
  neutral: '#667080',
  negative: palette.red[500],
} as const

/**
 * Data-viz palette (Outbound visual pass D1, 2026-12-14; values = the approved boards' kit
 * `design/fulfillment-2026-12-09/canvas/kit/viz.css` Part B §1, measured in P4-ds.md §1). Tier 1: the literal of every
 * `--nds-viz-*` role, light and dark. Parts read the CSS roles; this twin is for tests and code that needs a literal.
 *  - `cat1…cat6` categorical, fixed order, never cycled; a 7th series folds into "Other" (= `neutral`). Every slot is
 *    3:1 or more on surface and sunken in both themes. Only slots 1–3 tell apart all-pairs under colour blindness: a part
 *    with more than 3 series also names them in words (a legend or direct labels).
 *  - `seq1…seq5` one blue ramp, light → strong (dark: dark → light). seq1/seq2 are under 3:1 on purpose (near zero
 *    recedes); every cell has words.
 *  - `good / warn / bad / neutral` status marks, always with an icon or words.
 *  - `track` the empty part of a bar: a hint, not a meaning (the number beside it carries the value).
 * The chart chrome (grid, axis, target, gap) aliases semantic roles, so it has no literal here (css-vars.ts).
 */
export const viz = {
  light: {
    cat1: '#1f6fde',
    cat2: '#d4581e',
    cat3: '#00866c',
    cat4: '#a87400',
    cat5: '#c8457f',
    cat6: '#5b3fd4',
    seq1: '#cce3fd',
    seq2: '#84b9f3',
    seq3: '#338ced',
    seq4: '#1b64be',
    seq5: '#0e3d7e',
    good: '#15803d',
    warn: '#b87503',
    bad: '#d4493f',
    neutral: '#667080',
    track: '#d8dde4',
  },
  dark: {
    cat1: '#4d94f0',
    cat2: '#e76624',
    cat3: '#00a888',
    cat4: '#d28e05',
    cat5: '#e24d8b',
    cat6: '#9887ef',
    seq1: '#1e3350',
    seq2: '#1f64be',
    seq3: '#338ced',
    seq4: '#84b9f3',
    seq5: '#cce3fd',
    good: '#22c55e',
    warn: '#facc15',
    bad: '#f87171',
    neutral: '#8a93a1',
    track: '#3a4758',
  },
} as const

export type VizSlot = keyof typeof viz.light

// ── Tier 2: semantic roles (consume these) ──────────────────────────

export const color = {
  // text
  text: palette.grey[900],
  text2: palette.grey[700], // = --nds-text-2 (R-49, 2026-09-24)
  text3: '#48505b', // = --nds-text-3 (R-49; not a ramp step)
  textStrong: palette.grey[700], // control labels / button text (#3a4452)
  textDisabled: palette.grey[400],
  textInverse: palette.white,
  textLink: palette.blue[800], // = --nds-text-link (R-65)

  // surface
  bg: palette.grey[50],
  surface: palette.white,
  surfaceRaised: palette.grey[25],
  surfaceSunken: palette.grey[100],
  surfaceHover: palette.grey[75], // control hover fill (#f1f4f8)
  washPrimary: palette.blue[50],
  railBg: palette.railBg,

  // border
  border: palette.grey[200],
  borderSubtle: palette.grey[150],
  borderStrong: palette.grey[300],
  railBorder: palette.railBorder,

  // primary
  primary: palette.blue[800], // = --nds-primary (R-65, the darker brand blue)
  primaryHover: '#0f4290', // = --nds-primary-hover (R-65: blue-700 is lighter than the new primary)
  primaryDark: palette.blue[800],
  primarySoft: palette.blue[100],
  primaryGhostBorder: palette.blue[200],

  // status (soft surface / solid / strong text)
  successSoft: palette.green.soft,
  success: palette.green[600],
  successStrong: palette.green[700],
  live: palette.green[500],
  dangerSoft: palette.red.soft,
  danger: palette.red[500],
  dangerStrong: palette.red[700],
  warningSoft: palette.amber.soft,
  warning: palette.amber[600],
  warningStrong: palette.amber[700],
  infoSoft: palette.blue[100],
  info: palette.blue[600],

  amazon: palette.amazon,
} as const

/** Status-pill triples (text / bg), as used by .h10-pill. */
export const pill = {
  ok: { fg: palette.blue[900], bg: '#d2e6fc' },
  warn: { fg: palette.amber.text, bg: palette.amber.soft },
  arch: { fg: '#6b7480', bg: palette.grey[100] },
} as const

// ── Tier 3: component tokens — program / targeting chips ─────────────

export const badge = {
  sp: { fg: palette.purple[700], bg: palette.purple.bg }, // Sponsored Products
  sd: { fg: palette.cyan[700], bg: palette.cyan.bg }, //     Sponsored Display
  sb: { fg: palette.amber[700], bg: '#fef3c7' }, //          Sponsored Brands
  targetingAuto: palette.blue[800], //                       "A"
  targetingManual: palette.purple[600], //                   "M"
} as const

export type SemanticColor = keyof typeof color
