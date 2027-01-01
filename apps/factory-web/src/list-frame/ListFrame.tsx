'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  GridCard,
  GridFooterSpacer,
  GridFooterStrip,
  GridSearchSlot,
  GridSelectionActions,
  GridToolbar,
  gridGeometry,
  groupToneClasses,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type GridRowKind,
  type IRowNode,
} from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../lib/i18n/grid-parts'
import { CheckCheck, MessageSquare, X } from 'lucide-react'
import { Banner, useToast } from '@nexus/ui/components'
import { SaveStatus } from '@nexus/ui/components/SaveStatus/index'
import { GridCardList } from '@nexus/ui/grid/card-list/index'
import { columnText } from '@nexus/ui/grid/card-list/index'
import { Button, Skeleton, Spinner } from '@nexus/ui/primitives'
import { FitGrid } from '../lib/grid-fit/FitGrid'
import { useListAsCards } from '#table-or-cards'
import { useStillCells } from '../lib/grid-fit/still-cells'
import { formatTime } from '../lib/i18n/format'
import { useDsLabels } from '../lib/i18n/ds-labels'
import { useLocale, useT } from '../lib/i18n/provider'
import { WithMessages } from '../record-panels/i18n'
import { ListKeysInfo } from './ListKeysInfo'
import { clickedColumn, FIT_ROWS, gridLayout, isListKey, listKeys, nextRowIndex, onOwnControl, ownsKeys, sameIds, toggleId, type ListKey } from './model'
import { ACTIVE_KEYS, ACTIVE_ROW_CLASS, focusReported, isNewTabKey } from './model' // F-SA-279
import { ListToolsBar, ListToolsPlace, type ExportAbout, type ListBuiltInViews, type WithheldColumn } from './tools/ListToolsBar'
import { useListTools } from './tools/useListTools'
import { BulkEditButton, BulkEditFlow, ExportSelected } from './w2b/bulk'
import { useTheirsInGrid, type EditRequest } from './theirs'
import { useInlineEdit } from './w2b/edit'
import { usePlainCellKeys } from './w2b/cell-keys' // B-TH-245 (cp-fx13)
import { BoardMode, CalendarMode, ModeSwitch } from './w2b/modes'
import { offeredModes, type ListCards, type ListEdit, type ListModes, type ListQuick } from './w2b/model'
import { QuickChips, QuickMenu } from './w2b/quick'
import { MODE_NAMESPACES, useModeWords } from './w2b/words'
import { FirstDraw } from '../lib/stand-still/FirstDraw'
import { readsLists } from '../lib/i18n/program-lists'
import type { BulkValue } from '@nexus/factory-domain/views/bulk/rules'
// ---- B-TH-241 (threads plan TH-4: custom columns and group rows) ----
import { useListToolsTransport } from './tools/transport'
import { shownCustomIds, withCustomColumns, type ListCustom } from './custom/model'
import { useCustomFields, useCustomValues } from './custom/use-custom-columns'
import { cellValueOf, editFieldOf, fieldLabel } from './custom/model' // B-TH-245
import type { ListEditField } from './w2b/model' // B-TH-245
import { groupedRows, isGroupMarker, markerId, type GroupMarker, type ListGroups } from './groups/model'
import { GroupLine } from './groups/GroupLine'
// ---- N33: the filter bar above the grid ----
import { ListFilterBar, NoRowsWithFilters } from './filters/ListFilterBar'
import { useListFilterHost } from './filters/host'
import { readFilter, unusable, type ListFilter } from './filters/model'
import './list-frame.css'
import './tools/tools.css'
import { pageDayOf } from '../lib/i18n/clock'
import './w2b/w2b.css'

// Its words come with the page's own, not once the list is drawn: a record draws its list when it is read, and the list came only after its words, over what
// stood there already.
readsLists('lists', 'boardview-kit', 'calendar-kit', 'ds-words')

/** AG's own selection column (the row checkboxes and the header's select-all). */
const SELECTION_COLUMN = 'ag-Grid-SelectionColumn'
/** The long grid reads its next page this many rows before its end. */
const ENDLESS_AHEAD = 40

export interface ListFrameSelection {
  /** The selected rows' ids (the page owns them: the bulk actions read them). */
  selected: readonly string[]
  onChange: (ids: string[]) => void
  /**
   * The bulk actions, shown in the toolbar in place of the search while rows are selected (they say their reach). Each
   * button carries an icon and its words in the DS `SelectionLabel`: on a narrow card the DS hides the words first.
   */
  actions: ReactNode
  /**
   * B-W2b-13 (the W2a gap Z16:02): the frame adds "Export N" — this view's columns, only the selected rows, through the
   * shared export engine — when the list has an export and the person may export. Off by default (a list keeps its own
   * "Export N" until it opts in).
   */
  exportSelected?: boolean
  // F-CL-103 (customers list plan §1, settle T9): one additive option — drawn after Export N and before Clear (the parties list's
  // More ▾ right of Export, last before ✕). Absent: every other list unchanged.
  /** After Export N, before Clear (and in the phone card list's bar). */
  trailing?: ReactNode
  // F-CL-103 end
  // owr-s2-32 step 1b (look S2-23a; prototype ui.js:196 `bulkBar`, rec.js:256-258 custList: the "4 customers · Most urgent first" bar
  // stays ABOVE the strip) — two additive options; absent: every list exactly as before (the bar IS the strip, "Export N").
  /** true: while rows are ticked the list's own bar stays (count, tools, right) and the strip is a row UNDER it. */
  under?: boolean
  /** true: the frame's Export says the design's one word "Export" (the count stays in its name for a screen reader). */
  exportPlain?: boolean
}

