'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Banner, EmptyState } from '@nexus/ui/components'
import { useListAsCards } from '#table-or-cards'
import { FilterBar, type FilterBarLabels, type FilterDimension } from '@nexus/ui/patterns'
import { Button } from '@nexus/ui/primitives'
import { withAsk, type Ask, type ChoiceAsk, type ChoiceField, type DayAsk, type DayWord, type RangeAsk } from '@nexus/factory-domain/views/filters/spec'
import { sameTerm } from '@nexus/factory-domain/views/filters/term'
import { useDsLabels } from '../../lib/i18n/ds-labels'
import { formatMoney } from '../../lib/i18n/format'
import { readsLists } from '../../lib/i18n/program-lists'
import { useLocale, useT } from '../../lib/i18n/provider'
import { WithMessages } from '../../record-panels/i18n'
import { useListFilterHost, type FilterChoice, type ListFilterHost } from './host'
import { boundText, dayInWords, fieldsFor, fits, rangeTyped, readFilter, stillTyped, unusable, windowTyped, withDays, withoutDays, type ListFilter } from './model'
import { barButtonBefore } from './focus'
import './filters.css'

/**
 * N33 (the Owner, 2026-12-17: "Wherever there is a grid, in my opinion, we should have a filter bar … a collapsible filter bar") — the
 * ONE filter bar of the Factory, over the design system's FilterBar: closed, one line that says what is filtered, with Clear; open,
 * its fields (several values at once); on a phone one "Filters (n)" button and a full sheet. ListFrame draws it above its grid; a
 * grid outside the frame draws it itself. What filters is ONE term of the page's address (factory-domain views/filters), so Back, a
 * copied link, a saved view and the Export file carry it. The choices come from the rows this person may see.
 */

/** How long after the last key a typed bound filters. */
const TYPED_MS = 500
const SEARCH_MS = 250

export const FILTER_NAMESPACES = ['list-filters', 'ds-words'] as const
// With the page's own words, as the list's (ListFrame.tsx): else the bar comes over a list that stands already.
readsLists('list-filters', 'ds-words')

export function ListFilterBar({ filter }: { filter: ListFilter }) {
  const host = useListFilterHost()
  if (!host) return null
  return (
    <WithMessages namespaces={FILTER_NAMESPACES}>
      <Bar filter={filter} host={host} />
    </WithMessages>
  )
}

/** The term on screen: the person's last change at once, the address's when it says something else (Back, a saved view). */
function useTerm({ term, onTerm }: ListFilter): [string, (next: string) => void] {
  const [own, setOwn] = useState(term)
  const sent = useRef<string[]>([])
  // A typed date filters half a second later: by then the page may have another address (a tile was pressed).
  const now = useRef({ own, onTerm })
  now.current = { own, onTerm }
  useEffect(() => {
    const at = sent.current.findIndex((entry) => sameTerm(entry, term))
    if (at >= 0) sent.current = sent.current.slice(at + 1)
    else {
      sent.current = []
      setOwn(term)
    }
  }, [term])
  return [
    own,
    (next) => {
      if (sameTerm(next, now.current.own)) return
      sent.current = [...sent.current, next]
      setOwn(next)
      now.current.onTerm(next)
    },
  ]
}

interface Read {
  readonly choices: readonly FilterChoice[]
  readonly more: boolean
  readonly state: 'waiting' | 'ready' | 'failed'
}
const UNREAD: Read = { choices: [], more: false, state: 'waiting' }

