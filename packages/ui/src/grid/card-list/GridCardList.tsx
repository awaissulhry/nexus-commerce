'use client'

/**
 * GridCardList — a list's rows as cards on a phone (B-W2b-09, D3 / A2 gap G22; design 00-page-anatomy §2.1 item 10):
 * the same columns, sort, filter and selection as the table, so a phone never gets a second list that drifts.
 *
 *   const phone = useCardList()            // below 720 px
 *   phone ? <GridCardList label="Orders" rows={rows} rowId={(r) => r.id} columns={columns} hrefOf={(r) => href(r)}
 *             count={count} search={search} tools={tools} sort={sort} onSortChange={setSort}
 *             selection={{ selected, onChange, actions: bulkButtons }} isRowSelectable={why} labels={ds.cardList} />
 *         : <the list frame's grid … />
 *
 * - **Cards from the columns** (`cardFieldsOf`): the first shown column is the title (a real link with `hrefOf`), a
 *   column without a header the actions (the ⋯ menu), the rest label: value lines drawn by the column's own renderer.
 *   `fields` moves a column (`subtitle`, `aside`, `footer`, `hidden`) or draws it differently on a card; a `footer`
 *   column is the card's own buttons, full width under the fields (44 px for a thumb).
 * - **Sort and filter are the list's**: the search and the filter tools are the list's own controls passed in; the sort
 *   control writes the list's sort (`onSortChange`), the rows come in already sorted.
 * - **Select mode** (bulk on a phone): Select → a box on each card, the header box selects every loaded row that may be
 *   selected (mixed when some), the bulk actions appear while rows are selected, Done leaves and clears. A row that may
 *   not be selected keeps a held box with the reason. `x` toggles the card that holds the focus.
 * - Select mode ends when the page empties the selection itself (after a bulk run), and Select takes the lost focus.
 * - `touch`: 44 px targets for a phone (buttons, tick boxes, the sort select; the card's title link keeps its line and gets
 *   a 44 px tall hit area).
 * - The header box says how many are selected ("3 selected"); its name (`labels.selectAll`) is for a screen reader only.
 * - 2026-12-14 (ISR v2, board R16): `beforeHeader` is drawn between the search bar (and the bulk bar) and the count / sort
 *   line — the urgency chips, a "Numbers" fold; `cardMeta` draws words at the right end of each card's head line (an
 *   urgency pill, "32 d late"): it keeps its one line and the title shrinks beside it, never wrapping under it at 390 px.
 * - States: `rows === null` → three skeleton cards ("Reading…" heard once); `state` replaces the cards (a failed read,
 *   nothing yet, nothing matching); `more` is the list's "Show N more".
 * Its own entry point (`grid/card-list`), not in the grid barrel. Every word from `labels` or the app.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type KeyboardEvent, type ReactNode } from 'react'
import NextLink from 'next/link'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ColDef } from 'ag-grid-community'

import { Button } from '../../primitives/Button'
import { Checkbox } from '../../primitives/Checkbox'
import { Select } from '../../primitives/Select'
import { Skeleton } from '../../primitives/Skeleton'
import { Tooltip } from '../../primitives/Tooltip'
import { Thumbnail } from '../../components/Thumbnail'
import { mergeLabels } from '../../lib/labels'
import { usePhoneTouch } from '../../lib/phoneTouch'
import { useNarrow } from '../../components/useNarrow'
import { CARD_LIST_LABELS, type CardListLabels } from './CardListLabels'
import {
  CARD_LIST_BELOW, cardFieldsOf, cardSelectModeEnds, cardSelection, cardSortChoices, cardSortFrom, cardSortValue, cardToggle, cardToggleAll,
  type CardField, type CardFieldOverride, type CardSort,
} from './cardListModel'
import './card-list.css'

export type CardListLinkComponent = ComponentType<{ href: string; className?: string; children?: ReactNode }>

/** Children on cards (2026-12-15, the one table structure): a fold at the card's foot, each child a card under it. */
export interface GridCardListTree<T> {
  /** This row stands under another one: its card is set in, on the child ground. */
  isChild: (row: T) => boolean
  /** The fold ("3 sizes"); null = nothing under this row. */
  fold: (row: T) => { open: boolean; label: string; onToggle: () => void } | null
  /** A message in place of children ("Reading…"); null = a row like any other. A message has no card, box or link. */
  note?: (row: T) => ReactNode
}

export interface GridCardListSelection {
  selected: readonly string[]
  /** How many the header says are selected, when that is not `selected.length` (a parent's box stands for its children). */
  count?: number
  onChange: (ids: string[]) => void
  /** The list's bulk actions (they say their reach), shown while rows are selected. */
  actions: ReactNode
}