export interface ListFrameProps<T> {
  /** The table's name for assistive technology ("Customers"). */
  label: string
  /** The loaded rows; null while the first read runs. */
  rows: readonly T[] | null
  rowId: (row: T) => string
  columns: ColDef<T>[]
  /** The toolbar's count while nothing is selected ("11 of 132"). */
  count: ReactNode
  /** The search field (left of the toolbar while nothing is selected); `/` focuses it. */
  search?: ReactNode
  /** On a phone: the page's own presses (New, ⋯), in the first line beside the search and Filters. A wider window has them in the page's head. */
  firstActs?: ReactNode
  /** Beside the search: the saved views and filter menus. */
  tools?: ReactNode
  /** The toolbar's right end (the list's ⋯). */
  right?: ReactNode
  /** Multi-select with bulk actions; absent: a read-only list without checkboxes. */
  selection?: ListFrameSelection
  /**
   * A row that may not be selected: the reason in words (shown on its disabled box), or null when it may. The header box
   * and x skip such rows.
   */
  isRowSelectable?: (row: T) => string | null
  /** Live changes waiting behind "N updates · Show" (rows never move under the cursor). */
  updates?: { count: number; onShow: () => void } | null
  /** The footer's "Show N more" (pages of 50 read with a cursor). */
  more?: { label: string; onMore: () => void; held?: string | null } | null
  /** cq fx2 W-14: words in the foot strip, before the keys' ⓘ (the order's rule, the list's notes, what it leaves out). */
  foot?: ReactNode
  /** The list's own keys (`c` new …); the frame adds its own after them. */
  keys?: readonly ListKey[]
  /** `?` and the keys panel's "All shortcuts". */
  onHelp?: () => void
  /** Enter on a row (and the list's own main-cell link): open its record. */
  onOpen?: (row: T) => void
  /** Drawn in place of the grid (a failed read, nothing yet, nothing matching); the toolbar stays. */
  state?: ReactNode
  rowKind?: GridRowKind
  /**
   * Movements only (Owner answer W2 B): ONE long grid of a fixed height that scrolls inside, its header in view, loading
   * the next page by itself as the reader nears the end (no "Show more", no page numbers). Every other list keeps pages
   * of 50.
   */
  endless?: { onNearEnd: () => void; loading: boolean; done: boolean } | null
  /**
   * The list's saved views and export (B-W2a-23; Columns ▾ and Export ▾ in the toolbar): by default the page's own key
   * (its Office address with dots; a second frame on the page `<page>.2`), so every list has them without work; a key
   * of its own (`sales.orders.lines`) for a list that is not its page's; null: none (a short list inside a dialog).
   * Without the Office's list tools (a test, a design case of another screen) there are none either.
   */
  listKey?: string | null
  /** The list's name for an export's file and sheet ("Ordini di vendita"); default the table's label. */
  title?: string
  /** Design cases: the row that has the focus, the keys panel open. */
  focusRow?: number
  keysOpen?: boolean
  /*
   * B-W2b-13 — the W2b list frame (design shell.lists sec:view-modes, sec:grid, sec:toolbar, pop:bulk-edit). Each part is
   * opt-in: a list without the prop keeps its table exactly as before.
   */
  /** Table · Board · Calendar (· Cards with `cards`): the mode is the list's address term (`?mode=`), so a view keeps it. */
  modes?: ListModes<T> | null
  /**
   * The phone card list below 720 px (and the Cards mode): the list's own columns as DS GridCardList cards. ON for every
   * list (B-W2b-18, the W2a gap Z17:02): leave it out for the defaults, give `fields` / `hrefOf` / `sort` to shape the
   * cards, or `null` for a list that must stay a table on a phone.
   */
  cards?: ListCards<T> | null
  /** Inline edit of simple fields (autosaved per cell with its save mark, version-checked; paste a range) and Edit N. */
  edit?: ListEdit<T> | null
  /** Quick filters with "me" and relative days, their words kept in the list's address. */
  quick?: ListQuick | null
  /**
   * N33 (the Owner, 2026-12-17: "Wherever there is a grid … a collapsible filter bar"): the bar above the grid — its fields and what
   * filters now (./filters, `listFilter(SPEC, …)`). With a filter on and no row, the frame says "No rows with these filters" with
   * Clear; a link whose filter this person may not use shows no row and says so. Absent: a short list without a bar.
   */
  filter?: ListFilter | null
  /** Columns a person's rights leave out, listed in Columns ▾ as "Hidden: …" (design sec:grid). */
  withheld?: readonly WithheldColumn[]
  /** F-CL-301: the list's own lines in Customise columns (under the density): what its columns are, why one is not offered. */
  customiseAbout?: ReactNode
  // owr-s2-10b step 1 (O8; prototype rec.js custList): one additive option — false: the frame's own tools (the quick filters, Views ▾ with
  // its saved views and Customise, Export ▾, the mode switch) are not drawn while nothing is selected; a list that keeps them in its own
  // closed "More" passes whether it is open. Absent: every list as before.
  // N33: true on a list in its page's card (`inCard`, else without a toolbar): Views ▾ and Export ▾ at the right of a thin row.
  toolsShown?: boolean
  /** The site's day (YYYY-MM-DD) for the calendar; default today in the site's zone. */
  today?: string
  /** Design cases: the calendar's day open, the bulk edit open at a step with its values. */
  design?: { day?: string | null; bulk?: { values?: Record<string, BulkValue>; review?: boolean } }
  // ── B-TH-225 (threads plan TH-1a: the Orders sheet), each opt-in ──
  /** What Export ▾ says the file holds (whose rows, which view, how many), in the list's words. */
  exportAbout?: ExportAbout | null
  /**
   * A click on a row outside its links, buttons and fields (the rest of the row opens the record, grid-F29); the event says
   * whether ⌘ / Ctrl was held (a new tab). Absent: a click on a row does nothing (Enter opens it, as before).
   */
  onRowClick?: (row: T, event: MouseEvent) => void
  // ── end B-TH-225 ──
  // ── B-TH-057 (threads plan TH-4: Sales › Orders sorts on the server), opt-in ──
  /**
   * A person clicked a column's header sort: the column and the way round it asks (null: the grid's third click, no sort). The
   * page reads the rows again in that order (its columns set `sort` from the address and a comparator that keeps the rows as
   * read, so the grid shows the arrow and never reorders the loaded rows itself). Absent: the grid sorts the loaded rows, as before.
   */
  onSortChanged?: (colId: string | null, direction: 'asc' | 'desc' | null) => void
  // ── end B-TH-057 ──
  // ── B-TH-241 (threads plan TH-4, SHEET-G04, SHEET-G08), each opt-in ──
  /**
   * The record type's custom fields as columns `cf:<code>` (GET /fields in the list's scope; the loaded rows' values while one is
   * in view): hidden until a view shows them, written by Export when shown. A field for one customer shows only on its rows.
   */
  custom?: ListCustom<T> | null
  /**
   * Group rows: a header per group with the list's own figures for the whole group (the server's), its rows under it, "Show more
   * of …", and a grand total pinned under the grid. Never a figure summed from the loaded rows. Absent: no groups, as before.
   */
  groups?: ListGroups<T> | null
  // ── end B-TH-241 ──
  // ── B-TH-243 (threads plan TH-4, ORD-G10; SHEET.brand-view-F01), each opt-in ──
  /** The list's own built-in views on top of Views ▾ (one menu of views; the list's Rows ▾ joins it). */
  builtInViews?: ListBuiltInViews | null
  /** A new saved view's name to start from ("Brand Alpha — tracking" on a customer's sheet). */
  viewName?: string | null
  // ── end B-TH-243 ──
  // ── B-TH-244 (threads plan TH-4: a column that costs a read is read only while shown), opt-in ──
  /** The columns on screen changed (their ids, left to right): a list reads a costly column's data only while it is shown. */
  onShownColumns?: (ids: readonly string[]) => void
  // ── end B-TH-244 ──
  // ── F-SA-279 (11-customer-page §3.7): a list that drives a dock, opt-in ──
  /**
   * The row a dock beside the list shows (`id`, marked by a row class and kept marked while the focus moves on) and the report of
   * the row the KEYS move the focus to (↑ / ↓, j / k): the page decides (the customer page waits 300 ms of rest before it follows).
   * A click is the row click's (`onRowClick`); ⌘↵ opens the row in a new tab (`onOpenNewTab`); on a phone `cardDoor` puts a button
   * on each card that shows the row's conversation. Absent: the list as before.
   */
  active?: ListActive<T> | null
  // ── end F-SA-279 ──
  // ── owb-pd-wf1 (Products walk W7, prototype prod.js prodList: the table straight under the card's chip rows), opt-in ──
  /**
   * The grid straight in the page's own card: no frame of its own, and no toolbar while nothing is ticked — no count, search or
   * tools are drawn (the card's head has the count); ticked rows bring the bulk actions in its place, waiting live changes their
   * "N updates · Show". The footer only for "Show N more" or `foot`: the keys are the page's (its card head's ⓘ). The table only (a
   * phone's cards keep their bar). Absent: every list as before.
   */
  inCard?: boolean
  // ── end owb-pd-wf1 ──
  // ── owr-s2-10c step 1 (O8, O10a; prototype rec.js custList / ordersGrid `tr.strip`, v2.css `.sheet thead tr.strip th`), opt-in ──
  /**
   * The design's column-GROUP header row over the column names (CUSTOMER · NEEDS US · WORK · TALK): each group's words in small
   * capitals on its DS group tone, over the columns it names. Drawn in the grid's header only — saved views, Customise, export, the
   * phone cards and the bulk edit keep the flat columns. A column no group names gets an empty cell above it; a column moved out of
   * its group splits the strip there. Absent (or empty): the grid's ONE header row, every list exactly as before.
   */
  columnGroups?: readonly ListColumnGroup[] | null
  // ── end owr-s2-10c ──
  // ── vid-8 (Users: "Who" Office → Floor broke the page), opt-in ──
  /**
   * The kind of rows the grid holds, for a list that draws rows of another kind in the same place (Users: office people ⇄ floor
   * workers). A new kind starts a new grid: a grid kept takes the new rows before the new columns, so it drew one kind's rows with
   * the other kind's columns (a cell reading a field the row lacks threw, and the page broke). The toolbar stays mounted, and the
   * focus on its switch with it. Absent: one grid for the list's life, as before.
   */
  gridKey?: string
  // ── end vid-8 ──
  /** Each row holds boxes that can be changed at once, and nobody fills in the whole list: Tab walks one row and then leaves the list (lib/one-stop). */
  tabInRow?: boolean
}

