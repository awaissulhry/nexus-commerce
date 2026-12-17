'use client'

import { useCallback, useEffect, useState } from 'react'
import { OPTIONAL_COLUMNS, type ColumnId } from '../../../lib/returns-grid/model'
import { usePortalLive } from '../../shell/frame'
import { isTypingTarget } from '../../shell/model'

/**
 * The containers' small browser helpers (B-W2b-197): whether the page is offline (the browser says so, or the tab's one
 * live channel lost its stream: design offline "No connection — showing what was loaded at 10:42"), a file saved from the
 * page (the CSV of the sheet's cases, built in the browser; nothing is sent anywhere), a tab opened before an answer (so no
 * pop-up blocker stops a PDF that comes later); s4: a key of the page itself and the sheet's columns a person hid.
 */
export function useOffline(): boolean {
  const live = usePortalLive({})
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return !online || live === 'offline'
}

export function saveText(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Opens an address in a new tab from an answer that comes later (the tab is opened first). */
export function openLater(): { go: (url: string) => void; fail: () => void } {
  const tab = typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null
  return {
    go: (url) => {
      if (tab && !tab.closed) tab.location.href = url
      else window.open(url, '_blank', 'noopener')
    },
    fail: () => tab?.close(),
  }
}

/** s4 (N28): a key for the page itself — not typed in a field or in a cell that takes typing, no modifier, no menu or window open. */
export function isPageKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return false
  if ((event.target as HTMLElement | null)?.closest?.('.fw-prs-cell-ed, .ag-cell-inline-editing')) return false
  return document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]') === null
}

/**
 * s4 (N28): the sheet's columns this person hid, kept per person on this device (a remembered convenience, as the orders sheet's;
 * any failure: every column).
 */
export function useHiddenColumns(person: string): [ReadonlySet<ColumnId>, (column: ColumnId, shown: boolean) => void] {
  const key = `fw.portal-returns.hidden:${person}`
  const [hidden, setHidden] = useState<ReadonlySet<ColumnId>>(() => new Set())
  useEffect(() => {
    try {
      setHidden(hiddenColumnsOf(window.localStorage.getItem(key)))
    } catch {
      // no storage here (a private window): every column
    }
  }, [key])
  const change = useCallback(
    (column: ColumnId, shown: boolean) =>
      setHidden((current) => {
        const next = new Set(current)
        if (shown) next.delete(column)
        else next.add(column)
        try {
          window.localStorage.setItem(key, JSON.stringify([...next]))
        } catch {
          // kept for this visit only
        }
        return next
      }),
    [key],
  )
  return [hidden, change]
}

/** What was kept, read back: only columns that may be hidden (an old or broken value hides nothing). */
export function hiddenColumnsOf(kept: string | null): ReadonlySet<ColumnId> {
  try {
    const value: unknown = JSON.parse(kept ?? '[]')
    return new Set(OPTIONAL_COLUMNS.filter((column) => Array.isArray(value) && value.includes(column)))
  } catch {
    return new Set()
  }
}
