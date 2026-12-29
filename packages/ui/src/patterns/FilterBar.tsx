'use client'

import { useId, useState, type ReactNode } from 'react'
import { ListFilter } from 'lucide-react'
import { FilterPanel, FilterField } from './FilterPanel'
import { FilterChipsRow, MoreChip } from './FilterChips'
import { clearDimension, type FilterBarSort } from './filterChipsModel'
import { FILTER_BAR_LABELS, type FilterBarLabels } from './FilterBarLabels'
import { mergeLabels } from '../lib/labels'
import { MultiSelect, Combobox, Listbox, Modal } from '../components'
import { Button, Input, Toggle } from '../primitives'

export { dateWords } from './FilterBarLabels'

/**
 * FilterBar — the ONE declarative, config-driven filter bar for every grid
 * workspace (products, listings, fulfillment, pricing…). Pass a `dimensions`
 * array; the bar renders the collapsible Ad-Manager panel (built on
 * `FilterPanel`) with the right control per dimension — so feature pages own
 * *configuration*, never the bar's UI. Reproduces the campaigns-page filter bar
 * (`.h10-am-fpanel`) through DS tokens; change it here and every consumer
 * updates.
 *
 * 2026-10-12 (the ads pages' filter bar): every control is named by its field's label and its value ("Campaign 2
 * selected"); a multiselect may be HELD with its reason (`heldReason`: focusable, says why, does not open); an option
 * drawn with a count still searches by its words (`searchText`, default its label); while collapsed the header says what
 * is filtered (`filterSummary`) and offers Clear; `open` / `onOpenChange` let a page remember the panel for the person.
 *
 * 2026-10-26 (the Negative Targeting redesign): `layout="inline"` draws the fields in ONE row with no panel head, Clear at
 * the row's end (held at 0 active); on a phone (≤ 760 px) one "Filters (n)" button opens the fields in the DS
 * full-screen sheet with Clear and Done. A `listbox` dimension is a single pick drawn with each option's count; the
 * `select` and `listbox` controls are named by their field's label.
 *
 * 2026-12-10 (Outbound v2 tracking, board O23): a `date` dimension is ONE date box (`yyyy-mm-dd`), the board's
 * `<span class="nds-field sm"><input type="date">`, named by its label. A from–to window is two fields ("Queued from",
 * "to"), as drawn; `min` / `max` keep the two in order.
 *
 * 2026-12-14 (Outbound visual pass, P1 N3, board V02FilterChips): `layout="chips"` draws one field chip per filter in the
 * GridToolbar row (no extra row), a `sort` chip at the end and Clear last; a phone (≤ 760 px) keeps the one "Filters (n)"
 * button and the full-screen sheet. A `dateRange` dimension is ONE from–to window (one chip "Created: 1–9 Dec"; two date
 * boxes in the panel, the inline row and the sheet).
 *
 * 2026-12-14 (ISR v2, Inbound boards I01–I04, density rule): `layout="chips"` takes `more` — the less used filters folded
 * behind ONE "More filters" chip that opens them in a dialog (Clear these · Done); pressed with a count while any is set. It
 * may be HELD with its reason (a lock, opens nothing). On a phone the folded fields join the sheet after the others.
 *
 * 2026-12-17 (Factory wish N33, a bar above every grid): `labels` says the panel's and the inline bar's own words in the
 * person's language (`FilterBarLabels.ts`; left out, every word is as before). A multiselect may be searched by the page
 * (`onSearch`: a list too long to read at once); a range may say its bounds in the page's own words (`format`, an amount)
 * and put a class on its boxes (`inputClassName`).
 *
 * 2026-12-24 (the ads pages' "Where" bar): `headEnd` keeps a control in the panel's head, open or closed; an option's
 * `count` may be words ("€1,240").
 */

export interface FilterBarOption {
  value: string
  label: string
  /** Optional facet count, drawn muted at the row's end. It may be words: an amount in its own currency ("€1,240"). */
  count?: number | string
  /** The words the in-popover search matches. Default: `label`. */
  searchText?: string
  /** A short form a chip shows (`sort`: "Ship by ↑" for "Ship by, soonest first"). Default: `label`. */
  short?: string
}