/** owr-s2-10c: one group of the column-group header row (see ListFrameProps.columnGroups). */
export interface ListColumnGroup {
  /** A stable name for the group. */
  readonly id: string
  /** The strip's words ("Customer", "Needs us"); the CSS draws them in capitals. */
  readonly label: string
  /** One of the DS group tones (`--nds-grid-tone-<tone>-*`, light and dark). */
  readonly tone: 'slate' | 'blue' | 'emerald' | 'yellow' | 'orange' | 'red' | 'violet' | 'pink' | 'cyan' | 'purple'
  /** The ids of the columns under it (their `colId`, else their `field`). */
  readonly columns: readonly string[]
}

const columnIdOf = <T,>(column: ColDef<T>): string => column.colId ?? (typeof column.field === 'string' ? column.field : '')

/**
 * owr-s2-10c (pure): the grid's column defs with the column-group header row — each run of adjacent shown columns of one group under
 * ONE group def (its words, its tone's classes and `fw-list-group`), every other column as it was (AG pads its group cell). A hidden
 * column rides with the run it sits in (it draws nothing, so it never splits a group). No groups: the SAME array, untouched.
 */
export function withColumnGroups<T>(columns: ColDef<T>[], groups: readonly ListColumnGroup[] | null | undefined): Array<ColDef<T> | ColGroupDef<T>> {
  if (!groups || groups.length === 0) return columns
  const groupOf = new Map<string, ListColumnGroup>()
  for (const group of groups) for (const id of group.columns) groupOf.set(id, group)
  const runs: { group: ListColumnGroup | null; children: ColDef<T>[] }[] = []
  for (const column of columns) {
    const last = runs.length > 0 ? runs[runs.length - 1] : undefined
    const group = groupOf.get(columnIdOf(column)) ?? null
    if (last && (column.hide === true || last.group === group)) last.children.push(column)
    else runs.push({ group, children: [column] })
  }
  return runs.flatMap((run, index): Array<ColDef<T> | ColGroupDef<T>> =>
    run.group ? [{ groupId: `${run.group.id}.${index}`, headerName: run.group.label, headerClass: [...groupToneClasses(run.group.tone, false), 'fw-list-group'], children: run.children }] : run.children,
  )
}

/** F-SA-279: what a list that drives a dock tells the frame (see ListFrameProps.active). */
export interface ListActive<T> {
  /** The row the dock shows now (null: none, the dock shows the page's own conversation). */
  readonly id: string | null
  /** The keys moved the focus to this row. */
  readonly onFocusRow: (row: T) => void
  /** ⌘↵ on a row: its record in a new tab. */
  readonly onOpenNewTab?: (row: T) => void
  /** On a phone's card: a button (its words) on the card's column `column` that shows the row's conversation. */
  readonly cardDoor?: { readonly column: string; readonly label: string; readonly onOpen: (row: T) => void } | null
}

/** Today at the company of the page (YYYY-MM-DD). */
const todayInZone = (): string => pageDayOf(new Date())

/** The DS toast, or nothing when no provider is mounted. */
function useReceipt(): (message: string, tone?: 'success' | 'danger') => void {
  let api: ReturnType<typeof useToast> | null = null
  try {
    api = useToast()
  } catch {
    api = null
  }
  return (message, tone = 'success') => api?.toast(message, tone)
}

/**
 * The ONE list frame of the Office (Owner rule 2026-10-29; design 00 §2.1): the DS grid (NexusGrid in a GridCard; its columns share the card's room, lib/grid-fit), a
 * toolbar that shows the count, the search and the list's menus — and, while rows are selected, the bulk actions in
 * their place (GridToolbar ⇄ GridSelectionActions, as Commerce's grids do) — a select-all checkbox in the header (the
 * DS LoadedRowsSelectionHeader: mixed while some loaded rows are selected), shift-click for a range, and a footer with
 * "Show N more" and the information icon that holds the keys (never key hints above the table). Keys: `/` search,
 * j / k (and the arrows) between rows, Enter opens, x selects the focused row, Space too, `?` the full list.
 * The page owns the rows and the selection; the frame draws them and reports what the person did.
 */
export function ListFrame<T>(props: ListFrameProps<T>) {
  return (
    <WithMessages namespaces={['lists', ...MODE_NAMESPACES]}>
      <Frame {...props} />
      <FirstDraw />
    </WithMessages>
  )
}

