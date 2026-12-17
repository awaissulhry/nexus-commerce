'use client'

import { ChevronDown, Send } from 'lucide-react'
import { Menu } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useFlowWords } from '../../flow-words'
import type { ProofLine } from '../model'

/**
 * owr-s3-asks (N14 item 7) — "Ask to approve the proof…" beside "Send the design for approval" (Changes › Customer's agreement): one
 * made-to-measure line opens its window; several, the line is chosen first. Nothing without such a line or the right. Fetches nothing.
 */
export function ProofAskDoor({ lines, onAsk }: { readonly lines: readonly ProofLine[]; readonly onAsk?: ((lineId: string) => void) | undefined }) {
  const f = useFlowWords()
  if (lines.length === 0) return null
  if (lines.length === 1)
    return (
      <Button size="sm" variant="secondary" onClick={() => onAsk?.(lines[0]!.id)}>
        <Send size={14} aria-hidden /> {f('proof.ask')}
      </Button>
    )
  return (
    <Menu
      align="right"
      label={
        <>
          {f('proof.ask')} <ChevronDown size={14} aria-hidden />
        </>
      }
      items={lines.map((line) => ({ id: line.id, label: f('proof.line', { seq: line.seq }), onSelect: () => onAsk?.(line.id) }))}
    />
  )
}