/** The choices of the list's read fields: asked when the bar opens (or a pick needs its name), again as the person types. */
function useChoices(host: ListFilterHost, list: string, fields: readonly ChoiceField[], pickedOf: (key: string) => readonly string[], wanted: boolean, party: string | undefined) {
  const [reads, setReads] = useState<Readonly<Record<string, Read>>>({})
  const names = useRef(new Map<string, FilterChoice>())
  const asked = useRef(new Map<string, number>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => () => timers.current.forEach((timer) => clearTimeout(timer)), [])

  const read = (key: string, q: string) => {
    const turn = (asked.current.get(key) ?? 0) + 1
    asked.current.set(key, turn)
    host
      .choices(list, key, { q, picked: pickedOf(key), party })
      .then((answer) => {
        for (const choice of answer.choices) names.current.set(`${key}:${choice.value}`, choice)
        if (asked.current.get(key) === turn) setReads((current) => ({ ...current, [key]: { choices: answer.choices, more: answer.more || (current[key]?.more ?? false), state: 'ready' } }))
      })
      .catch(() => {
        if (asked.current.get(key) === turn) setReads((current) => ({ ...current, [key]: { ...(current[key] ?? UNREAD), state: 'failed' } }))
      })
  }

  // A picked value whose name is not known yet (a link, a saved view), or an open bar never read.
  const unnamed = fields.filter((field) => pickedOf(field.key).some((value) => !names.current.has(`${field.key}:${value}`))).map((field) => `${field.key}=${pickedOf(field.key).join(',')}`).join('&')
  useEffect(() => {
    for (const field of fields) {
      const unknown = pickedOf(field.key).some((value) => !names.current.has(`${field.key}:${value}`))
      if (unknown || (wanted && !asked.current.has(field.key))) read(field.key, '')
    }
    // `unnamed` names the picks that still need a name.
  }, [list, wanted, unnamed, host, party])

  return {
    of: (key: string): Read => reads[key] ?? UNREAD,
    nameOf: (key: string, value: string) => names.current.get(`${key}:${value}`),
    search: (key: string, q: string) => {
      clearTimeout(timers.current.get(key))
      timers.current.set(key, setTimeout(() => read(key, q), SEARCH_MS))
    },
    retry: () => fields.forEach((field) => reads[field.key]?.state === 'failed' && read(field.key, '')),
  }
}