export type FilterDimension =
  | {
      key: string
      label: ReactNode
      kind: 'multiselect'
      options: FilterBarOption[]
      value: string[]
      onChange: (next: string[]) => void
      placeholder?: string
      /**
       * Always offer the in-popover search, whatever the option count. The picker adds one on
       * its own past seven options; a DATA-DRIVEN list (product types, brands, tags) is worth
       * searching at any size, because the operator is looking for a name, not scanning a menu.
       */
      searchable?: boolean
      /** The list's first row, which ticks every option (default "Select all"): "All channels". */
      allLabel?: string
      /** Span two columns of the 6-col grid. */
      wide?: boolean
      /** HELD: why nothing can be picked now (the list is read, or has nothing). Null / undefined = it opens. */
      heldReason?: string | null
      /**
       * The list is too long to pass whole: called with what the person types, so the page can pass the options that match
       * (keep the picked ones in `options`, or the summary says their count). The "Select all" row is not offered: it
       * would tick only the options read so far.
       */
      onSearch?: (query: string) => void
    }
  | {
      key: string
      label: ReactNode
      kind: 'select'
      options: FilterBarOption[]
      value: string
      onChange: (next: string) => void
      placeholder?: string
      wide?: boolean
    }
  | {
      key: string
      label: ReactNode
      /** A single pick from a short list (a DS `Listbox`): each option's `count` drawn muted after its label ("Wasting 9"). */
      kind: 'listbox'
      options: FilterBarOption[]
      value: string
      onChange: (next: string) => void
      placeholder?: string
      wide?: boolean
    }
  | {
      key: string
      label: ReactNode
      kind: 'range'
      min: string
      max: string
      onChange: (min: string, max: string) => void
      unit?: '€' | '%' | ''
      /** A bound in the summary's words ("10" → "€10.00"). Default: as typed. */
      format?: (bound: string) => string
      /** A class on the two boxes. */
      inputClassName?: string
      wide?: boolean
    }
  | {
      key: string
      label: ReactNode
      /** One day, ISO `yyyy-mm-dd`; '' = no filter. A window is two `date` fields (from, to). */
      kind: 'date'
      value: string
      onChange: (next: string) => void
      /** The earliest / latest day the box takes (ISO), e.g. "to" takes nothing before "from". */
      min?: string
      max?: string
      wide?: boolean
    }
  | {
      key: string
      label: ReactNode
      /** A from–to window of days, ISO `yyyy-mm-dd`; '' = that end open. One chip ("Created: 1–9 Dec"), two date boxes. */
      kind: 'dateRange'
      from: string
      to: string
      onChange: (from: string, to: string) => void
      wide?: boolean
    }
  | {
      key: string
      label: ReactNode
      kind: 'toggle'
      value: boolean
      onChange: (next: boolean) => void
      wide?: boolean
    }

/**
 * `panel` (default): the collapsible panel with its head, a 6-column field grid and a footer Clear. `inline`: no head and
 * no collapse — the fields in one row (`repeat(auto-fit, minmax(170px, 1fr))`) and Clear at its end; on a phone one
 * "Filters" button that opens them in a full-screen sheet.
 */
export type FilterBarLayout = 'panel' | 'inline' | 'chips'

/** `layout="chips"`: the filters folded behind one "More filters" chip. */
export interface FilterBarMore {
  dimensions: FilterDimension[]
  /** The chip's and the dialog's name. Default "More filters". */
  label?: string
  /** HELD: why these cannot filter yet ("Coming later: …"). The chip shows a lock and opens nothing. */
  heldReason?: string | null
}