function Frame<T>({ label, rows, rowId: ownRowId, columns: ownColumns, count, search, firstActs, tools, right, selection, isRowSelectable, updates, more, foot /* cq fx2 W-14 */, keys, onHelp, onOpen, state: ownState, rowKind = 'two-line', endless, listKey, title, focusRow, keysOpen, modes, cards, edit, quick, withheld, today, design, exportAbout, onRowClick, onSortChanged, custom, groups, builtInViews, viewName, onShownColumns, active /* F-SA-279 */, customiseAbout /* F-CL-301 */, toolsShown /* owr-s2-10b */, inCard /* owb-pd-wf1 */, columnGroups /* owr-s2-10c */, filter /* N33 */, gridKey /* vid-8 */, tabInRow = false }: ListFrameProps<T>) {
  const t = useT('lists')
  const locale = useLocale()
  const ds = useDsLabels()
  const modeWords = useModeWords()
  const receipt = useReceipt()
  const phone = useListAsCards()
  const frameRef = useRef<HTMLDivElement>(null)
  // N33: a filter this person may not use never shows a wider list; no row under the filters is said with Clear.
  const filterHost = useListFilterHost()
  const barOf = filterHost ? filter : null
  const refusedFilter = !!barOf && !!filterHost && unusable(readFilter(barOf, filterHost.can)) > 0
  const state = barOf && (refusedFilter || (!ownState && barOf.term !== '' && rows?.length === 0)) ? <NoRowsWithFilters filter={barOf} refused={refusedFilter} /> : ownState
  const bar = barOf && !barOf.drawn ? <ListFilterBar filter={barOf} /> : null
  // B-TH-241: one row id for the frame's own work (a list passes a new function each render).
  const rowIdRef = useRef(ownRowId)
  rowIdRef.current = ownRowId
  const rowId = useCallback((row: T) => rowIdRef.current(row), [])
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  // B-TH-241: the custom columns (hidden until a view shows them) after the list's own, before its trailing ⋯.
  const toolsTransport = useListToolsTransport()
  const [customWanted, setCustomWanted] = useState(false)
  const customValues = useCustomValues(custom, toolsTransport, rows, rowId, customWanted && !state)
  const customColumns = useCustomFields(custom, toolsTransport, customValues.values, customValues.reading, rowId, locale, t)
  // The parts of the page's own cells stay, before anything is put around them: so the cards of a phone and the columns that are typed in keep their buttons too.
  const stillColumns = useStillCells<T>(ownColumns) as ColDef<T>[]
  const columns = useMemo(() => withCustomColumns(stillColumns, customColumns.columns), [stillColumns, customColumns.columns])
  // Saved views and export: the layout on screen is applied to the columns the grid draws.
  const listTools = useListTools({ frame: frameRef, listKey, columns, title: title ?? label })
  useEffect(() => setCustomWanted(shownCustomIds(listTools.columns as never).length > 0), [listTools.columns])
  // B-TH-244: the columns on screen, told to a list that asks (once per change of what is shown).
  const shownRef = useRef(onShownColumns)
  shownRef.current = onShownColumns
  const shownKey = listTools.columns.filter((column) => !column.hide).map((column) => column.colId ?? (typeof column.field === 'string' ? column.field : '')).join('|')
  useEffect(() => shownRef.current?.(shownKey === '' ? [] : shownKey.split('|')), [shownKey])
  const apiRef = useRef<GridApi<T> | null>(null)
  // ---- cq fx5 W-15: the row the keys stand on (its id and column, kept by the frame: a redraw of the rows clears the grid's own), and
  // whether the list held the focus last (a focus that moved into the dock, a window or a field is never taken back).
  const keysAt = useRef<{ readonly id: string; readonly colId: string | null } | null>(null)
  const gridOwns = useRef(false)
  const restoring = useRef(false)
  // ---- end cq fx5 W-15
  const [ready, setReady] = useState(false)
  // ── B-TH-245 (threads plan TH-4, SHEET-G09): the custom values edit in their cells beside the list's own fields (one bulk target) ──
  const customFields = customColumns.fields
  const customEdit = custom?.edit
  const partyOfRef = useRef(custom?.partyOf)
  partyOfRef.current = custom?.partyOf
  const valuesRef = useRef(customValues.values)
  valuesRef.current = customValues.values
  const putValues = customValues.put
  const editWithCustom = useMemo<ListEdit<T> | null | undefined>(() => {
    if (!edit || !customEdit || !customFields || customFields.length === 0) return edit
    const fields: Record<string, ListEditField<T>> = {}
    for (const field of customFields) {
      const spec = editFieldOf<T>(
        field,
        {
          valueOf: (row) => cellValueOf(field, valuesRef.current.get(rowId(row))?.[field.code]),
          ...(partyOfRef.current ? { partyOf: (row: T) => partyOfRef.current?.(row) ?? null } : {}),
          ...(customEdit.held ? { held: customEdit.held } : {}),
          label: fieldLabel(field, locale),
          words: { notThisCustomer: t('custom.notThisCustomer'), yes: t('custom.yes'), no: t('custom.no') },
        },
        locale,
      )
      if (spec) fields[field.columnId] = spec
    }
    return {
      ...edit,
      fields: { ...edit.fields, ...fields },
      // A saved cell's custom values go on the row in the frame; the list keeps its own fields and the row's new version.
      onSaved: (savedId, after, version) => {
        putValues(savedId, customFields, after)
        edit.onSaved(savedId, after, version)
      },
    }
  }, [edit, customEdit, customFields, rowId, locale, t, putValues])
  // ── end B-TH-245 ──
  // B-W2b-13: inline edit (the cells save through the list's bulk target), the modes, the bulk edit.
  const inline = useInlineEdit<T>({ edit: editWithCustom ?? undefined, transport: listTools.transport, listKey: listTools.listKey, rowId, api: () => apiRef.current, t, markLabels: ds.cellSaveMark })
  const typedColumns = useMemo(() => inline.columns(listTools.columns), [inline.columns, listTools.columns])
  // What is typed in a cell never goes over what somebody else wrote there meanwhile without a word (./theirs.tsx).
  const { columns: gridColumns, asks } = useTheirsInGrid<T>(typedColumns)
  // owr-s2-10c step 1: the column-group header row, only for a list that names its groups (none: the same columns, untouched); keyed on
  // the groups' content, so a page's new array of the same groups keeps the defs.
  const groupsKey = columnGroups && columnGroups.length > 0 ? JSON.stringify(columnGroups) : ''
  const drawnColumns = useMemo(() => withColumnGroups(gridColumns, columnGroups), [gridColumns, groupsKey])
  // B-W2b-18: the phone card list is on unless the list says `cards={null}`.
  const cardsOn = cards !== null
  const offered = offeredModes(modes, cardsOn)
  const mode = modes && offered.includes(modes.mode) ? modes.mode : 'table'
  const asCards = cardsOn && (mode === 'cards' || (phone && mode === 'table'))
  const [bulkOpen, setBulkOpen] = useState(!!design?.bulk)
  // A card's ⋯: the list's trailing column pinned at the right (its row menu) is the card's actions unless the list says.
  const cardFields = useMemo(() => {
    const last = listTools.columns[listTools.columns.length - 1]
    const id = last ? (last.colId ?? (typeof last.field === 'string' ? last.field : null)) : null
    // F-SA-279: on a phone each card's door to the row's conversation, on the column the list names.
    const door = active?.cardDoor ?? null
    const doorField = door ? { [door.column]: { role: 'aside' as const, draw: (row: T) => <CardDoor label={door.label} onOpen={() => door.onOpen(row)} /> } } : {}
    return { ...(last && id && last.pinned === 'right' ? { [id]: { role: 'actions' as const } } : {}), ...(cards?.fields ?? {}), ...doorField }
  }, [listTools.columns, cards?.fields, active?.cardDoor])
  const selected = useMemo(() => selection?.selected ?? [], [selection?.selected])
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const onChangeRef = useRef(selection?.onChange)
  onChangeRef.current = selection?.onChange

  // The page's selection → the grid's ticks (only the rows that differ; the grid's own event then matches and is ignored).
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed() || !selection) return
    const want = new Set(selected)
    const on: IRowNode<T>[] = []
    const off: IRowNode<T>[] = []
    api.forEachNode((node) => {
      if (!node.data || isGroupMarker(node.data)) return // B-TH-241: a group's line is no row of the list
      const should = want.has(rowId(node.data))
      if (should !== node.isSelected()) (should ? on : off).push(node)
    })
    if (on.length) api.setNodesSelected({ nodes: on, newValue: true })
    if (off.length) api.setNodesSelected({ nodes: off, newValue: false })
  }, [selected, rows, ready, rowId, selection])

  // The grid's ticks (a box, shift-click range, the header, Space) → the page.
  const onSelectionChanged = useCallback(
    (event: { api: GridApi<T> }) => {
      const ids = event.api.getSelectedNodes().flatMap((node) => (node.data && !isGroupMarker(node.data) ? [rowId(node.data)] : []))
      if (!sameIds(ids, selectedRef.current)) onChangeRef.current?.(ids)
    },
    [rowId],
  )

  const onGridReady = useCallback((event: GridReadyEvent<T>) => {
    apiRef.current = event.api
    setReady(true)
  }, [])

  const firstColumn = useCallback((api: GridApi<T>) => api.getAllDisplayedColumns().find((column) => column.getColId() !== SELECTION_COLUMN) ?? null, [])
  const focusRowAt = useCallback(
    (index: number) => {
      const api = apiRef.current
      if (!api || api.isDestroyed()) return
      const column = api.getFocusedCell()?.column ?? firstColumn(api)
      if (!column) return
      api.ensureIndexVisible(index)
      api.setFocusedCell(index, column)
    },
    [firstColumn],
  )

  // A design case's focused row.
  useEffect(() => {
    if (ready && focusRow !== undefined && rows && rows.length > focusRow) focusRowAt(focusRow)
  }, [ready, focusRow, rows, focusRowAt])

  // The list's keys, while the focus is on the page (not typing, not in a menu or a dialog).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isListKey(event, event.target as HTMLElement | null)) return
      // Two frames on one page: only the one with the focus (else the first) answers the keys.
      const frames = Array.from(document.querySelectorAll('.fw-list'))
      const own = frameRef.current ? frames.indexOf(frameRef.current) : -1
      const holding = frames.findIndex((frame) => frame.contains(document.activeElement))
      if (own < 0 || !ownsKeys(own, holding < 0 ? null : holding)) return
      const api = apiRef.current
      const count = api && !api.isDestroyed() ? api.getDisplayedRowCount() : 0
      // cq fx5 W-15: the grid's focused cell, else the row the keys stood on before a redraw cleared it (j walks on from the picked row).
      const kept = keysAt.current && api && !api.isDestroyed() ? (api.getRowNode(keysAt.current.id)?.rowIndex ?? null) : null
      const focused = api && !api.isDestroyed() ? (api.getFocusedCell()?.rowIndex ?? kept) : null
      if (event.key === '/') {
        const field = frameRef.current?.querySelector<HTMLInputElement>('.nds-toolbar input[type="search"], .nds-toolbar input')
        if (!field) return
        event.preventDefault()
        field.focus()
      } else if (event.key === '?' && onHelp) {
        event.preventDefault()
        onHelp()
      } else if ((event.key === 'j' || event.key === 'k') && count > 0) {
        event.preventDefault()
        const next = nextRowIndex(focused, event.key === 'j' ? 1 : -1, count)
        if (next !== null) focusRowAt(next)
      } else if (event.key === 'x' && selection && api && focused !== null) {
        const node = api.getDisplayedRowAtIndex(focused)
        if (!node?.data || isGroupMarker(node.data) || (isRowSelectable && isRowSelectable(node.data) !== null)) return
        event.preventDefault()
        selection.onChange(toggleId(selectedRef.current, rowId(node.data)))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusRowAt, isRowSelectable, onHelp, rowId, selection])

  // ── F-SA-279: the row a dock shows (marked), the rows the keys move to (reported), ⌘↵ a new tab ──
  const activeRef = useRef(active)
  activeRef.current = active
  const activeId = active ? active.id : undefined
  const rowClassRules = useMemo(
    () => (activeId === undefined ? undefined : { [ACTIVE_ROW_CLASS]: (params: { data?: T }) => activeId !== null && !!params.data && !isGroupMarker(params.data) && rowId(params.data) === activeId }),
    [activeId, rowId],
  )
  const pointerAt = useRef(0)
  const onCellFocused = useCallback(
    (event: { rowIndex: number | null; rowPinned?: string | null; column?: { getColId(): string } | string | null }) => {
      const wants = activeRef.current
      const api = apiRef.current
      if (!wants || !api || api.isDestroyed()) return
      // cq fx5 W-15: every focused row is kept (a click's too), so the focus can come back to it after the dock re-draws the rows.
      const at = event.rowIndex !== null && event.rowIndex >= 0 && !event.rowPinned ? api.getDisplayedRowAtIndex(event.rowIndex) : null
      if (at?.data && !isGroupMarker(at.data)) keysAt.current = { id: rowId(at.data), colId: typeof event.column === 'string' ? event.column : (event.column?.getColId() ?? null) }
      if (restoring.current) return // the frame put the focus back on the row the page already shows: nothing to report
      if (!focusReported({ rowIndex: event.rowIndex, pinned: event.rowPinned, sincePointer: Date.now() - pointerAt.current })) return
      const node = api.getDisplayedRowAtIndex(event.rowIndex as number)
      if (!node?.data || isGroupMarker(node.data)) return
      wants.onFocusRow(node.data)
    },
    [rowId],
  )
  // ── end F-SA-279 ──

  // Enter on a row opens it (not on its checkbox: Space ticks there; not on a cell that edits: Enter edits it).
  const onCellKeyDown = useCallback(
    (event: { data?: T; event?: Event | null; column?: { getColId(): string } }) => {
      const key = (event.event as KeyboardEvent | null | undefined)?.key
      const colId = event.column?.getColId()
      if (key !== 'Enter' || !event.data || colId === SELECTION_COLUMN) return
      // Enter ON a button of the row (its ⋯, after Esc closed the menu) is that button's, never the row's.
      if (onOwnControl(event.event?.target as HTMLElement | null | undefined)) return
      // F-SA-279: ⌘↵ opens the row in a new tab (a list that drives a dock).
      const pressed = event.event as KeyboardEvent | null | undefined
      if (pressed && isNewTabKey(pressed) && activeRef.current?.onOpenNewTab && !isGroupMarker(event.data)) {
        pressed.preventDefault()
        activeRef.current.onOpenNewTab(event.data)
        return
      }
      // B-TH-241: Enter on a group's header folds or opens it; on its "Show more" reads more.
      if (isGroupMarker(event.data)) {
        const marker = event.data as GroupMarker
        if (marker.fwGroup === 'header') groupsRef.current?.onToggle(marker.key)
        else if (marker.fwGroup === 'more') groupsRef.current?.groups.find((group) => group.key === marker.key)?.more?.onMore()
        return
      }
      if (colId && inline.editableFor(event.data, colId)) return
      onOpen?.(event.data)
    },
    [onOpen, inline],
  )

  // B-TH-241: a group's line has an id of its own (never one of the list's).
  const getRowId = useCallback((params: { data: T }) => (isGroupMarker(params.data) ? markerId(params.data) : rowId(params.data)), [rowId])

  // B-TH-245: the row click reads the cells that edit (they keep their own click).
  const inlineRef = useRef(inline)
  inlineRef.current = inline
  // ── B-TH-245 (cp-fx13, walk L1): while the cells edit (the tools are mounted) the grid is a spreadsheet, so the DS's reading keys
  // are off; a cell that does not edit (the row's ⋯, a door) gets them back: Enter / Space press its button, Esc back to the cell ──
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null)
  usePlainCellKeys<T>(gridEl, { api: () => apiRef.current, edits: (row, colId) => isGroupMarker(row) || inlineRef.current.editableFor(row, colId) })
  // ── end B-TH-245 (cp-fx13) ──
  // B-TH-225: the rest of the row opens the record; a link, a button, a box or a field in the cell keeps its own click.
  const rowClickRef = useRef(onRowClick)
  rowClickRef.current = onRowClick
  const onRowClicked = useCallback((event: { data?: T; event?: Event | null; rowIndex?: number | null }) => {
    const click = event.event as MouseEvent | null | undefined
    const target = click?.target as HTMLElement | null | undefined
    if (!event.data || !click || !rowClickRef.current || isGroupMarker(event.data)) return
    if (onOwnControl(target)) return
    // B-TH-245 (one rule: door = link, editable cell = its editor, the rest of the row = the record): a click on a cell that edits stays.
    // End check: the double click that opens a cell's editor reaches here after the editor replaced the clicked element — a cell
    // editing keeps the click, and a clicked element no longer on the page is read as the grid's focused cell.
    const api = apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null
    if (api && api.getEditingCells().length > 0) return
    const cellCol = clickedColumn(target, api?.getFocusedCell()?.column.getColId() ?? null)
    if (cellCol && inlineRef.current?.editableFor(event.data, cellCol)) return
    rowClickRef.current(event.data, click)
  }, [])

  // ---- cq fx5 W-15 (walk: after a pick the focus fell to the page body, the first j went to row 0, ↓ was dead): the dock follows a
  // pick or the keys by re-drawing the rows (the marked row), which throws the focused cell away AFTER the click — fx2's one tick
  // came too early. Now: once the docked row changes, the focus goes back to the row the keys stood on, a few times while the rows
  // settle — only while the list held the focus last and the focus fell to the page body (a window, the dock or a field keeps it).
  useEffect(() => {
    if (!gridEl) return
    const onFocusIn = (event: FocusEvent) => {
      gridOwns.current = gridEl.contains(event.target as Node | null)
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [gridEl])
  useEffect(() => {
    if (activeId === undefined) return
    const back = () => {
      const api = apiRef.current
      const at = keysAt.current
      if (!api || api.isDestroyed() || !at || !gridOwns.current) return
      const now = document.activeElement
      if (now && now !== document.body && now.isConnected) return
      const index = api.getRowNode(at.id)?.rowIndex
      if (index === null || index === undefined) return
      const column = (at.colId ? api.getColumn(at.colId) : null) ?? firstColumn(api)
      if (!column) return
      restoring.current = true
      try {
        api.setFocusedCell(index, column)
      } finally {
        restoring.current = false
      }
    }
    const timers = [0, 80, 240, 600].map((ms) => window.setTimeout(back, ms))
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [activeId, gridEl, firstColumn])
  // ---- end cq fx5 W-15

  // B-TH-057: a person's header click (never the page's own `sort` from the address) reaches the page.
  const sortRef = useRef(onSortChanged)
  sortRef.current = onSortChanged
  const onGridSortChanged = useCallback((event: { source?: string; api: GridApi<T> }) => {
    if (!sortRef.current || event.source !== 'uiColumnSorted') return
    const sorted = event.api.getColumnState().find((column) => column.sort === 'asc' || column.sort === 'desc')
    sortRef.current(sorted?.colId ?? null, (sorted?.sort as 'asc' | 'desc' | undefined) ?? null)
  }, [])

  // The long grid asks for its next page when the last rows come into view (once per page: `loading` holds it).
  const endlessRef = useRef(endless)
  endlessRef.current = endless
  const onBodyScroll = useCallback(() => {
    const api = apiRef.current
    const wants = endlessRef.current
    if (!api || api.isDestroyed() || !wants || wants.loading || wants.done) return
    if (api.getLastDisplayedRowIndex() >= api.getDisplayedRowCount() - ENDLESS_AHEAD) wants.onNearEnd()
  }, [])
  const rowSelection = useMemo(
    () =>
      selection
        ? ({
            mode: 'multiRow',
            checkboxes: true,
            headerCheckbox: false,
            enableClickSelection: false,
            ...(isRowSelectable || groups ? { isRowSelectable: (node: IRowNode<T>) => !node.data || (!isGroupMarker(node.data) && (!isRowSelectable || isRowSelectable(node.data) === null)) } : {}),
          } as const)
        : undefined,
    [selection, isRowSelectable, !!groups],
  )
  const selectionColumnDef = useMemo(
    () => ({
      width: gridGeometry.selectColW,
      maxWidth: gridGeometry.selectColW,
      resizable: false,
      headerComponent: LoadedRowsSelectionHeader,
      headerName: t('selectAll'),
      // A row that may not be selected says why on its disabled box.
      ...(isRowSelectable ? { tooltipValueGetter: (params: { data?: T }) => (params.data && !isGroupMarker(params.data) ? isRowSelectable(params.data) : null) } : {}),
    }),
    [t, isRowSelectable],
  )

  const picked = selection ? selected.length : 0
  const exportsOn = !!listTools.answer?.exports && !!listTools.answer?.can.export
  const pickedRows = useMemo(() => (rows ?? []).filter((row) => selected.includes(rowId(row))), [rows, selected, rowId])
  const frameActions =
    selection ? (
      <>
        {selection.actions}
        {edit?.bulk && (
          <BulkEditButton
            count={picked}
            noun={edit.bulk.noun}
            held={edit.held ?? (!listTools.transport ? t('bulk.heldNoTools') : null)}
            t={t}
            onOpen={() => setBulkOpen(true)}
          />
        )}
        {selection.exportSelected && exportsOn && listTools.transport && listTools.listKey && (
          <ExportSelected ids={selected} columns={listTools.columns} formats={listTools.answer!.exports!.formats} transport={listTools.transport} listKey={listTools.listKey} title={listTools.title} t={t} onReceipt={receipt} {...(selection.exportPlain ? { plain: true } : {}) /* owr-s2-32 step 1b */} />
        )}
        {selection.trailing /* F-CL-103 */}
      </>
    ) : null
  const frameTools = toolsShown === false ? null : (
    <>
      {quick && quick.filters.length > 0 && <QuickMenu quick={quick} t={t} />}
      {listTools.awaited && <ListToolsPlace builtIns={builtInViews} />}
      {listTools.transport && <ListToolsBar state={listTools} withheld={withheld} about={exportAbout} builtIns={builtInViews} suggested={viewName} /* B-TH-243 */ customise={customiseAbout} /* F-CL-301 */ />}
      {modes && <ModeSwitch modes={offered} mode={mode} onMode={modes.onMode} t={t} />}
    </>
  )
  const saveStatus =
    inline.active && inline.status.kind !== 'idle' ? (
      <SaveStatus state={inline.status} size="sm" {...(inline.retryable ? { onRetry: inline.retry } : {})} formatTime={(iso) => formatTime(iso, { locale })} labels={ds.saveStatus} />
    ) : null
  // owb-pd-wf1: in the page's own card the bar shows only while it has something to say (ticked rows, live changes, a cell's save).
  const bare = !!inCard
  // owr-s2-23 (S4's look row SP-2; prototype ui.js:196 `bulkBar` — "one way for every grid" — and v2.css:841 `.bulkbar` / `.bulkn`):
  // while rows are ticked the toolbar IS the design's selection strip, on every list: tinted (list-frame.css `.fw-list-strip`), "✓✓ n
  // selected" in bold primary, the acts, then "× Clear" at the right end (its name keeps the whole words "Clear selection").
  const strip = picked > 0 && !!selection
  // owr-s2-32 step 1b: a list that asks for it keeps its bar while rows are ticked, the strip a row under it (`selection.under`).
  const under = strip && selection?.under === true
  const barIsStrip = strip && !under
  const stripCount = (
    <span className="fw-list-strip">
      <CheckCheck size={15} aria-hidden />
      {t('selected', { count: picked })}
    </span>
  )
  const stripClear = (
    <Button size="sm" variant="link" onClick={() => selection?.onChange([])} aria-label={t('clear')}>
      <X size={13} aria-hidden /> {t('clearShort')}
    </Button>
  )
  const cardTools = bare && toolsShown === true && (!!listTools.transport || listTools.awaited) // N33
  const barSays = picked > 0 || (!!updates && updates.count > 0) || saveStatus !== null || right != null || cardTools
  // Straight into the card (no wrapper): the DS toolbar's wrap rules match only `.nds-grid-card > .nds-toolbar`, so a
  // phone's card takes a second line instead of pushing tools past its clipped edge.
  const toolbar = bare && !barSays ? undefined : (
    <GridToolbar
      wrap
      count={barIsStrip ? stripCount : bare ? null : rows === null && count != null ? <span className="fw-list-count-comes">{count}</span> : count}
      right={
        <>
          {saveStatus}
          {updates && updates.count > 0 && (
            <Button size="sm" variant="tonal" onClick={updates.onShow}>
              {t('updates', { count: updates.count })}
            </Button>
          )}
          {right}
          {cardTools && !barIsStrip && frameTools /* N33 */}
          {barIsStrip && stripClear}
        </>
      }
    >
      {barIsStrip ? (
        <GridSelectionActions>{frameActions}</GridSelectionActions>
      ) : bare ? null : (
        <>
          {search && <GridSearchSlot>{search}</GridSearchSlot>}
          {tools}
          {frameTools}
        </>
      )}
    </GridToolbar>
  )
  // owr-s2-32 step 1b: the strip as its own row under the kept bar — "✓✓ n selected", the acts, "× Clear" (the same parts as above).
  const stripRow = under ? (
    <GridToolbar wrap count={stripCount} right={stripClear}>
      <GridSelectionActions>{frameActions}</GridSelectionActions>
    </GridToolbar>
  ) : null
  const footer = bare ? (
    more || foot ? (
      <GridFooterStrip>
        {more && (
          <Button size="sm" onClick={more.onMore} heldReason={more.held ?? null}>
            {more.label}
          </Button>
        )}
        {foot && <span className="fw-list-foot">{foot}</span>}
      </GridFooterStrip>
    ) : undefined
  ) : (
    <GridFooterStrip>
      {more && (
        <Button size="sm" onClick={more.onMore} heldReason={more.held ?? null}>
          {more.label}
        </Button>
      )}
      {foot && <span className="fw-list-foot">{foot}</span>}
      <GridFooterSpacer />
      <ListKeysInfo keys={listKeys([...(active?.onOpenNewTab ? ACTIVE_KEYS : []) /* F-SA-279 */, ...(keys ?? []), ...(inline.active ? EDIT_KEYS : [])], !!selection)} onHelp={onHelp} open={keysOpen} />
    </GridFooterStrip>
  )

  // ── B-TH-241: group rows (only when the list asks, in the table) ──
  const groupedOn = !!groups && rows !== null && !state && mode === 'table'
  const grouped = useMemo(() => (groupedOn && groups && rows ? groupedRows(rows, groups) : null), [groupedOn, groups, rows])
  const isGroupLine = useCallback((params: { rowNode: IRowNode<T> }) => isGroupMarker(params.rowNode.data), [])
  const GroupCell = useCallback(
    (params: { data?: unknown }) => {
      const marker = params.data
      const current = groupsRef.current
      if (!isGroupMarker(marker) || !current) return null
      return <GroupLine marker={marker} group={current.groups.find((group) => group.key === marker.key)} folded={current.collapsed.includes(marker.key)} onToggle={current.onToggle} t={t} />
    },
    [t],
  )
  const groupTotal = groupedOn && groups?.total ? <div className="fw-list-total">{groups.total}</div> : null
  // ── end B-TH-241 ──

  let body: ReactNode
  if (state) body = <div className="fw-list-state">{state}</div>
  else if (rows === null)
    body = (
      <div className="fw-list-state" aria-busy="true">
        <p className="fw-list-loading" role="status">
          <Spinner size={14} /> {t('loading')}
        </p>
        <div className="fw-list-skeleton">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} height={22} />
          ))}
        </div>
      </div>
    )
  else if (mode === 'board' && modes?.board) {
    body = <BoardMode label={label} rows={rows} rowId={rowId} columns={listTools.columns} board={modes.board} hrefOf={cards?.hrefOf} onOpen={onOpen} words={modeWords.board} locale={locale} />
  } else if (mode === 'calendar' && modes?.calendar) {
    const first = listTools.columns.find((column) => !column.hide && (column.colId ?? column.field) !== SELECTION_COLUMN)
    body = (
      <CalendarMode
        label={label}
        rows={rows}
        rowId={rowId}
        nameOf={(row) => (first ? columnText(first, row) : '') || (edit ? edit.labelOf(row) : rowId(row))}
        calendar={modes.calendar}
        today={today ?? todayInZone()}
        hrefOf={cards?.hrefOf}
        onOpen={onOpen}
        edit={inline.active ? inline : null}
        words={modeWords.calendar}
        dateWords={ds.dateField}
        locale={locale}
        t={t}
        day={design?.day ?? null}
      />
    )
  } else {
    // B-TH-241: a grouped list's grid holds each group's header, its rows, its "Show more" or reading line.
    const gridRows = grouped ?? rows
    // The long grid keeps its fixed height only while it has more than one page or more to read: a short, complete ledger
    // is as tall as its rows, like every list (no empty band).
    const long = !!endless && !(endless.done && rows.length <= FIT_ROWS)
    const layout = long ? { domLayout: 'normal' as const, fit: false } : gridLayout(gridRows.length)
    body = (
      <div
        ref={setGridEl /* B-TH-245 (cp-fx13): the grid whose cells that do not edit get their keys back */}
        className={long ? 'fw-list-grid endless' : layout.fit ? 'fw-list-grid fit' : 'fw-list-grid'}
        role="region"
        aria-label={label}
        // Until its first rows are drawn a short list has their room (list-frame.css): the table grows by its rows, and what stands under it would jump.
        {...(layout.fit ? { style: { '--fw-first-rows': gridRows.length } as CSSProperties } : {})}
        // F-SA-279: a pointer press in the grid: the focus it moves is the click's, never reported as the keys'.
        {...(active ? { onPointerDownCapture: () => (pointerAt.current = Date.now()) } : {})}
      >
        <FitGrid<T>
          key={gridKey /* vid-8: a new kind of rows, a new grid */}
          domLayout={layout.domLayout}
          {...(long ? { onBodyScroll, onModelUpdated: onBodyScroll } : {})}
          rows={rowKind}
          tabInRow={tabInRow}
          rowData={gridRows as T[]}
          columnDefs={drawnColumns /* owr-s2-10c: gridColumns, with the column-group row when the list names groups */}
          {...(listTools.layout.density ? { density: listTools.layout.density } : {})}
          getRowId={getRowId}
          onGridReady={onGridReady}
          rowSelection={rowSelection}
          selectionColumnDef={selection ? selectionColumnDef : undefined}
          onSelectionChanged={onSelectionChanged}
          onCellKeyDown={onCellKeyDown}
          {...(onRowClick ? { onRowClicked } : {}) /* B-TH-225 */}
          {...(onSortChanged ? { onSortChanged: onGridSortChanged } : {}) /* B-TH-057 */}
          {...(grouped ? { isFullWidthRow: isGroupLine, fullWidthCellRenderer: GroupCell } : {}) /* B-TH-241 */}
          {...(active ? { rowClassRules, onCellFocused } : {}) /* F-SA-279 */}
          suppressCellFocus={false}
          {...(inline.active ? { readOnlyEdit: true, onCellEditRequest: (event: EditRequest<T> & Parameters<typeof inline.onCellEditRequest>[0]) => void (asks(event) || inline.onCellEditRequest(event)), cellSelection: true } : {})}
        />
      </div>
    )
  }

  const chips = quick ? <QuickChips quick={quick} t={t} /> : null
  const bulk =
    bulkOpen && editWithCustom?.bulk && listTools.transport && listTools.listKey ? (
      <BulkEditFlow<T>
        rows={pickedRows}
        rowId={rowId}
        edit={editWithCustom /* B-TH-245: Edit N offers the custom values too */}
        columns={listTools.columns}
        transport={listTools.transport}
        listKey={listTools.listKey}
        locale={locale}
        t={t}
        words={{ review: ds.review, doneVerb: ds.reviewDoneVerb, modal: ds.modal, dateField: ds.dateField }}
        onClose={() => setBulkOpen(false)}
        onDone={() => selection?.onChange([])}
        start={design?.bulk}
      />
    ) : null

  // The long grid's next page on a phone: the cards have no scroll of their own to read it by, so they get "Show more".
  const endlessMore = endless && !endless.done && rows ? { label: t('morePage'), onMore: endless.onNearEnd, held: endless.loading ? t('loading') : null } : null

  // On a phone the search and Filters share the first line; what sorts, groups, shows and exports is one row under it that slides (list-frame.css).
  // The page's own presses are never lost: a board, a calendar, a list without a search draw them there too.
  const first = phone && ((asCards && search && bar) || firstActs) ? (
    <div className="fw-list-first">
      {asCards ? search : null}
      {bar}
      {firstActs}
    </div>
  ) : null
  // ── B-TH-241: a grouped list on a phone — each group a section (its header as the section's title, its cards), the total last ──
  // owr-gh-c-visual-p4 (glitch hunt V13-P27): the search, the count of the whole list and the tools come FIRST, above every group (the
  // card list's own bar and count, with no cards of its own) — they sat under the first group's header ("Urgent 2 of 3 urgent used"
  // above "8 orders"), and folding that group took the search away.
  if (asCards && groups && groupedOn && rows && groups.groups.length > 0) {
    const byGroup = (key: string) => rows.filter((row) => groups.keyOf(row) === key)
    return (
      <div className="fw-list" ref={frameRef}>
        {first ?? bar}
        {chips}
        <GridCardList<T>
          label={label}
          rows={[]}
          rowId={rowId}
          columns={listTools.columns}
          className="fw-list-cards fw-list-cards-head"
          count={picked > 0 ? t('selected', { count: picked }) : count}
          search={first ? undefined : search}
          tools={
            <>
              {tools}
              {frameTools}
              {saveStatus}
            </>
          }
          labels={ds.cardList}
        />
        {groups.groups.map((group) => {
          const folded = groups.collapsed.includes(group.key)
          return (
            <section key={group.key} className="fw-list-group-section" aria-label={group.name}>
              <GroupLine marker={{ fwGroup: 'header', key: group.key }} group={group} folded={folded} onToggle={groups.onToggle} t={t} />
              {!folded && (
                <GridCardList<T>
                  label={`${label} · ${group.name}`}
                  rows={byGroup(group.key)}
                  rowId={rowId}
                  columns={listTools.columns}
                  fields={cardFields}
                  className="fw-list-cards"
                  {...(cards?.hrefOf ? { hrefOf: cards.hrefOf } : {})}
                  {...(selection ? { selection: { selected, onChange: selection.onChange, actions: frameActions } } : {})}
                  {...(isRowSelectable ? { isRowSelectable } : {})}
                  labels={ds.cardList}
                />
              )}
              {!folded && group.state && <GroupLine marker={{ fwGroup: 'state', key: group.key }} group={group} folded={false} onToggle={groups.onToggle} t={t} />}
              {!folded && !group.state && group.more && <GroupLine marker={{ fwGroup: 'more', key: group.key }} group={group} folded={false} onToggle={groups.onToggle} t={t} />}
            </section>
          )
        })}
        {groupTotal}
        {bulk}
      </div>
    )
  }
  // ── end B-TH-241 ──

  if (asCards) {
    // The phone card list (PLT-170) and the Cards mode: the same rows, columns, search, filters and selection as cards
    // (skeleton cards while the first read runs).
    return (
      <div className="fw-list" ref={frameRef}>
        {first ?? bar}
        {chips}
        <GridCardList<T>
          label={label}
          rows={state ? [] : rows}
          rowId={rowId}
          columns={listTools.columns}
          fields={cardFields}
          className={mode === 'cards' && !phone ? 'fw-list-cards wide' : 'fw-list-cards'}
          {...(cards?.hrefOf ? { hrefOf: cards.hrefOf } : {})}
          count={picked > 0 ? t('selected', { count: picked }) : count}
          search={first ? undefined : search}
          tools={
            <>
              {tools}
              {frameTools}
              {saveStatus}
            </>
          }
          {...(cards?.onSortChange ? { sort: cards.sort ?? null, onSortChange: cards.onSortChange } : {})}
          {...(selection ? { selection: { selected, onChange: selection.onChange, actions: frameActions } } : {})}
          {...(isRowSelectable ? { isRowSelectable } : {})}
          state={state}
          more={more ?? endlessMore}
          labels={ds.cardList}
        />
        {bulk}
      </div>
    )
  }

  return (
    <div className="fw-list" ref={frameRef}>
      {listTools.linkNotice && (
        <div className="fw-lt-notice">
          <Banner
          tone="warning"
          title={t('tools.linkNotShared')}
          action={
            <Button size="sm" variant="quiet" onClick={listTools.dismissLinkNotice}>
              {t('tools.dismiss')}
            </Button>
          }
          />
        </div>
      )}
      {first ?? bar}
      <GridCard toolbar={stripRow ? <>{toolbar}{stripRow}</> : toolbar} footer={footer} {...(bare ? { className: 'fw-list-incard' } : {}) /* owb-pd-wf1 */}>
        {chips}
        {body}
        {/* B-TH-241: the grand total, pinned under the grid (the list's own figures, from the server). */}
        {groupTotal}
      </GridCard>
      {bulk}
    </div>
  )
}

/** F-SA-279: a phone card's door to the row's conversation (the DS button; the card's link keeps its own tap). */
function CardDoor({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <Button size="sm" variant="quiet" onClick={onOpen}>
      <MessageSquare size={13} aria-hidden /> {label}
    </Button>
  )
}

/** The keys of a list whose cells edit (the footer's information icon adds them). */
const EDIT_KEYS: readonly ListKey[] = Object.freeze([
  { keys: ['F2'], does: 'keys.edit' },
  { keys: ['⌘', 'V'], does: 'keys.paste' },
])