function Bar({ filter, host }: { filter: ListFilter; host: ListFilterHost }) {
  const t = useT('list-filters')
  const ds = useDsLabels()
  const locale = useLocale()
  const phone = useListAsCards()
  const { spec } = filter
  const [term, setTerm] = useTerm(filter)
  const read = readFilter({ spec, term }, host.can)
  const lost = unusable(read)
  const fields = useMemo(() => fieldsFor(spec, host.can), [spec, host])

  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(host.readOpen(spec.list)), [host, spec.list])
  const [touched, setTouched] = useState(false)
  const [full, setFull] = useState(false)

  // What is typed and does not filter yet (half a date, half an amount).
  const [typed, setTyped] = useState<Readonly<Record<string, readonly [string, string]>>>({})
  // Each field waits by itself: an amount typed right before a date still filters.
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const stopAll = () => {
    timers.current.forEach((timer) => clearTimeout(timer))
    timers.current.clear()
  }
  useEffect(() => stopAll, [])
  const latest = useRef(term)
  latest.current = term
  // A field the term asks otherwise now (typed, picked, Back) shows the term; what is half typed in another field stays.
  const before = useRef(term)
  useEffect(() => {
    const was = before.current
    before.current = term
    setTyped((current) => stillTyped(current, was, term))
  }, [term])

  const ask = (key: string, next: Ask | null) => {
    clearTimeout(timers.current.get(key))
    const changed = withAsk(latest.current, key, next)
    setFull(!fits(changed))
    if (!fits(changed)) return
    latest.current = changed // two fields may ask before the page draws again
    setTerm(changed)
  }
  const type = (key: string, from: string, to: string, next: () => Ask | null | undefined) => {
    setTyped((current) => ({ ...current, [key]: [from, to] }))
    clearTimeout(timers.current.get(key))
    timers.current.set(
      key,
      setTimeout(() => {
        const asked = next()
        if (asked !== undefined) ask(key, asked)
      }, TYPED_MS),
    )
  }

  const ownKeys = Object.keys(filter.own ?? {}).join()
  const choiceFields = useMemo(() => fields.filter((field): field is ChoiceField => field.kind === 'choice' && !field.values && !ownKeys.split(',').includes(field.key)), [fields, ownKeys])
  const pickedOf = (key: string) => (read.asks.get(key) as ChoiceAsk | undefined)?.values ?? []
  const choices = useChoices(host, spec.list, choiceFields, pickedOf, phone ? touched : open, filter.party)

  const labels = useMemo<FilterBarLabels>(
    () => ({
      show: t('bar.show'),
      hide: t('bar.hide'),
      toggleName: (isOpen) => t(isOpen ? 'bar.hideName' : 'bar.showName'),
      filters: t('bar.filters'),
      filtersButton: (on) => t('bar.button', { count: on }),
      on: (count) => t('bar.on', { count }),
      clear: t('bar.clear'),
      nothingToClear: t('bar.nothingToClear'),
      done: t('bar.done'),
      close: ds.modal.close,
      all: ds.multiSelect.all,
      selected: ds.multiSelect.selected,
      picker: ds.multiSelect,
      day: (iso) => dayInWords(iso, locale),
      window: (from, to) => {
        const day = (iso: string) => dayInWords(iso, locale)
        return from && to ? t('bar.window', { from: day(from), to: day(to) }) : from ? t('bar.windowFrom', { from: day(from) }) : t('bar.windowTo', { to: day(to) })
      },
      // A box keeps its name while one types: without the days the label says.
      from: (field) => t('bar.from', { field: withoutDays(field) }),
      to: (field) => t('bar.to', { field: withoutDays(field) }),
      min: t('bar.min'),
      max: t('bar.max'),
      minimum: (field) => t('bar.minimum', { field }),
      maximum: (field) => t('bar.maximum', { field }),
    }),
    [t, ds, locale],
  )

  const dimensions = fields.filter((field) => !filter.hide?.includes(field.key) || read.asks.has(field.key)).flatMap((field): FilterDimension[] => {
    const label = filter.labels?.[field.key] ?? t(`field.${field.key}`)
    if (field.kind === 'choice') {
      const value = [...pickedOf(field.key)]
      const onChange = (next: string[]) => {
        const values = field.one && next.length > 1 ? next.filter((entry) => !value.includes(entry)).slice(0, 1) : next
        ask(field.key, values.length > 0 ? { kind: 'choice', values } : null)
      }
      if (field.values) return [{ key: field.key, label, kind: 'multiselect', options: field.values.map((entry) => ({ value: entry, label: filter.words[field.key]?.(entry) ?? (entry === 'yes' || entry === 'no' ? t(entry) : entry) })), value, onChange }]
      const rows = filter.own?.[field.key]
      const { choices: found, more, state }: Read = rows === undefined ? choices.of(field.key) : { choices: rows ?? [], more: false, state: rows ? 'ready' : 'waiting' }
      const option = (choice: FilterChoice) => ({ value: choice.value, label: choice.names?.[locale] ?? filter.says?.[field.key]?.(choice.value) ?? choice.label })
      const named = value.filter((entry) => !found.some((choice) => choice.value === entry)).flatMap((entry) => choices.nameOf(field.key, entry) ?? [])
      // A pick of a whole list that no row has any more (another site, a newer plan) stays there to take out, as "Not in this list now".
      const gone = rows ? value.filter((entry) => !rows.some((choice) => choice.value === entry)).map((entry) => ({ value: entry, label: t('gone') })) : []
      const options = [...[...found, ...named].map(option), ...gone]
      const heldReason = options.length > 0 || more ? null : state === 'waiting' ? t('reading') : state === 'failed' ? t('failed') : t('nothing')
      return [{ key: field.key, label, kind: 'multiselect', options, value, onChange, searchable: true, heldReason, ...(more ? { onSearch: (q: string) => choices.search(field.key, q) } : {}) }]
    }
    if (field.kind === 'day') {
      const now = read.asks.get(field.key) as DayAsk | undefined
      const [from, to] = typed[field.key] ?? [now?.from ?? '', now?.to ?? '']
      return [
        {
          key: field.key,
          label,
          kind: 'multiselect',
          options: field.words.map((word) => ({ value: word, label: t(`day.${word}`) })),
          value: [...(now?.words ?? [])],
          // Words or a window: picking one takes the other away, so the line never says two deadlines.
          onChange: (next) => ask(field.key, next.length > 0 ? { kind: 'day', words: next as DayWord[], from: null, to: null } : null),
        },
        {
          key: `${field.key}.window`,
          // The two boxes are the browser's: they write a day in ITS order (05/12 is the 12th of May in one set to American English), whatever the
          // page speaks. So what the list asks stands beside their name in words; the closed bar says it by itself.
          label: withDays(t('fromTo', { field: label }), (open || phone) && (now?.from || now?.to) ? labels.window(now.from ?? '', now.to ?? '') : null),
          kind: 'dateRange',
          from,
          to,
          wide: true,
          onChange: (a, b) =>
            type(field.key, a, b, () => {
              const days = windowTyped(a, b)
              return days ? (days.from || days.to ? { kind: 'day', words: [], ...days } : null) : undefined
            }),
        },
      ]
    }
    const { kind } = field
    const now = read.asks.get(field.key) as RangeAsk | undefined
    const [min, max] = typed[field.key] ?? [boundText(now?.min ?? null, kind, locale === 'it'), boundText(now?.max ?? null, kind, locale === 'it')]
    const said = (bound: string) => {
      const value = rangeTyped(bound, '', kind)?.min
      return value === null || value === undefined ? bound : kind === 'amount' ? (filter.currency ? formatMoney(value / 100, filter.currency, locale) : new Intl.NumberFormat(locale).format(value / 100)) : bound
    }
    return [
      {
        key: field.key,
        label,
        kind: 'range',
        min,
        max,
        format: said,
        ...(kind === 'amount' ? { inputClassName: 'fw-money-input' } : {}),
        onChange: (a, b) =>
          type(field.key, a, b, () => {
            const range = rangeTyped(a, b, kind)
            return range ? (range.min !== null || range.max !== null ? { kind, ...range } : null) : undefined
          }),
      },
    ]
  })

  const frame = useRef<HTMLDivElement>(null)
  // The page's title is level 1 and the bar stands right under it: its heading is level 2 for who listens (the design system draws it as level 3).
  useLayoutEffect(() => {
    frame.current?.querySelector('.nds-fpanel-head > h3')?.setAttribute('aria-level', '2')
  })
  const clear = () => {
    stopAll()
    setTyped({})
    setFull(false)
    setTerm('')
    // Clear goes off with the last filter: the keyboard stays in the bar, on its title line (a phone's sheet keeps its own).
    if (frame.current?.contains(document.activeElement)) frame.current.querySelector<HTMLElement>('button[aria-expanded]')?.focus()
  }

  return (
    <div ref={frame} className="fw-filters" onFocusCapture={() => setTouched(true)} onPointerDownCapture={() => setTouched(true)}>
      <FilterBar
        layout={phone ? 'inline' : 'panel'}
        dimensions={dimensions}
        activeCount={read.asks.size + lost}
        onClear={clear}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          host.writeOpen(spec.list, next)
          if (next) choices.retry()
        }}
        labels={labels}
      />
      {full && <Banner tone="warning" title={t('tooMany')} />}
      {lost > 0 && (
        <Banner
          tone="warning"
          title={t('unavailable', { count: lost })}
          action={
            <Button size="sm" onClick={clear}>
              {t('clearFilters')}
            </Button>
          }
        />
      )}
    </div>
  )
}

