# DS gaps found while designing (feed into the build's DS PRs and `.claude/DS-GAPS.md`)

| From | Gap | Where it goes |
|---|---|---|
| D-K | Rail: the current sub-row ("Bulk Operations") is `--nds-primary` blue on the dark rail, ≈ 3.2:1, and has no `aria-current`. No rail-safe colour token for a current sub-row. | `packages/ui/src/patterns/shell/app-rail.css` + a token; AppRail sets `aria-current="page"` |
| D-K | No `Breadcrumbs` component (two hand copies exist). | `packages/ui/src/patterns/shell/Breadcrumbs.tsx` (SHELL-1) |
| D-K | `.nds-workspace-subheader.pinned` hides itself under 1024 px; boards draw the embedded drawer form (as Reviews). | note only (behaviour is intended) |
| D-K | Top bar: `ProfileSwitcher` never applies `.nds-topbar-profile`, so the profile button is a light `.nds-btn` on the dark bar. | fix in the top bar (small, separate) |
| lead | Rail widths: real rail = 66 px strip, 344 px on hover/pin (`--nds-rail-expanded`); Reviews boards drew 248. Boards now use the real 66 / 344. | — |
| D-K | Rail collapsed (66 px): the current sub-row is hidden, so no `aria-current` reaches screen readers; the parent icon (Products) should carry it (e.g. `aria-current="true"` + label "Products, current section"). | AppRail collapsed mode |
| D-A | RuleBuilder styles (`nds-rb-*`) are not in the global DS CSS bundle (component-scoped); boards drew them inline from its tokens, class names kept. | check how RuleBuilder CSS loads; nothing to add if it ships with the component |
| D-A | No DS block for an ordered action list ("Then" steps). | `packages/ui/src/patterns/RuleBuilder/` (AUTO-2) |
| D-W | `ReviewChangesModal` has no keep-out / include control for flagged lines and does not pass `warnings` through. | `packages/ui/src/patterns/ReviewChangesModal.tsx` (DS-5) |
| D-W | No class to mark changed words inside a value (`nds-diff` / `nds-mark`). | `packages/ui/src/grid` or `components` (DS-5) |
| D-W | No DS find-and-replace panel. | `packages/ui/src/grid/sheet/FindReplacePanel.tsx` (DS-5, planned) |
| D-W | The studio bulk Edit dialog's look lives in a CSS module (`bulkEdit.module.css`), not the DS. | BULK-1: keep as is (shared app part) or lift to DS — lead ruling needed |
| D-W | Publish window hint text uses `--nds-text-3`, below 4.5:1. | DS token check (separate small fix) |
| D-H | No compact `JobProgress` for a grid row (only the block). | `packages/ui/src/components/JobProgress` (HIST-1) |
| D-H | No held look for `nds-toggle` or icon-only buttons (boards used inline opacity). | primitives: `Toggle` / icon `Button` `heldReason` styling |
| D-H | No DS line for "Reaches N live listings" (used in Edit, confirm, roll back). | one small DS part shared by BULK-1 / HIST-3 |
| D-G | `GridPager` label is fixed to "Rows per page"; the sheet needs "Families per page". | DS-4 (family pager) |
| D-G | No footer note for "rows waiting for Publish" (drawn as the hint note with a clock). | `SheetFooterNote` / `GridSheetStatus` (PAGE-3) |
| D-G | No server-search mode for `GridSearchSlot`. | DS-4 (planned) |
| S1 | The non-pinned `WorkspaceSubheader` band holds the toggle + PageHeader; the PageHeader needs its own inner padding inside the band (no DS rule for it). | `patterns.css` (SHELL-1/2) |
