'use client'

/**
 * The state of one filter bar: open or closed (the page keeps it, so it can remember it for the person), which list is open,
 * what "Find a filter" holds, the F key and what Escape closes. `FiltersButton` and `FiltersRow` draw it.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'

import { useNarrow } from '@/design-system/components'
import { focusOnPage, modalOutside } from '@/design-system/grid/hooks/useGridShortcuts'

import { escapeStep, filtersThatAreOn, isFilterKey, type BarFilter, type FilterGroup } from './filterBarModel'

export interface FilterBarOptions {
  groups: readonly FilterGroup[]
  /** Every filter of the page: a design-system dimension plus the `group` it stands in. */
  filters: readonly BarFilter[]
  /** The page keeps this one and remembers it for the person. A phone does not use it: there the filters open in a sheet. */
  open: boolean
  onOpenChange: (open: boolean) => void
  onClear: () => void
  /** The page's own views: "Save as a view" asks for a name and saves what is on the screen. */
  saveView?: { onSave: (name: string) => Promise<unknown>; heldReason?: string | null }
  /** The element that holds the bar and its grid: F works in it and from the page. */
  host: RefObject<HTMLElement | null>
}

/** How long the app waits for the second key after G (`CommandPalette`, "g f" = Outbound). */
const AFTER_G_MS = 1500

const inGrid = (target: EventTarget | null): boolean => target instanceof Element && target.closest('[role="grid"], [role="treegrid"]') !== null

export function useFilterBar({ groups, filters, open, onOpenChange, onClear, saveView, host }: FilterBarOptions) {
  const phone = useNarrow()
  const id = useId()
  const [list, setList] = useState<string | null>(null)
  const [sheet, setSheet] = useState(false)
  const [find, setFind] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const findBox = useRef<HTMLInputElement>(null)
  const startInFind = useRef(false)
  const on = useMemo(() => filtersThatAreOn(groups, filters), [groups, filters])

  const toButton = useCallback(() => button.current?.focus({ preventScroll: true }), [])
  const close = useCallback(() => {
    // The focus never falls off the page with the bar: it goes back to the button that opens it.
    const lost = panel.current?.contains(document.activeElement) || focusOnPage(document.activeElement)
    setList(null)
    setFind('')
    onOpenChange(false)
    if (lost) toButton()
  }, [onOpenChange, toButton])
  /** `byKey`: opened with the keyboard, so the next key can already look for a filter. */
  const toggle = useCallback((byKey: boolean) => {
    if (phone) { setSheet(true); return }
    if (open) { close(); return }
    startInFind.current = byKey
    setList(null)
    onOpenChange(true)
  }, [phone, open, close, onOpenChange])
  useEffect(() => {
    if (open && startInFind.current) findBox.current?.focus({ preventScroll: true })
    startInFind.current = false
  }, [open])

  /** Escape from the page's own keys: true when the bar used it. */
  const escape = useCallback((target: EventTarget | null): boolean => {
    const step = phone ? null : escapeStep({ list: list !== null, open, inGrid: inGrid(target) })
    if (step === 'list') setList(null)
    if (step === 'bar') close()
    return step !== null
  }, [phone, list, open, close])

  const press = useRef(toggle)
  press.current = toggle
  useEffect(() => {
    let gAt = -AFTER_G_MS
    const onKeyDown = (event: KeyboardEvent) => {
      const el = host.current
      const afterG = event.timeStamp - gAt < AFTER_G_MS
      gAt = event.key.toLowerCase() === 'g' ? event.timeStamp : -AFTER_G_MS
      if (!el || !isFilterKey(event, el, { onPage: focusOnPage(event.target), modalOpen: modalOutside(el), afterG })) return
      event.preventDefault()
      press.current(true)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [host])

  return { groups, filters, on, open: open && !phone, phone, id, list, setList, sheet, setSheet, find, setFind, button, panel, findBox, toButton, toggle, close, escape, onClear, saveView }
}

export type FilterBarState = ReturnType<typeof useFilterBar>