export interface FilterBarProps {
  /** `panel` (default, unchanged), `inline` or `chips` (place it inside a `GridToolbar`) — see `FilterBarLayout`. */
  layout?: FilterBarLayout
  /** `chips` only: the Sort chip at the end of the row ("Sort: Ship by ↑"); in the phone sheet a "Sort" field. */
  sort?: FilterBarSort
  /** `chips` only: the less used filters behind one "More filters" chip (see `FilterBarMore`). */
  more?: FilterBarMore
  /** Panel title (default "Filters"). */
  title?: ReactNode
  /** Declarative filter dimensions, rendered in order across the 6-col grid. */
  dimensions: FilterDimension[]
  /** Optional preset chips row above the field grid. */
  presets?: ReactNode
  /** Clear-all handler; renders the footer "Clear" button (disabled when inactive). */
  onClear?: () => void
  /** Count of active filters; disables Clear at 0. */
  activeCount?: number
  /** Initial open state (default true — matches the campaigns grid). */
  defaultOpen?: boolean
  /** Controlled open state, for a page that remembers it per person (with `onOpenChange`). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** `panel` only: a control that stays in the head, open or closed (`FilterPanel headEnd`). */
  headEnd?: ReactNode
  /** `panel` and `inline`: the bar's own words in the person's language; a word left out stays English. */
  labels?: Partial<FilterBarLabels>
}

/** A field's label as words, when it is plain text. */
const labelWords = (label: ReactNode): string | null => (typeof label === 'string' || typeof label === 'number' ? String(label) : null)

/**
 * What the dimensions filter now, in one line for the collapsed header: "Portfolio: Boots IT +1 · Price: 10–50". A pick
 * whose option is not listed shows by count ("2 selected"). Empty when nothing filters. PURE.
 */
export function filterSummary(dimensions: readonly FilterDimension[], labels?: Partial<FilterBarLabels>): string {
  const words = mergeLabels(FILTER_BAR_LABELS, labels)
  const parts: string[] = []
  for (const d of dimensions) {
    const name = labelWords(d.label)
    const say = (what: string) => parts.push(name ? `${name}: ${what}` : what)
    if (d.kind === 'multiselect' && d.value.length) {
      const first = d.options.find((o) => o.value === d.value[0])
      say(first ? `${first.label}${d.value.length > 1 ? ` +${d.value.length - 1}` : ''}` : words.selected(d.value.length))
    } else if ((d.kind === 'select' || d.kind === 'listbox') && d.value) {
      say(d.options.find((o) => o.value === d.value)?.label ?? d.value)
    } else if (d.kind === 'range' && (d.min || d.max)) {
      const at = d.format ?? ((bound: string) => bound)
      say(d.min && d.max ? `${at(d.min)}–${at(d.max)}` : d.min ? `≥ ${at(d.min)}` : `≤ ${at(d.max)}`)
    } else if (d.kind === 'date' && d.value) {
      say(words.day(d.value))
    } else if (d.kind === 'dateRange' && (d.from || d.to)) {
      say(words.window(d.from, d.to))
    } else if (d.kind === 'toggle' && d.value && name) {
      parts.push(name)
    }
  }
  return parts.join(' · ')
}

/** How many dimensions filter now (the collapsed header on a phone: "2 on"). PURE. */
export function filtersOn(dimensions: readonly FilterDimension[]): number {
  return dimensions.filter((d) => (d.kind === 'multiselect' ? d.value.length > 0
    : d.kind === 'select' || d.kind === 'listbox' ? !!d.value
      : d.kind === 'range' ? !!(d.min || d.max)
        : d.kind === 'date' ? !!d.value
          : d.kind === 'dateRange' ? !!(d.from || d.to)
            : d.value)).length
}

/** The phone trigger of a bar: "Filters (0)", "Filters (2)" while two fields filter (R-V10: the count always shows). PURE. */
export const filtersButtonWords = (on: number): string => FILTER_BAR_LABELS.filtersButton(on)

/** A multiselect filter's trigger once something is picked: "1 selected", "3 selected" — never "All". */
export const pickedWords = (value: readonly string[]): string => FILTER_BAR_LABELS.selected(value.length)

function optionLabel(o: FilterBarOption): ReactNode {
  if (o.count == null) return o.label
  return (
    <>
      {o.label} <span className="nds-ms-count">{o.count}</span>
    </>
  )
}

