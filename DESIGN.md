# Design tokens

The token vocabulary for `apps/web`. Read this before writing any colour, size, spacing or
radius — in a stylesheet or an inline style.

**Source of truth:** `packages/ui/src/tokens/*.ts` — the design system is the `@nexus/ui` package
(`packages/ui/src`); the web imports it as `@/design-system/*`.
**Emitted to CSS by:** `npm run tokens:gen` → `styles/tokens.css` + `styles/tokens-global.css`.
Both are **generated — never hand-edit them.** `npm run tokens:check` runs in `.githooks/pre-push`
and fails the push if they are stale.

---

## 🔴 Everything new uses the design system

Decided 2026-08-26. The platform is converting a directory at a time, and the parts not yet
reached — `app/products`, `app/fulfillment`, `app/settings` and the rest — are being left until
those pages are rebuilt. That is deliberate: converting a page that is about to be rewritten is
wasted work.

**What must not happen meanwhile is the pile growing.** Enforced by
`scripts/check-raw-primitives-ratchet.mjs` in `.githooks/pre-push`: a file may keep the raw
controls it has, it may not gain one, and **a file with no baseline entry is held at ZERO** — so
anything new starts on the design system.

| instead of | use |
|---|---|
| `<button>` | `Button` · `ToolbarButton` · `FilterChip` · `TokenChip` · `SegmentedControl` |
| `<input>` | `Input` · `Checkbox` · `Radio` · `DateField` |
| `<select>` | `Listbox` · `Select` · `MultiSelect` · `Combobox` |
| `<textarea>` | `Textarea` |
| `<table>` | `DataGrid` (sortable, sticky, selectable, totals, expandable) · `WorkspaceGrid` |
| a label + control + hint | `Field` |

**If the design system does not cover it, add it to the design system.** Do not hand-roll it
locally and do not work around it. File it in `.claude/DS-GAPS.md` with the measurement — the
class, what is missing, and the contrast or geometry you measured. During the 2026-08 sweep **89
of 98 gaps filed that way were closed**, which is why the console has a `Field`, a `TokenChip`, a
`FilterChip`, an `xs` density tier across every control, expandable grid rows and a layering
scale that it did not have before.

This is not bureaucracy. Every hand-rolled control ships without the accessibility the DS
component carries: that sweep found unlabelled icon buttons at **1.89:1** and **2.56:1** (under
even the 3:1 non-text floor), a link failing AA on its own page ground, required markers and
hints below AA, and a `SegmentedControl` that could not be reached by Tab at all.

---

## 🔴 Read this first: the same names mean two different things

`--text-*`, `--surface-*` and `--border-*` are defined **twice** in this codebase:

| where | form | how to use it |
|---|---|---|
| `app/globals.css`, `app/marketing/ads/ads.css` | RGB **channels** — `15 23 42` | `rgb(var(--text-primary))` — Tailwind composes these with `<alpha-value>` |
| `packages/ui/src/styles/tokens.css` | whole **colours** — `#1c2530` | `var(--text-primary)` |

Used the wrong way round, the declaration is **invalid and silently dropped** — no error, no
warning. A border becomes `0px`, a background becomes transparent, a colour inherits.

**This is not a load-order problem.** Custom properties resolve from the nearest defining
**ancestor**, not by source order. `.h10-shell` is a descendant of `:root`, so inside the ads
console its channel definitions shadow the DS's. Reordering imports cannot fix it. 285 design-system
declarations were dead this way for months.

**The rule that avoids all of it: in design-system code, use `--nds-*` and nothing else.**
`--nds-*` is DS-owned, no other stylesheet redefines it, it is a real colour in every scope, and
`.dark` already overrides it. `token-guard` check D enforces this. Full account:
`packages/ui/src/docs/PHASE-9-0B-TOKEN-FORM.md`.

## Which stylesheet you get depends on the route

| route | token sheet | aliases available? |
|---|---|---|
| everything (root layout) | `tokens-global.css` | **no** — deliberately withheld |
| `/marketing/ads` | `tokens.css` | yes |

The root layout loads the whole DS (`tokens-global.css` + `primitives` + `components` + `patterns`
+ `a11y`), so DS components render styled on every route without a page importing anything.

---

## Colour

Three tiers. **Components consume tier 2. Only tier 2 may reference tier 1.**

**Tier 1 — primitive ramps** (122 tokens): `--nds-white`, `--nds-grey-{25…900}`,
`--nds-blue-{50…900}`, `--nds-green-*`, `--nds-red-*`, `--nds-amber-*`, `--nds-purple-*`,
`--nds-cyan-*`. Numbered ramps are **banned in component CSS** (`token-guard` check B) — go
through a tier-2 role.

**Tier 2 — semantic roles.** These are what you write:

| role | tokens |
|---|---|
| text | `--nds-text` `--nds-text-2` `--nds-text-muted` `--nds-text-3` `--nds-text-strong` `--nds-text-disabled` `--nds-text-inverse` `--nds-text-link` |

**Text is strict 7:1 in both themes (R-49; the AAA sweep, 2026-09-24).** Each value's WORST ground, measured by
`scripts/check-nds-contrast.mjs` over bg, surface, raised, sunken and hover; the push gate holds every pair at 7:1:

| token | light | worst light | dark | worst dark | use for |
|---|---|---:|---|---:|---|
| `--nds-text` | `#1c2530` | 13.66 ✓ | `#e7ebf1` | 11.81 ✓ | anything |
| `--nds-text-2` | `#3a4452` | 8.71 ✓ | `#c3ccd6` | 8.70 ✓ | anything |
| `--nds-text-muted` | `#48505b` (= text-3) | 7.20 ✓ | `#c3ccd6` (= text-2) | 8.70 ✓ | the smallest text you still expect people to read |
| `--nds-text-3` | `#48505b` | 7.20 ✓ | `#b3bac6` | 7.24 ✓ | labels and metadata — close to text-2 in colour, so it is set apart by size and weight (R-66) |
| `--nds-text-link` | `#134da3` | 7.08 ✓ | `#9cc2f3` | 7.69 ✓ | links (the same blue as `--nds-primary` in light, R-65) |

`--nds-text-3` was being used at 9–12.5px by 18 design-system components, so every consumer shipped
sub-AA secondary text. Those now use `--nds-text-muted`. The uses that remain are icons, where
WCAG 1.4.11 asks 3:1 for graphical objects and 3.10 clears it.

Before this, this document annotated the tertiary tone as *"~4.7:1 (AA body)"*. That was true of
`globals.css`'s channel value `#64748b` and never of the DS token beside it — the same name meaning
two different colours, which is the trap the top of this file is about.
| surface | `--nds-bg` `--nds-surface` `--nds-surface-raised` `--nds-surface-sunken` `--nds-surface-hover` |
| border | `--nds-border` `--nds-border-subtle` `--nds-border-strong` |
| brand | `--nds-primary` `--nds-primary-hover` `--nds-primary-dark` `--nds-primary-soft` |
| status | `--nds-{success,warning,danger,info}` and `-soft` / `-strong` per tone |

**Tier 3 — component tokens**: pills, program badges, tooltips, the rail palette.

**Charts use the data-viz roles.** Recharts takes colour as a **prop**; pass a `var()` string
(`stroke="var(--nds-viz-cat-1)"`) — an SVG presentation attribute resolves it, so the chart follows `.dark`
(Chrome spike 2026-12-14: light and a scoped `.dark` both resolve; Safari and Firefox not checked here). Roles: `--nds-viz-cat-1…6` (series, fixed order; > 3 series also
named in words), `--nds-viz-seq-1…5` (intensity), `--nds-viz-good|warn|bad|neutral` (status), `--nds-viz-track|grid|axis|target|gap`
(chrome). `tokens/colors.ts` → `chart` (light literals) is deprecated.

## Spacing — 23 steps

```
--nds-space-1  2  3  4  5  6  7  8  9  10  11  12  14  16  18  20  22  24  26  30  32  40  48
```

Not a 4px grid, on purpose. This console is dense and the odd steps are load-bearing: 5px and 9px
alone carry 1,790 declarations. The scale is **descriptive** — it holds the values the product
actually uses (90.8% of every measured padding/margin/gap). Above 48px is page layout, not spacing;
leave it literal.

## Control sizes and quality requests

Keep the documented Nexus control sizes when composing a page. “AAA quality” is not a request
to enlarge every control or change the platform density. Select sizes through component props;
page wrappers must not override shared button, input, select or tab dimensions. Readability
modes may change contrast and focus, but must preserve the chosen control size and typography.
Align controls through the surrounding layout. Verify against the same primitives in the catalog.

## Type

```
--nds-font-size-micro 10 · xs 11 · xs-plus 11.5 · sm 12 · sm-plus 12.5
                      base 13 · base-plus 13.5 · md 15 · lg 18 · xl 22 · 2xl 27
--nds-font-weight-medium 500 · semibold 600 · bold 700 · extrabold 800
```

The half-steps are deliberate density tuning and carry 1,741 declarations — do not "tidy" them
into integers. Body/table/control text is `base` (13px).

## Radius

```
--nds-radius-pill 4 · sm 6 · md 7 · lg 8 · xl 10 · 2xl 12 · 3xl 14 · round 999
```

## Elevation

`--nds-shadow-{card,menu,pop,modal,rail,tip}` · `--nds-focus-ring`

---

## Adding a token

1. Edit `tokens/*.ts` (`colors`, `spacing`, `typography`, `radius`) — **never** the `.css`.
2. If it needs a CSS variable, add it to `tokens/css-vars.ts`. Spacing and type are derived from
   their scale modules, so a new step there emits automatically.
3. `npm run tokens:gen`, commit the regenerated CSS.
4. **Before adding a name to the platform-alias tier**, run
   `grep -rn -- "--<name>:" apps/web/src/app`. If `globals.css` or `ads.css` already defines it,
   adding it is a landmine, not a fix — that is why `--surface-raised` is deliberately absent.

## Guards that will stop you

| guard | bans |
|---|---|
| `packages/ui/src/tools/token-guard.mjs` | raw hex, numbered ramps, Tailwind palette classes, and platform aliases in DS stylesheets |
| `scripts/ds-conformance-guard.mjs` | native `<select>` / `<input type="date">`, inline `fontSize`, inline hex — ratcheted per app section |
| `npm run tokens:check` | `tokens.css` stale vs `css-vars.ts` |

Both guards skip **untracked** files: in this shared working tree an untracked file is another
session's work in progress, not part of your commit.

## Where the rest lives

| | |
|---|---|
| `packages/ui/src/docs/TOKENS.md` | the full token reference |
| `packages/ui/src/docs/NAMING.md` | naming rules |
| `packages/ui/src/docs/MIGRATION.md` | Phase 9 — the plan to converge the platform on one system |
| `packages/ui/src/docs/PHASE-9-0B-TOKEN-FORM.md` | the alias collision, in full |
| `packages/ui/src/docs/TOKEN-GUARD-RATCHET.md` | why adherence is 74.8% inside the DS and 5.5% outside |
| `docs/TAILWIND-TO-DS-MIGRATION.md` | retiring the Tailwind kit — scope and blockers |
| `.design-sync/conventions.md` | what the claude.ai/design agent is told about this system |
