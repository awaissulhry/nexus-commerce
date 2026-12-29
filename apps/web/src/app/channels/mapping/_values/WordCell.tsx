'use client'

import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Input } from '@/design-system/primitives'
import { Press } from '../../../marketing/content/_parts/Press'
import type { ValueCell } from '../../_lib/types'
import s from './values.module.css'

/** One word of the list: press it, type, Enter. An empty box takes your word away again. */
export function WordCell({ label, cell, proposed, placeholder, held, onSave }: { label: string; cell: ValueCell; /** What AI or another list proposes; not saved. */ proposed?: { word: string; from: string }; placeholder: string; held: string | null; onSave: (word: string | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft !== null) {
    const done = () => { const next = draft.trim(); setDraft(null); const now = cell.state === 'list' ? cell.word : null; if ((next || null) !== now) onSave(next || null) }
    return <Input size="sm" autoFocus aria-label={label} value={draft} maxLength={120} placeholder={placeholder} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={done}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(); if (e.key === 'Escape') setDraft(null) }} />
  }
  const missing = cell.state === 'missing'
  const why = proposed ? `From ${proposed.from}. Not saved yet. Press to change it` : missing ? `Now the buyer reads our word: ${placeholder}` : cell.state === 'known' ? 'Nexus writes this word by itself. Press to write your own' : cell.unseen ? 'AI wrote this word and nobody looked at it yet. It is in use' : undefined
  if (cell.state === 'notUsed') return <span className={s.word} data-state="notUsed" title="This market takes free text here and gets our word. The list is not used">our word</span>
  return (
    <Press className={s.press} heldReason={held} title={why} aria-label={`${label}: ${proposed?.word ?? cell.word ?? 'missing'}`} onClick={() => setDraft(proposed?.word ?? cell.word ?? '')}>
      <span className={s.word} data-state={proposed ? 'ai' : cell.state}>{(proposed || cell.unseen) && <Sparkles size={11} aria-hidden />}<span>{proposed?.word ?? cell.word ?? 'Missing'}</span></span>
    </Press>
  )
}