function RangeField({
  min,
  max,
  onChange,
  unit = '',
  className,
  field,
  words,
}: {
  min: string
  max: string
  onChange: (min: string, max: string) => void
  unit?: '€' | '%' | ''
  className?: string
  /** The field's label, for the boxes' names. */
  field: string
  words: FilterBarLabels
}) {
  const cls = unit === '€' ? ' cur' : unit === '%' ? ' pct' : ''
  return (
    <div className="nds-range">
      <div className={`nds-range-in${cls}`}>
        {unit === '€' && <span className="ad">€</span>}
        <input
          className={className}
          inputMode="decimal"
          placeholder={words.min}
          value={min}
          onChange={(e) => onChange(e.target.value, max)}
          aria-label={words.minimum(field)}
        />
        {unit === '%' && <span className="ad">%</span>}
      </div>
      <div className={`nds-range-in${cls}`}>
        {unit === '€' && <span className="ad">€</span>}
        <input
          className={className}
          inputMode="decimal"
          placeholder={words.max}
          value={max}
          onChange={(e) => onChange(min, e.target.value)}
          aria-label={words.maximum(field)}
        />
        {unit === '%' && <span className="ad">%</span>}
      </div>
    </div>
  )
}

/** The words a single-pick list shares with the checkbox list; a word the host leaves out stays the picker's own. */
const pickerWords = ({ picker }: FilterBarLabels) => ({ search: picker.search, searchOptions: picker.searchOptions, noMatches: picker.noMatches })

function DimensionControl<T extends FilterDimension>({ d, labelId, words = FILTER_BAR_LABELS }: { d: T; labelId: string; words?: FilterBarLabels }) {
  switch (d.kind) {
    case 'multiselect':
      return (
        <MultiSelect
          options={d.options.map((o) => ({ value: o.value, label: optionLabel(o), searchText: o.searchText ?? o.label }))}
          value={d.value}
          onChange={d.onChange}
          placeholder={d.placeholder ?? words.all}
          // A filter says "All" only when nothing filters: every option of a narrowed list ticked is still a filter.
          formatLabel={(value) => words.selected(value.length)}
          searchable={d.searchable || !!d.onSearch}
          onSearch={d.onSearch}
          labelledBy={labelId}
          heldReason={d.heldReason}
          labels={d.allLabel ? { ...words.picker, selectAll: d.allLabel } : words.picker}
        />
      )
    case 'select':
      return (
        <Combobox
          options={d.options.map((o) => ({ value: o.value, label: o.label }))}
          value={d.value}
          onChange={d.onChange}
          placeholder={d.placeholder ?? words.all}
          labelledBy={labelId}
          labels={pickerWords(words)}
        />
      )
    case 'listbox':
      return (
        <Listbox
          options={d.options.map((o) => ({
            value: o.value,
            label: o.label,
            searchText: o.searchText,
            trailing: o.count == null ? undefined : String(o.count),
          }))}
          value={d.value}
          onChange={d.onChange}
          placeholder={d.placeholder ?? words.all}
          labelledBy={labelId}
          labels={pickerWords(words)}
        />
      )
    case 'range':
      return <RangeField min={d.min} max={d.max} onChange={d.onChange} unit={d.unit} className={d.inputClassName} field={labelWords(d.label) ?? ''} words={words} />
    case 'date':
      return (
        <Input
          size="sm"
          type="date"
          aria-labelledby={labelId}
          value={d.value}
          min={d.min || undefined}
          max={d.max || undefined}
          onChange={(e) => d.onChange(e.target.value)}
        />
      )
    case 'dateRange':
      return (
        <div className="nds-range">
          <Input size="sm" type="date" aria-label={words.from(labelWords(d.label) ?? '')} value={d.from} max={d.to || undefined}
            onChange={(e) => d.onChange(e.target.value, d.to)} />
          <Input size="sm" type="date" aria-label={words.to(labelWords(d.label) ?? '')} value={d.to} min={d.from || undefined}
            onChange={(e) => d.onChange(d.from, e.target.value)} />
        </div>
      )
    case 'toggle':
      return (
        <div className="nds-field nds-toggle-field">
          <Toggle checked={d.value} onChange={d.onChange} />
        </div>
      )
  }
}