export interface GridCardListProps<T> {
  /** The list's name for a screen reader ("Purchase orders"). */
  label: string
  /** The loaded rows (already filtered and sorted); null while the first page is read. */
  rows: readonly T[] | null
  rowId: (row: T) => string
  /** The list's columns — the same `ColDef`s the table draws. */
  columns: readonly ColDef<T>[]
  /** Per column id: its place on the card or its own drawing. */
  fields?: Readonly<Record<string, CardFieldOverride<T>>>
  /** The row's record: the title becomes a real link. */
  hrefOf?: (row: T) => string | null
  /** "11 of 132". */
  count?: ReactNode
  /** Beside the count, before the sort (a view switch such as Shipments' "Trash 4" chip, board O18LabelToBuyPhone). */
  meta?: ReactNode
  /** The list's search field. */
  search?: ReactNode
  /**
   * 2026-12-14 (ISR v2, board R16): drawn between the search bar and the count / sort line (urgency chips, a "Numbers"
   * fold). Left out: nothing there.
   */
  beforeHeader?: ReactNode
  /**
   * 2026-12-14 (ISR v2, board R16): a card's meta at the right end of its head line (an urgency pill, "32 d late"), before
   * the aside and the ⋯. One line: the title shrinks (and wraps) beside it. Null / left out: nothing drawn.
   */
  cardMeta?: (row: T) => ReactNode
  /** The list's filter tools (saved views, Rows ▾). */
  tools?: ReactNode
  /** The list's sort; with `onSortChange` a sort control is drawn. */
  sort?: CardSort | null
  onSortChange?: (sort: CardSort | null) => void
  /**
   * The sort control's own choices, in this order, with these words ("Newest first", "Oldest first"). Left out: the list
   * order, then every sortable field up and down. `sort: null` = the list order.
   */
  sortChoices?: ReadonlyArray<{ sort: CardSort | null; label: string }>
  /** Multi-select with bulk actions (select mode). */
  selection?: GridCardListSelection
  /** Why a row may not be selected; null when it may. */
  isRowSelectable?: (row: T) => string | null
  /** Start in select mode (design cases). */
  selectMode?: boolean
  /** Drawn in place of the cards: a failed read, nothing yet, nothing matching. */
  state?: ReactNode
  /** The list's "Show N more". */
  more?: { label: string; onMore: () => void; held?: string | null } | null
  linkAs?: CardListLinkComponent
  labels?: Partial<CardListLabels>
  className?: string
  /** The card's photo, before its title (a column of its own); null = this card has none. Left out: no photo place. */
  photo?: (row: T) => { src: string | null } | null
  /** Rows that open: the list holds an open row's children right under it, as the table's does. */
  tree?: GridCardListTree<T>
  /**
   * Touch size (a phone, a floor screen): every button, tick box and the sort select of the list is a 44 px target, the
   * card's tick box a 22 px box in it, the card's title link a 44 px tall hit area on its own line (nothing moves). Left
   * out, the list keeps the desktop sizes — except inside an `AreaFrame phoneTouch` on a phone-width screen (on).
   */
  touch?: boolean
}

const QUERY = (below: number) => `(max-width: ${below - 0.02}px)`

/** True below `below` px (720): draw the list as cards. Server and first render: false (the table). */
export function useCardList(below: number = CARD_LIST_BELOW): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(QUERY(below))
      query.addEventListener('change', onChange)
      return () => query.removeEventListener('change', onChange)
    },
    () => window.matchMedia(QUERY(below)).matches,
    () => false,
  )
}

const isTyping = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="menu"], [role="listbox"]')

