'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import type { Locale } from '../../../../lib/i18n/locales'
import { readStyle, type StyleDetail } from '../../inquiries/api'
import { useFlowWords } from '../record/flow-words'
import { readFactoryTypes } from './api'
import { answered, entriesNowOf, kindOptionsOf, NOTHING_TYPED, pickedWith, withMake, withStyle, type FactoryType, type LineAsk, type LineColour, type LineEntry, type LineFacts, type LinesEntry, type NewProductEntry } from './model'

export interface ConfirmLinesActions {
  readonly onMake: (ask: LineAsk, make: LineEntry['make']) => void
  readonly onStyle: (ask: LineAsk, styleId: string) => void
  readonly onColour: (ask: LineAsk, colour: LineColour) => void
  readonly onEntry: (ask: LineAsk, patch: Partial<Pick<LineEntry, 'size' | 'pieces' | 'sizesText' | 'unitPrice'>>) => void
  readonly onProduct: (group: string, patch: Partial<Pick<NewProductEntry, 'name' | 'kind'>>) => void
  /** Read the colours of a product again. */
  readonly onReadAgain: (styleId: string) => void
}

/** What was typed for the last few orders, in this tab only (never stored). */
const TYPED = new Map<string, LinesEntry>()
const TYPED_KEPT = 5
export function keepTyped(name: string, typed: LinesEntry): void {
  TYPED.delete(name)
  TYPED.set(name, typed)
  for (const old of [...TYPED.keys()].slice(0, Math.max(0, TYPED.size - TYPED_KEPT))) TYPED.delete(old)
}
/** Two names of one order: `<order>:<version>`. */
export const sameOrder = (one: string, other: string): boolean => one.split(':')[0] === other.split(':')[0]
export const typedFor = (name: string): LinesEntry | undefined => TYPED.get(name)

/**
 * Session 2 PR 4 — the lines of both Confirm windows as they are typed (confirm-row/model): what is typed on each line, the colours of every
 * product in use as THIS customer's order may take them (the brand wall), the factory's kinds for a new product. Sends nothing.
 */
export function useConfirmLines(input: { readonly api: ApiClient; readonly companyId: string | null; readonly customerId: string | null; readonly asks: readonly LineAsk[]; readonly mayMake: boolean; readonly locale: Locale; /** What is typed stays under this name (an order at its version) while the app is open: who left to look at something finds it again. */ readonly keepAs?: string | null }): {
  readonly entries: LinesEntry
  readonly facts: LineFacts
  /** The products whose colours could not be read. */
  readonly unread: readonly string[]
  readonly actions: ConfirmLinesActions
  /** The window opens: what was typed for this order before, else nothing. */
  readonly start: () => void
  /** The product and colour of these lines are asked after all (a refusal named them). */
  readonly open: (lineIds: readonly string[]) => void
} {
  const { api, companyId, customerId, asks, mayMake, locale, keepAs = null } = input
  const f = useFlowWords()
  const [typed, setTyped] = useState<LinesEntry>(NOTHING_TYPED)
  const [details, setDetails] = useState<Readonly<Record<string, StyleDetail>>>({})
  const [unread, setUnread] = useState<readonly string[]>([])
  const [types, setTypes] = useState<readonly FactoryType[]>([])
  const entries = useMemo(() => entriesNowOf(asks, mayMake, typed), [asks, mayMake, typed])
  const kinds = useMemo(() => kindOptionsOf(types, (kind) => f(`cr.kinds.${kind}`), locale), [types, f, locale])
  const facts = useMemo((): LineFacts => ({ mayMake, details, kinds }), [mayMake, details, kinds])
  const latest = useRef(entries)
  latest.current = entries
  const latestAsks = useRef(asks)
  latestAsks.current = asks

  // Another customer (another order in the same page): nothing read for the one before is kept.
  const asked = useRef(new Set<string>())
  useEffect(() => {
    asked.current = new Set()
    setDetails({})
    setUnread([])
  }, [api, customerId])
  const read = useCallback(
    (styleId: string) => {
      const reads = asked.current
      if (reads.has(styleId)) return
      reads.add(styleId)
      setUnread((now) => now.filter((id) => id !== styleId))
      readStyle(api, styleId, undefined, customerId).then(
        (detail) => (reads === asked.current ? setDetails((now) => ({ ...now, [styleId]: detail })) : undefined),
        () => {
          reads.delete(styleId)
          if (reads === asked.current) setUnread((now) => [...now.filter((id) => id !== styleId), styleId])
        },
      )
    },
    [api, customerId],
  )
  const inUse = Object.values(entries.lines).flatMap((entry) => (entry.open && entry.make === 'OLD' && entry.styleId ? [entry.styleId] : []))
  const wanted = [...new Set(inUse)].filter((id) => !details[id] && !unread.includes(id)).join(' ')
  useEffect(() => {
    if (wanted && customerId) wanted.split(' ').forEach(read)
  }, [wanted, customerId, read])

  // The kinds only where a new product may be made; not read: the general kinds stay.
  const makes = mayMake && asks.some((ask) => ask.style === null)
  useEffect(() => {
    if (!makes) return
    const abort = new AbortController()
    readFactoryTypes(api, companyId, abort.signal).then(setTypes, () => undefined)
    return () => abort.abort()
  }, [api, companyId, makes])

  const line = useCallback((id: string, change: (entry: LineEntry) => LineEntry) => setTyped((now) => ({ ...now, lines: { ...now.lines, [id]: change(now.lines[id] ?? latest.current.lines[id]!) } })), [])
  const picked = useCallback(
    (ask: LineAsk, change: (entry: LineEntry, of: LineAsk) => LineEntry) =>
      setTyped((now) => ({ ...now, lines: { ...now.lines, ...pickedWith(latestAsks.current, { ...latest.current.lines, ...now.lines }, ask, change) } })),
    [],
  )
  const actions = useMemo(
    (): ConfirmLinesActions => ({
      onMake: (ask, make) => picked(ask, (entry, of) => withMake(entry, of, make)),
      onStyle: (ask, styleId) => picked(ask, (entry) => withStyle(entry, styleId)),
      onColour: (ask, colour) => line(ask.id, (entry) => answered(entry, { colour })),
      onEntry: (ask, patch) => line(ask.id, (entry) => answered(entry, patch)),
      onProduct: (group, patch) => setTyped((now) => ({ ...now, products: { ...now.products, [group]: { ...(now.products[group] ?? latest.current.products[group]!), ...patch } } })),
      onReadAgain: read,
    }),
    [line, picked, read],
  )
  // What was picked belongs to its order: the page may go on to another one with this window's state still here, and then it starts empty.
  const of = useRef(keepAs)
  useEffect(() => {
    if (keepAs === null) return
    const before = of.current
    of.current = keepAs
    if (before !== null && !sameOrder(before, keepAs)) return setTyped((now) => (now === typed ? NOTHING_TYPED : now))
    if (typed !== NOTHING_TYPED) keepTyped(keepAs, typed)
  }, [keepAs, typed])
  const start = useCallback(() => setTyped((keepAs === null ? undefined : typedFor(keepAs)) ?? NOTHING_TYPED), [keepAs])
  const open = useCallback((lineIds: readonly string[]) => lineIds.forEach((id) => (latest.current.lines[id] ? line(id, (entry) => ({ ...entry, open: true })) : undefined)), [line])
  return { entries, facts, unread, actions, start, open }
}