/** One field: its label carries an id the control is named by. */
function DimensionField({ d, words }: { d: FilterDimension; words?: FilterBarLabels }) {
  const labelId = useId()
  return (
    <FilterField label={d.label} wide={d.wide} labelId={labelId}>
      <DimensionControl d={d} labelId={labelId} words={words} />
    </FilterField>
  )
}

/** At most this many values draw as chips in the phone sheet; a longer list keeps its picker. */
const SHEET_CHIPS_MAX = 12

type ChoiceDimension = Extract<FilterDimension, { kind: 'multiselect' | 'listbox' }>

/** A field the phone sheet draws as pressable chips (board V02 phone): a short multiselect or listbox. PURE. */
export function sheetUsesChips(d: FilterDimension): d is ChoiceDimension {
  return (d.kind === 'multiselect' || d.kind === 'listbox') && d.options.length > 0 && d.options.length <= SHEET_CHIPS_MAX
}

/**
 * The phone sheet's pick as chips (board V02 phone: "each value a pressable chip under Channel / Market / Due"): every
 * value a 44 px toggle (`aria-pressed`) with its count. A multiselect toggles a value in or out; a listbox picks one.
 */
function SheetChipsField({ d }: { d: ChoiceDimension }) {
  const labelId = useId()
  const on = (v: string) => (d.kind === 'multiselect' ? d.value.includes(v) : d.value === v)
  const press = (v: string) => {
    if (d.kind === 'multiselect') d.onChange(on(v) ? d.value.filter((x) => x !== v) : [...d.value, v])
    else d.onChange(v)
  }
  const held = d.kind === 'multiselect' ? d.heldReason ?? null : null
  return (
    <FilterField label={d.label} wide={d.wide} labelId={labelId}>
      <div className="nds-fbar-sheet-chips" role="group" aria-labelledby={labelId}>
        {d.options.map((o) => (
          <Button key={o.value} size="sm" touch active={on(o.value)} aria-pressed={on(o.value)} heldReason={held} onClick={() => press(o.value)}>
            {o.label}
            {o.count != null && <span className="nds-ms-count">{o.count}</span>}
          </Button>
        ))}
      </div>
    </FilterField>
  )
}

/**
 * `layout="inline"`: the fields in one row and Clear at its end; on a phone one "Filters (n)" button and a sheet. Both are
 * drawn and the stylesheet shows one (≤ 760 px: the button), so the first paint is right on every screen.
 */
function InlineFilterBar({ dimensions, presets, onClear, activeCount, labels }: FilterBarProps) {
  const words = mergeLabels(FILTER_BAR_LABELS, labels)
  const [sheet, setSheet] = useState(false)
  const on = filtersOn(dimensions)
  const held = activeCount === 0 ? words.nothingToClear : null
  const clear = () => onClear && <Button className="nds-fbar-clear" onClick={onClear} heldReason={held}>{words.clear}</Button>
  return (
    <div className="nds-fbar-inline">
      {presets != null && <div className="nds-fpanel-presets">{presets}</div>}
      <div className="nds-fbar-row">
        <div className="nds-fbar-fields">{dimensions.map((d) => <DimensionField key={d.key} d={d} words={words} />)}</div>
        {clear()}
      </div>
      <div className="nds-fbar-phone">
        <Button onClick={() => setSheet(true)} aria-haspopup="dialog" aria-expanded={sheet}>{words.filtersButton(on)}</Button>
      </div>
      <Modal open={sheet} onClose={() => setSheet(false)} title={words.filters} labels={{ close: words.close }} size="detail"
        footer={<>{clear()}<span className="grow" /><Button variant="primary" onClick={() => setSheet(false)}>{words.done}</Button></>}>
        {presets != null && <div className="nds-fpanel-presets">{presets}</div>}
        <div className="nds-fbar-sheet-fields">{dimensions.map((d) => <DimensionField key={d.key} d={d} words={words} />)}</div>
      </Modal>
    </div>
  )
}

