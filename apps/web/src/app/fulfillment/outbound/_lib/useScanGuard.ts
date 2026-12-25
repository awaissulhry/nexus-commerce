'use client'

/**
 * Outbound — binds `scanGuard.ts` to a page with single-letter keys. Give the `run` of every such key through the answer:
 *
 *   const alone = useScanGuard({ enabled: !!shipment, onScan: countCode })
 *   useGridShortcuts(hostRef, [{ key: 'p', label: 'Print', run: alone(() => void print()) }], { fromPage: true })
 *
 * The key then runs a quarter of a second later, and only when it stood alone. A code scanned meanwhile goes to `onScan`
 * (without one it is only kept away from the keys). A focused text field and an open window keep all their keys.
 */
import { useCallback, useEffect, useRef } from 'react'
import type { GridShortcut } from '@/design-system/grid'
import { createScanGuard, KEY_PAUSE_MS } from './scanGuard'

const FIELD = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="spinbutton"]'

type Run = GridShortcut['run']

/** Every single-letter key of a list, given through the guard. Keys that move while they are held (j, k) stay as they are. */
export const aloneKeys = (alone: (run: Run) => Run, keys: readonly GridShortcut[]): GridShortcut[] =>
  keys.map((key) => (key.key.length === 1 && !key.repeat ? { ...key, run: alone(key.run) } : key))

export function useScanGuard({ enabled, onScan }: { enabled: boolean; onScan?: (code: string) => void }): (run: Run) => Run {
  const latest = useRef(onScan)
  latest.current = onScan
  const waits = useRef<number | null>(null)
  const stop = useCallback(() => { if (waits.current !== null) window.clearTimeout(waits.current); waits.current = null }, [])

  useEffect(() => {
    if (!enabled) return
    const guard = createScanGuard()
    const press = (event: KeyboardEvent) => {
      const at = event.target instanceof Element ? event.target : null
      // A key that is held down repeats as fast as a scanner types; a scanner never repeats.
      if (event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || at?.closest(FIELD) || document.querySelector('[aria-modal="true"], dialog[open]')) { guard.reset(); return }
      const step = guard.key(event.key, event.timeStamp)
      if (!step.together) return
      stop()
      event.preventDefault()
      event.stopImmediatePropagation()
      if (step.code) latest.current?.(step.code)
    }
    document.addEventListener('keydown', press, true)
    return () => { stop(); document.removeEventListener('keydown', press, true) }
  }, [enabled, stop])

  return useCallback((run) => (event) => {
    stop()
    const wait = (from: number) => {
      waits.current = window.setTimeout(() => {
        // The page was busy: letters may still wait in the queue behind this timer. Give them their turn first.
        if (performance.now() - from > KEY_PAUSE_MS * 1.5) { wait(performance.now()); return }
        waits.current = null
        run(event)
      }, KEY_PAUSE_MS)
    }
    wait(performance.now())
  }, [stop])
}
