'use client'

import { useEffect, useRef } from 'react'
import { createWedgeReader } from '@nexus/ui/floor'

export type ScannerStep = { readonly swallow: false } | { readonly swallow: true; /** What the number was before the scan's first key. */ readonly value: number | null; /** The scan is whole. */ readonly scan: boolean }

/** Tells a scanner's burst of keys from a person's, key by key (`at` in ms, `value` the number as it stands). */
export function scannerGate(): (key: string, at: number, value: number | null) => ScannerStep {
  const reader = createWedgeReader()
  let before: number | null = null
  return (key, at, value) => {
    const step = reader.key(key, at)
    if (step.kind === 'ignore') return { swallow: false }
    if (step.kind === 'char' && !step.burst) {
      // Perhaps the first key of a scan: what the number was is kept until the second one tells.
      before = value
      return { swallow: false }
    }
    return { swallow: true, value: before, scan: step.kind === 'scan' }
  }
}

/**
 * A hand scanner is a fast keyboard: fired while a window asks for a number, its digits would land in that number (a weight on the label
 * that no scale showed). While `on`, a burst of keys is recognised as a scan and swallowed, the number goes back to what it was before its
 * first key, and `onScan` says that a scan was not taken. A person's keys pass as they are.
 */
export function useScannerOff(on: boolean, value: number | null, setValue: (value: number | null) => void, onScan: () => void): void {
  const latest = useRef({ value, setValue, onScan })
  latest.current = { value, setValue, onScan }
  useEffect(() => {
    if (!on) return
    const gate = scannerGate()
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      const step = gate(event.key, event.timeStamp || performance.now(), latest.current.value)
      if (!step.swallow) return
      event.preventDefault()
      event.stopPropagation()
      latest.current.setValue(step.value)
      if (step.scan) latest.current.onScan()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [on])
}
