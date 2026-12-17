'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ApiClient } from '../../api/client'
import { START_LAYOUT, type GridLayout } from '../../lines-grid/labels'
import { useReturnsWords } from '../words'
import { readCustomers } from './api'
import { NewReturnFrame, type CustomersRead } from './NewReturnFrame'
import { NewReturnLines } from './NewReturnLines'
import { useReturnDraft } from './use-return-draft'

/**
 * s4 (N29) — the ONE window "New return or claim", both doors. A page mounts it once: `const ask = useNewReturnWindow(door, onSent)`, draws
 * `ask.element`, and opens it with `ask.open()` (the button, `c`, `?start=…`); an order's line may seed it with its order. Made small it stays
 * at the bottom of the page; shut it draws nothing and the draft stays on this device.
 */
export type NewReturnDoor =
  | { readonly door: 'portal'; readonly api: ApiClient; readonly person: string; readonly seesPrices: boolean; readonly offline: boolean }
  | { readonly door: 'office'; readonly api: ApiClient; readonly person: string; readonly seesPrices: boolean; readonly offline: boolean; readonly companyId: string; readonly readsCustomers: boolean }

/** What was sent: the case the page opens or flashes ("Case #7", "R-2026-0041"). */
export interface NewReturnSent {
  readonly id: string
  readonly number: string
}

export interface NewReturnWindow {
  readonly open: (seed?: { readonly orderId?: string | null }) => void
  readonly isOpen: boolean
  readonly element: ReactNode
}

export function useNewReturnWindow(door: NewReturnDoor, onSent: (sent: NewReturnSent) => void): NewReturnWindow {
  const { t, locale } = useReturnsWords()
  const [mode, setMode] = useState<'shut' | 'open' | 'small'>('shut')
  const [seedOrderId, setSeedOrderId] = useState<string | null>(null)
  const desk = useReturnDraft(door, mode !== 'shut')
  const customers = useCustomers(door, mode === 'open')
  const [layout, setLayout] = useColumnLayout(`fw.returns-new.columns:${door.door}:${door.person}`)

  const open = useCallback<NewReturnWindow['open']>((seed) => {
    setSeedOrderId(seed?.orderId ?? null)
    setMode('open')
  }, [])
  const onSeeded = useCallback(() => setSeedOrderId(null), [])

  const element =
    mode === 'shut' ? null : (
      <NewReturnFrame
        door={door.door}
        desk={desk}
        seesPrices={door.seesPrices}
        offline={door.offline}
        t={t}
        locale={locale}
        customers={customers.read}
        onCustomersAgain={customers.again}
        small={mode === 'small'}
        onSmall={(small) => setMode(small ? 'small' : 'open')}
        seedOrderId={seedOrderId}
        onSeeded={onSeeded}
        lines={(host) => <NewReturnLines host={host} layout={layout} onLayout={setLayout} />}
        onClose={() => setMode('shut')}
        onSent={onSent}
      />
    )
  return { open, isOpen: mode === 'open', element }
}

/** The customers the office may choose, read when the window first opens. */
function useCustomers(door: NewReturnDoor, on: boolean): { readonly read: CustomersRead; readonly again: () => void } {
  const { api } = door
  const may = door.door === 'office' && door.readsCustomers
  const [read, setRead] = useState<CustomersRead>('reading')
  const [turn, setTurn] = useState(0)
  const done = useRef(false)
  useEffect(() => {
    if (!on || !may || done.current) return
    const stop = new AbortController()
    setRead('reading')
    readCustomers(api, stop.signal).then(
      (found) => {
        if (stop.signal.aborted) return
        done.current = true
        setRead(found)
      },
      () => !stop.signal.aborted && setRead('failed'),
    )
    return () => stop.abort()
  }, [api, may, on, turn])
  return useMemo(() => ({ read: may ? read : 'none', again: () => setTurn((count) => count + 1) }), [may, read])
}

/** The rows' columns as this person set them, kept on this device (a remembered convenience: any failure is the columns as they start). */
function useColumnLayout(key: string): [GridLayout, (next: GridLayout) => void] {
  const [layout, setLayout] = useState<GridLayout>(START_LAYOUT)
  useEffect(() => {
    try {
      setLayout(layoutKept(window.localStorage.getItem(key)))
    } catch {
      // no storage here (a private window): the columns as they start
    }
  }, [key])
  const change = useCallback(
    (next: GridLayout) => {
      setLayout(next)
      try {
        window.localStorage.setItem(key, JSON.stringify(next))
      } catch {
        // kept for this visit only
      }
    },
    [key],
  )
  return [layout, change]
}

/** What was kept, read back; an old or broken value is the columns as they start. */
export function layoutKept(kept: string | null): GridLayout {
  const names = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === 'string')
  try {
    const value = JSON.parse(kept ?? 'null') as Partial<GridLayout> | null
    if (!value || !names(value.order) || !(value.hidden === null || names(value.hidden)) || typeof value.labels !== 'object' || value.labels === null || !names(Object.values(value.labels))) return START_LAYOUT
    return { hidden: value.hidden ?? null, order: value.order, labels: value.labels }
  } catch {
    return START_LAYOUT
  }
}
