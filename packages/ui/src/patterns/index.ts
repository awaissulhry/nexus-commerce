export {
  AppShell,
  type AppShellProps,
  type ShellNavItem,
  type ShellSubItem,
  type ShellNavGroup,
  type ShellNavEntry,
} from './AppShell'
export { PageHeader, type PageHeaderProps } from './PageHeader'
export { DetailHeader, DETAIL_HEADER_FOLD, type DetailHeaderProps } from './DetailHeader'
export {
  ScopeBar,
  type ScopeBarProps,
  type ScopeBarItem,
  type ScopeBarReadiness,
  type ScopeBarDetail,
  type ScopeReadinessState,
} from './ScopeBar'
export { FilterPanel, FilterField, type FilterPanelProps } from './FilterPanel'
export { FilterBar, filtersButtonWords, type FilterBarProps, type FilterBarOption, type FilterDimension, type FilterBarLayout, type FilterBarMore } from './FilterBar'
export { FILTER_BAR_LABELS, type FilterBarLabels, type FilterPanelLabels } from './FilterBarLabels'
export { chipWords, chipWindow, moreChipWords, sortChipWords, type ChipWords, type FilterBarSort } from './filterChipsModel'
export { GridToolbar, type GridToolbarProps } from './GridToolbar'
export {
  PREFERENCES_DEFAULTS,
  type PreferencesAggFunc,
  type PreferencesColumnSpec,
  PreferencesModal,
  type PreferencesModalProps,
  type PreferencesPanesOptions,
  type PreferencesQuickPick,
  type PreferencesValue,
  type PreferencesViewSave,
  usePreferencesPanes,
} from './PreferencesModal'
export { addColumns, effectiveLocks, inViewCount, moveVisible, normalizeGroupedPreferences, orderedForDisplay, removeColumns, setHas, toggleColumn, toggleLock, togglableKeysOf } from './preferencesLogic'
export { BulkActionBar, type BulkActionBarProps } from './BulkActionBar'
export { EditModeBar, type EditModeBarProps } from './EditModeBar'
export { isSaveShortcut, saveKeyAction, warnBeforeLeaving, isMacPlatform, saveShortcutWords, type SaveKeyEvent } from './editModeBarKeys'
export { Builder, type BuilderProps, type BuilderSection } from './Builder'
export { spyActiveSection, scrolledToEnd, builderSectionId, type SectionVisibility } from './builderSpy'
export { ColumnCustomizer, type ColumnCustomizerProps, type CustomizableColumn } from './ColumnCustomizer'
export { WorkspaceGrid, AdsFilterBar, stripServerKeys, isServerKey, enabledRank } from './workspace-grid/WorkspaceGrid'
export type {
  GridPrefs, GridColumn, GridHierarchy, GridRangeFilter, GridSelectFilter, GridMultiSelectFilter, GridFilter,
  GridEditField, GridEditMode, RangeVal, FilterState, WorkspaceGridProps,
} from './workspace-grid/WorkspaceGrid'
export { SectionLayout, defaultSectionLayout, readSectionLayout, writeSectionLayout } from './SectionLayout'
export type { SectionLayoutProps, SectionLayoutValue, SectionSpec, SectionWidth } from './SectionLayout'
export { emitPrefsChanged, onPrefsChanged } from './prefs-bus'