export function GridCardList<T>({
  label, rows, rowId, columns, fields: overrides, hrefOf, count, meta, search, beforeHeader, cardMeta, tools, sort, onSortChange, sortChoices, selection, isRowSelectable,
  selectMode, state, more, linkAs, labels, className, photo, tree, touch: touchProp,
}: GridCardListProps<T>) {
  // Left out inside an area with phone touch sizes (`AreaFrame phoneTouch`): touch on a phone-width screen.
  const phoneTouch = usePhoneTouch()
  const narrow = useNarrow()
  const touch = touchProp ?? (phoneTouch && narrow)
  const words = mergeLabels(CARD_LIST_LABELS, labels)
  const fields = useMemo(() => cardFieldsOf(columns, overrides ?? {}), [columns, overrides])
  const [selecting, setSelecting] = useState(selectMode ?? (selection ? selection.selected.length > 0 : false))
  // The bar has one line in select mode and often two before it: it keeps its height, or the cards jump away under the finger.
  const bar = useRef<HTMLDivElement>(null)
  const [barHeight, setBarHeight] = useState<number>()
  const startSelecting = () => { setBarHeight(bar.current?.offsetHeight); setSelecting(true) }
  // A selection emptied from outside (the page's bulk run, its Clear) ends select mode (`cardSelectModeEnds`); the focus,
  // lost with the bulk bar, goes to Select. A change made on the list itself is marked `own`.
  const own = useRef(false)
  const selectButton = useRef<HTMLButtonElement>(null)
  const ticked = selection?.selected.length ?? 0
  const before = useRef(ticked)
  useEffect(() => {
    const ends = cardSelectModeEnds(before.current, ticked, own.current)
    before.current = ticked
    own.current = false
    if (!ends) return
    setSelecting(false)
    requestAnimationFrame(() => {
      const at = document.activeElement
      if (!at || at === document.body || !at.isConnected) selectButton.current?.focus()
    })
  }, [ticked])
  const change = (ids: string[]) => {
    own.current = true
    selection?.onChange(ids)
  }
  const items = rows ?? []
  const sel = selection ? cardSelection(tree?.note ? items.filter((row) => tree.note?.(row) == null) : items, selection.selected, rowId, isRowSelectable) : null
  const Link = linkAs ?? NextLink
  const title = fields.find((field) => field.role === 'title')
  const nameOf = (row: T) => (title ? title.text(row) : '') || rowId(row)
  const byRole = (role: CardField<T>['role']) =>
    fields.filter((field) => field.role === role && !(field.hideWhileSelecting && selection && selecting))
  const choices: Array<{ value: string; text: string }> = !onSortChange ? []
    : sortChoices ? sortChoices.map((choice) => ({ value: cardSortValue(choice.sort), text: choice.label }))
    : cardSortChoices(fields).map((choice) => ({
        value: choice.value,
        text: choice.colId === null ? words.listOrder : choice.dir === 'asc' ? words.ascending(choice.label) : words.descending(choice.label),
      }))

  const toggleRow = (row: T) => {
    if (!selection) return
    if (isRowSelectable?.(row)) return
    if (!selecting) startSelecting()
    change(cardToggle(selection.selected, rowId(row)))
  }
  const onKey = (event: KeyboardEvent<HTMLLIElement>, row: T) => {
    if (event.key !== 'x' && event.key !== 'X') return
    if (event.altKey || event.ctrlKey || event.metaKey || isTyping(event.target)) return
    event.preventDefault()
    toggleRow(row)
  }

  const cls = ['nds-cardlist', touch ? 'touch' : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <section className={cls} aria-label={label}>
      <div ref={bar} className={selecting ? 'nds-cardlist-bar is-selecting' : 'nds-cardlist-bar'} style={selecting ? { minHeight: barHeight } : undefined}>
        {selection && selecting && sel ? (
          <>
            <Checkbox
              className="nds-cardlist-all"
              checked={sel.all}
              ref={(box) => {
                // The DS box has no mixed state of its own: the native one, set on the element.
                if (box) box.indeterminate = sel.some
              }}
              aria-label={words.selectAll}
              label={words.selected(selection?.count ?? sel.count)}
              onChange={() => change(cardToggleAll(sel, selection.selected))}
            />
            <Button
              size="sm"
              variant="quiet"
              onClick={() => {
                setSelecting(false)
                change([])
              }}
            >
              {words.done}
            </Button>
          </>
        ) : (
          <>
            {search != null && <div className="nds-cardlist-search">{search}</div>}
            {tools}
            {selection && (
              <Button ref={selectButton} size="sm" variant="secondary" onClick={startSelecting} heldReason={sel && sel.selectable.length === 0 && rows !== null ? words.nothingToSelect : null}>
                {words.select}
              </Button>
            )}
          </>
        )}
      </div>
      {selection && selecting && selection.selected.length > 0 && <div className="nds-cardlist-bar nds-cardlist-bulk">{selection.actions}</div>}
      {beforeHeader != null && <div className="nds-cardlist-before">{beforeHeader}</div>}
      {(count != null || meta != null || choices.length > 1) && (
        <div className="nds-cardlist-meta">
          <span className="nds-cardlist-count" role="status" aria-live="polite">
            {rows === null ? words.reading : count}
          </span>
          {meta != null && <span className="nds-cardlist-meta-end">{meta}</span>}
          {choices.length > 1 && onSortChange && (
            <label className="nds-cardlist-sort">
              <span className="nds-vh">{words.sortBy}</span>
              <Select size="sm" touch={touch} value={cardSortValue(sort)} onChange={(event) => onSortChange(cardSortFrom(event.target.value))} aria-label={words.sortBy}>
                {choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>{choice.text}</option>
                ))}
              </Select>
            </label>
          )}
        </div>
      )}
      {rows === null ? (
        <ul className="nds-cardlist-cards" aria-hidden>
          {[0, 1, 2].map((index) => (
            <li key={index} className="nds-cardlist-card is-skeleton">
              <Skeleton width="60%" height={14} />
              <Skeleton width="85%" height={12} />
              <Skeleton width="40%" height={12} />
            </li>
          ))}
        </ul>
      ) : state != null ? (
        <div className="nds-cardlist-state">{state}</div>
      ) : (
        <ul className="nds-cardlist-cards" aria-label={label}>
          {items.map((row, index) => {
            const note = tree?.note?.(row)
            if (note != null) return <li key={`note-${index}`} className="nds-cardlist-note">{note}</li>
            const child = tree?.isChild(row) ?? false
            const fold = tree?.fold(row) ?? null
            const picture = photo?.(row) ?? null
            const id = rowId(row)
            const on = !!selection?.selected.includes(id)
            const held = isRowSelectable?.(row) ?? null
            const href = hrefOf?.(row) ?? null
            const name = nameOf(row)
            const metaOfCard = cardMeta?.(row)
            const hasMeta = metaOfCard != null && metaOfCard !== false && metaOfCard !== ''
            return (
              <li key={id} className={`nds-cardlist-card${on ? ' is-on' : ''}${child ? ' is-child' : ''}`} onKeyDown={(event) => onKey(event, row)}>
                {selection && selecting && (
                  <span className="nds-cardlist-box">
                    {held && child ? null : held ? (
                      <Tooltip label={held} portal>
                        <Checkbox checked={on} aria-label={words.selectOne(name)} aria-disabled aria-description={held} onChange={() => {}} />
                      </Tooltip>
                    ) : (
                      <Checkbox checked={on} aria-label={words.selectOne(name)} onChange={() => toggleRow(row)} />
                    )}
                  </span>
                )}
                {picture && <span className="nds-cardlist-photo"><Thumbnail src={picture.src} alt="" /></span>}
                <div className="nds-cardlist-body">
                  <div className={byRole('aside').length > 0 && byRole('actions').length === 0 && !hasMeta ? 'nds-cardlist-top aside-alone' : 'nds-cardlist-top'}>
                    <span className="nds-cardlist-title">
                      {title ? href ? <Link className="nds-cardlist-link" href={href}>{name}</Link> : title.draw(row) : href ? <Link className="nds-cardlist-link" href={href}>{name}</Link> : name}
                    </span>
                    {hasMeta && <span className="nds-cardlist-cardmeta">{metaOfCard}</span>}
                    {byRole('aside').map((field) => (
                      <span key={field.id} className="nds-cardlist-aside">{field.draw(row)}</span>
                    ))}
                    {byRole('actions').map((field) => (
                      <span key={field.id} className="nds-cardlist-actions">{field.draw(row)}</span>
                    ))}
                  </div>
                  {byRole('subtitle').map((field) => (
                    <div key={field.id} className="nds-cardlist-sub">{field.draw(row)}</div>
                  ))}
                  {byRole('field').length > 0 && (
                    <dl className="nds-cardlist-fields">
                      {byRole('field').map((field) => {
                        const value = field.draw(row)
                        if (value === '' || value == null) return null
                        return (
                          <div key={field.id} className="nds-cardlist-field">
                            <dt>{field.label}</dt>
                            <dd>{value}</dd>
                          </div>
                        )
                      })}
                    </dl>
                  )}
                  {fold && (
                    <Button size="sm" variant="quiet" className="nds-cardlist-fold" aria-expanded={fold.open} aria-label={`${fold.label}, ${name}`} onClick={fold.onToggle}>
                      {fold.open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} {fold.label}
                    </Button>
                  )}
                  {byRole('footer').map((field) => (
                    <div key={field.id} className="nds-cardlist-foot">{field.draw(row)}</div>
                  ))}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {more && rows !== null && state == null && (
        <div className="nds-cardlist-more">
          <Button size="sm" onClick={more.onMore} heldReason={more.held ?? null}>
            {more.label}
          </Button>
        </div>
      )}
    </section>
  )
}
