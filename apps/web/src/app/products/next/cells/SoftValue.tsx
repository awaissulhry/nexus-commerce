'use client'

/**
 * A number that changed under a person's eyes — a sale, another person's edit, a sync — glows for a moment and stays where
 * it is. Only a real change of the SAME row glows: a row that scrolls into view, or a cell AG gives to another product, does
 * not. Nothing moves, and with "reduce motion" nothing glows.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NumericCell, type ICellRendererParams } from '@/design-system/grid'
import styles from './cells.module.css'

const GLOW_MS = 1800

export function SoftValue({ id, value, children }: { id: string; value: unknown; children: ReactNode }) {
  const last = useRef({ id, value })
  const [glow, setGlow] = useState(0)
  useEffect(() => {
    const before = last.current
    last.current = { id, value }
    if (before.id !== id || Object.is(before.value, value)) return
    setGlow((n) => n + 1)
    const timer = setTimeout(() => setGlow(0), GLOW_MS)
    return () => clearTimeout(timer)
  }, [id, value])
  // The key restarts the animation when a second change comes while the first still glows.
  return <span key={glow} className={glow > 0 ? `${styles.soft} ${styles.softOn}` : styles.soft}>{children}</span>
}

/** The DS number cell, soft. */
export function SoftNumericCell(p: ICellRendererParams & Record<string, unknown>) {
  const id = (p.data as { id?: string } | undefined)?.id
  return id ? <SoftValue id={id} value={p.value}><NumericCell {...p} /></SoftValue> : <NumericCell {...p} />
}