/**
 * `layout="chips"`: the chips row for a GridToolbar (desktop) and, at ≤ 760 px, one "Filters (n)" button that opens the
 * fields in the DS full-screen sheet (the inline bar's phone form). Both are drawn; the stylesheet shows one.
 */
function ChipsFilterBar({ dimensions, sort, more, onClear, activeCount }: FilterBarProps) {
  const [sheet, setSheet] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const folded = more && !more.heldReason ? more.dimensions : []
  const on = filtersOn(dimensions) + filtersOn(folded)
  const held = (activeCount ?? on) === 0 ? 'No filter is set' : null
  const moreLabel = more?.label ?? 'More filters'
  const moreHeld = filtersOn(folded) === 0 ? 'No filter is set' : null
  const sortField: FilterDimension | null = sort
    ? { key: '__sort', label: sort.label ?? 'Sort', kind: 'listbox', options: sort.options, value: sort.value, onChange: sort.onChange }
    : null
  const sheetField = (d: FilterDimension) => (sheetUsesChips(d) ? <SheetChipsField key={d.key} d={d} /> : <DimensionField key={d.key} d={d} />)
  return (
    <>
      <FilterChipsRow dimensions={dimensions} sort={sort} onClear={onClear} activeCount={activeCount}
        renderControl={(d, labelId) => <DimensionControl d={d} labelId={labelId} />}
        extra={more && <MoreChip dimensions={more.dimensions} label={moreLabel} heldReason={more.heldReason} open={moreOpen} onOpen={() => setMoreOpen(true)} />} />
      <span className="nds-fbar-chips-phone">
        <Button size="sm" touch onClick={() => setSheet(true)} aria-haspopup="dialog" aria-expanded={sheet}>
          <ListFilter size={14} aria-hidden /> {filtersButtonWords(on)}
        </Button>
      </span>
      {folded.length > 0 && (
        <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title={moreLabel} size="detail"
          footer={<><Button className="nds-fbar-clear" onClick={() => folded.forEach(clearDimension)} heldReason={moreHeld}>Clear these</Button><span className="grow" /><Button variant="primary" onClick={() => setMoreOpen(false)}>Done</Button></>}>
          <div className="nds-fbar-sheet-fields">{folded.map((d) => <DimensionField key={d.key} d={d} />)}</div>
        </Modal>
      )}
      <Modal open={sheet} onClose={() => setSheet(false)} title="Filters" size="detail"
        footer={<>{onClear && <Button className="nds-fbar-clear" onClick={onClear} heldReason={held}>Clear</Button>}<span className="grow" /><Button variant="primary" onClick={() => setSheet(false)}>Done</Button></>}>
        <div className="nds-fbar-sheet-fields">
          {dimensions.map(sheetField)}
          {folded.map(sheetField)}
          {more?.heldReason && (
            <FilterField label={moreLabel}><Button size="sm" touch heldReason={more.heldReason}>{moreLabel}</Button></FilterField>
          )}
          {sortField && sheetField(sortField)}
        </div>
      </Modal>
    </>
  )
}

export function FilterBar(props: FilterBarProps) {
  if (props.layout === 'inline') return <InlineFilterBar {...props} />
  if (props.layout === 'chips') return <ChipsFilterBar {...props} />
  const { title, dimensions, presets, onClear, activeCount, defaultOpen = true, open, onOpenChange, headEnd, labels } = props
  const words = mergeLabels(FILTER_BAR_LABELS, labels)
  const on = filtersOn(dimensions)
  return (
    <FilterPanel
      title={title === undefined ? words.filters : title}
      presets={presets}
      defaultOpen={defaultOpen}
      open={open}
      onOpenChange={onOpenChange}
      headEnd={headEnd}
      summary={filterSummary(dimensions, labels)}
      summaryShort={on ? words.on(on) : undefined}
      onReset={onClear}
      resetLabel={words.clear}
      resetDisabled={activeCount === 0}
      labels={words}
    >
      {dimensions.map((d) => <DimensionField key={d.key} d={d} words={words} />)}
    </FilterPanel>
  )
}