/**
 * For a page that draws the bar itself over its own cards or board: what stands in place of the rows — its filters find none, or the link
 * asks a filter this person cannot use. Null: the rows. `found`: how many rows there are (undefined: not read yet).
 */
export function useNoRows(filter: ListFilter, found: number | undefined): { readonly refused: boolean; readonly instead: ReactElement | null } {
  const host = useListFilterHost()
  const refused = !!host && unusable(readFilter(filter, host.can)) > 0
  return { refused, instead: refused || (host && filter.term !== '' && found === 0) ? <NoRowsWithFilters filter={filter} refused={refused} /> : null }
}

/** In place of the rows: nothing matches the filters (or a filter of the link is not available), and the way out. */
export function NoRowsWithFilters({ filter, refused = false }: { filter: Pick<ListFilter, 'onTerm'>; refused?: boolean }) {
  return (
    <WithMessages namespaces={FILTER_NAMESPACES}>
      <NoRows onClear={() => filter.onTerm('')} refused={refused} />
    </WithMessages>
  )
}

function NoRows({ onClear, refused }: { onClear: () => void; refused: boolean }) {
  const t = useT('list-filters')
  const button = useRef<HTMLButtonElement>(null)
  // This box goes with the term: the keyboard goes to the bar's "Filters" button above it first, never to the page's body.
  const clear = () => {
    const back = barButtonBefore(button.current)
    onClear()
    back?.focus()
  }
  return (
    <EmptyState
      title={t(refused ? 'refused.title' : 'none.title')}
      description={t(refused ? 'refused.body' : 'none.body')}
      action={
        <Button ref={button} size="sm" onClick={clear}>
          {t('clearFilters')}
        </Button>
      }
    />
  )
}