export { WorkspaceSubheader, SecondaryNavCard, type WorkspaceSubheaderProps, type WorkspaceNavItem, type WorkspaceNavGroup, type SecondaryNavCardProps } from './WorkspaceSubheader'
// owr-b-7 (D8): the colours a sub-sidebar count may take (`WorkspaceNavItem.badgeTone`).
export { NAV_BADGE_TONES, type NavBadgeTone } from './navBadgeTone'
// Stock UI PR 0 (2026-12-09): an area page's frame (band, then the page; `sheet` pins the band and docks the DS sheet
// under it), moved from Bulk operations.
export { AreaFrame, type AreaFrameProps, type AreaFrameKind } from './AreaFrame'
// Outbound v2 round 2 (L3) — an area's phone touch sizes, turned on once by `AreaFrame phoneTouch`; overlays read it.
export { PhoneTouchProvider, usePhoneTouch, phoneTouchClass, PHONE_TOUCH_CLASS } from '../lib/phoneTouch'
export { useSheetDock, sheetDockStyle } from './sheetDock'
// Ads autonomy W1-4 (2026-10-06) — the fresh authenticator code before a raise; promoted from Settings › AI › Claude.
export { StepUpModal, type StepUpModalProps } from './StepUpModal'
// Bid page DS lane (2026-10-10) — the ONE review of a draft: one summary line, one table old → new, a counted Save, Done with Undo.
export { ReviewChangesModal, type ReviewChangesModalProps } from './ReviewChangesModal'
export {
  reviewTitle, saveWords, saveButtonWords, saveHeldReason, raiseCount, ackWords, reviewColumns, reviewNote, doneSummary, resultVerb,
  type ReviewChange, type ReviewResult, type ReviewConflict, type ReviewState,
} from './reviewChangesModel'
// Keyword Harvest page, lane HTO (2026-10-11) — the review body without the Modal: a review that is a STEP inside a window.
export { ReviewChangesPanel, type ReviewChangesPanelProps } from './ReviewChangesPanel'
export type { ReviewPanelChange, ReviewPanelResult, ReviewGroup } from './reviewChangesPanelModel'
// Bid page polish round 2 (2026-10-10) — a row's detail in a centered dialog: tabs, Prev / Next (K / J), stacked reviews.
export { DetailModal, type DetailModalProps, type DetailNav } from './DetailModal'
export {
  detailPosition, detailNavHeld, detailNavLabel, detailNavKey, detailBodyState, DETAIL_NAV_KEYS,
  type DetailPosition, type DetailPlace, type DetailDirection, type KeyTargetKind,
} from './detailModalModel'
// Reviews parts (2026-10-26) — one reply box for every channel (its limit, rule line, templates, AI draft, held send),
// and a review's photos one at a time.
export { ReplyComposer, type ReplyComposerProps, type ReplyTemplate, type ReplyAction } from './ReplyComposer'
export { replyHeldReason, replyOverWords, replyLengthWords, REPLY_SENT_HELD, REPLY_EMPTY_HELD, type ReplyHeldInput } from './replyComposerModel'
export { Lightbox, type LightboxProps, type LightboxItem } from './Lightbox'
export { lightboxCounter, lightboxStep, lightboxHeld, lightboxKey, photoAlt, lightboxThumbLabel, type LightboxDirection } from './lightboxModel'
// The app shell (2026-10-28): the main-sidebar rail, moved from the web (the app passes its `LinkComponent` and
// `pathname`; it loads `shell/app-rail.css`), the area-navigation manifest type with its helpers, and the crumbs above a
// page's title (`Breadcrumbs`, Bulk operations SHELL-1, 2026-12-08).
export * from './shell'
// Planning board + load bar (gap D18, 2026-10-30) — NOT re-exported here: the web pulls this barrel into its pages, so a
// part in it reaches pages that never draw a board (with `@dnd-kit/core` and its stylesheet). Its own entry point:
// `patterns/planning-board` (`@nexus/ui/patterns/planning-board/index` by package path).
// DS words in the person's language (B-W2b-04, 2026-10-31): each part's optional `labels` prop; English defaults.
export { EDIT_MODE_BAR_LABELS, type EditModeBarLabels } from './EditModeBarLabels'
export { REVIEW_CHANGES_LABELS, type ReviewChangesLabels } from './ReviewChangesModalLabels'
export { DETAIL_MODAL_LABELS, type DetailModalLabels } from './DetailModalLabels'
export { STEP_UP_MODAL_LABELS, type StepUpModalLabels } from './StepUpModalLabels'
export { PREFERENCES_MODAL_LABELS, type PreferencesModalLabels } from './PreferencesModalLabels'
// B-W2b-F41: the words of the parts that spoke English only (WorkspaceSubheader, Lightbox, ReplyComposer).
export { WORKSPACE_SUBHEADER_LABELS, type WorkspaceSubheaderLabels } from './WorkspaceSubheaderLabels'
export { LIGHTBOX_LABELS, type LightboxLabels } from './LightboxLabels'
export { REPLY_COMPOSER_LABELS, type ReplyComposerLabels } from './ReplyComposerLabels'
// Outbound v2 (2026-12-10) — what a bulk action did, row by row, with Retry for the failed rows (boards O02d, O19b).
export { BulkResultModal, BULK_RESULT_LABELS, type BulkResultModalProps, type BulkResultLabels } from './BulkResultModal'
export { bulkResultWords, failedIds, bulkResultLine, type BulkResultRow, type BulkNoun } from './bulkResult'
// ISR v2 (2026-12-14) — "Updated 10:42 · live" + Refresh, the same note on every fulfillment list (boards I01–R19).
export * from './LiveNote'
