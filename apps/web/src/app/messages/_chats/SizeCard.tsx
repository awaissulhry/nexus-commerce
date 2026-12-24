'use client'

/**
 * On top of a chat when the buyer's answer about a size is understood: what they want, is it here, and the steps THIS
 * channel lets us do. The best step is picked already. A person always presses; the card alone changes nothing.
 */
import { useId, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, ChevronDown, X } from 'lucide-react'
import type { SizeCardView } from '@nexus/shared/messages'
import { SelectableCardGroup } from '@/design-system/components/SelectableCard'
import { Button, Tag } from '@/design-system/primitives'
import { calledAs, calledFirst } from '../_lib/chatModel'
import { momentWords } from '../_lib/timeWords'
import s from './sizeCard.module.css'

export type SizeStepId = SizeCardView['steps'][number]['id']
/** The step that stands picked before anybody touched the card: the best one, or none. Never "the first that is free": that could be "keep the old size". */
export const firstStep = (card: SizeCardView): SizeStepId | null => card.picked ?? card.steps.find((step) => step.best && !step.held)?.id ?? null

function titleOf(card: SizeCardView, buyer: string): string {
  const who = calledFirst(buyer)
  if (card.kind === 'RIGHT') return `${who} says size ${card.ordered} is right.`
  if (card.kind === 'OTHER') return card.wanted ? `${who} wants size ${card.wanted} instead of ${card.ordered}.` : `${who} wants another size than ${card.ordered}.`
  if (card.kind === 'QUESTION') return card.wanted ? `${who} asks about size ${card.wanted}.` : `${who} asks about the size.`
  return `Nexus is not sure what ${calledAs(buyer)} wants.`
}

export function SizeCard({ card, buyer, picked, onPick, onWrong, wrongHeld, onKeep, keepHeld, now, stacked }: {
  card: SizeCardView
  buyer: string
  picked: SizeStepId | null
  onPick: (id: SizeStepId) => void
  onWrong: () => void
  wrongHeld: string | null
  /** Keeps one piece of the wanted size for 24 hours, or gives it back. */
  onKeep: (keep: boolean) => void
  keepHeld: string | null
  now: Date
  /** The steps under each other (a narrow column, a phone). */
  stacked?: boolean
}) {
  const { ordered, wanted, here } = card
  const step = card.steps.find((one) => one.id === picked)
  const [showAfter, setShowAfter] = useState(false)
  const afterId = useId()
  return (
    <section className={stacked ? `${s.card} ${s.stacked}` : s.card} aria-label={titleOf(card, buyer)}>
      <div className={s.head}>
        {wanted && wanted !== ordered && <span className={s.sizes} aria-hidden><span className={s.from}>{ordered}</span><ArrowRight size={13} /><span className={s.to}>{wanted}</span></span>}
        <h3 className={s.title}>{titleOf(card, buyer)}</h3>
        {wanted && here !== null && <Tag tone={here > 0 ? 'success' : 'danger'}><span className={s.stock}>{here > 0 ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />}{here > 0 ? `${wanted} is in stock: ${here} here` : `${wanted} is not here`}</span></Tag>}
        {card.by === 'AI' && <Tag tone="neutral">{card.readBy ?? 'The AI'} read this</Tag>}
        <span className={s.wrong}><Button size="xs" variant="quiet" heldReason={wrongHeld} onClick={onWrong}><X size={13} aria-hidden />Not right</Button></span>
      </div>
      <div className={s.whyRow}>
        <p className={s.why}>{card.why}{!stacked && card.steps.length > 1 && ' Pick what to do.'}</p>
        {card.keep && wanted && (card.keep.until
          ? <span className={s.keep}>1 × {wanted} is kept until {momentWords(card.keep.until, now)}.<Button size="xs" variant="quiet" heldReason={keepHeld} onClick={() => onKeep(false)}>Give it back</Button></span>
          : (here ?? 0) > 0 && <Button size="xs" variant="quiet" heldReason={keepHeld ?? card.keep.held} onClick={() => onKeep(true)}>Keep 1 × {wanted} for 24 h</Button>)}
        {step && step.after.length > 0 && <Button size="xs" variant="quiet" aria-expanded={showAfter} aria-controls={afterId} onClick={() => setShowAfter(!showAfter)}>What happens then<ChevronDown size={13} aria-hidden /></Button>}
      </div>
      {card.steps.length > 0 && (
        <SelectableCardGroup
          label="What to do" mode="single" value={picked} onChange={(id) => { if (id) onPick(id as SizeStepId) }} minCardWidth={stacked ? '100%' : '9rem'} className={s.steps}
          options={card.steps.map((one) => ({
            id: one.id, title: one.title, aside: one.best ? <Tag tone="success">Best</Tag> : undefined, held: one.held,
            ariaLabel: [one.title, one.what, one.warn, one.held].filter(Boolean).join('. '),
            children: (
              <>
                {one.what && <span className={s.what}>{one.what}</span>}
                {(one.held ?? one.warn) && <span className={s.warn}><AlertTriangle size={13} aria-hidden />{one.held ?? one.warn}</span>}
              </>
            ),
          }))}
        />
      )}
      {step && showAfter && (
        <div id={afterId}>
          <ol className={s.after}>{step.after.map((line, i) => <li key={line}><span aria-hidden>{i + 1}</span>{line}</li>)}</ol>
          <p className={s.effect}>{card.effect}</p>
        </div>
      )}
    </section>
  )
}
