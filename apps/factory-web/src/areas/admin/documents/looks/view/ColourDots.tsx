'use client'

import { useEffect, useRef } from 'react'
import { Plus } from 'lucide-react'
import { useT } from '../../../../../lib/i18n/provider'
import { PAPER_COLOURS } from '../model'

/**
 * The colour of the papers: six that read well as letters and as a band, and any other (`+`: the browser's own colour window). One
 * press takes one; the colour in use has the ring. A colour is the paper's own, so it looks the same in the dark theme.
 */
export function ColourDots({ value, label, disabled = false, onPick }: { readonly value: string | null; readonly label: string; readonly disabled?: boolean; readonly onPick?: (colour: string) => void }) {
  const t = useT('admin-looks')
  const other = useRef<HTMLInputElement>(null)
  const latest = useRef(onPick)
  useEffect(() => {
    latest.current = onPick
  })
  // The browser says `change` once, when its window closes on a colour; React's onChange would answer to every move in it.
  useEffect(() => {
    const input = other.current
    if (!input) return
    const picked = () => latest.current?.(input.value.toLowerCase())
    input.addEventListener('change', picked)
    return () => input.removeEventListener('change', picked)
  }, [])
  const own = value !== null && !(PAPER_COLOURS as readonly string[]).includes(value)
  const shown = value ?? PAPER_COLOURS[0]
  return (
    <div className="fw-lk-dots" role="group" aria-label={label}>
      {[...PAPER_COLOURS, ...(own ? [value] : [])].map((colour) => (
        <button key={colour} type="button" className="fw-lk-dot" style={{ background: colour }} aria-pressed={colour === shown} aria-label={t('colour.one', { colour: t(`colour.name.${(PAPER_COLOURS as readonly string[]).indexOf(colour)}`) })} title={colour} disabled={disabled} onClick={() => colour !== shown && onPick?.(colour)} />
      ))}
      <label className={`fw-lk-dot more${disabled ? ' disabled' : ''}`} title={t('colour.other')}>
        <Plus size={13} aria-hidden />
        <input ref={other} type="color" defaultValue={shown} disabled={disabled} aria-label={t('colour.other')} />
      </label>
    </div>
  )
}
