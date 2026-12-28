'use client'

/**
 * A link or a mail that does not show all of its numbers: which, and why. Its maker is asked each time, so it can happen later, and the ones
 * of before have no maker at all. Whoever may see money can press, and then it is theirs.
 */
import { Button, Tag } from '@/design-system/primitives'

/** What a link or a mail does not show, as the server says it. */
export interface HiddenHere { numbers: string[]; why: string }

export function MoneyHidden({ hidden, busy, onShow }: { hidden: HiddenHere | null | undefined; busy: boolean; onShow: () => void }) {
  if (!hidden) return null
  return (
    <div className="ads-row tight ads-small">
      <Tag tone="warning">Money hidden</Tag>
      <span className="ads-sub">{hidden.numbers.join(', ')}. {hidden.why}.</span>
      <Button size="xs" heldReason={busy ? 'One moment…' : null} onClick={onShow}>Show money here too</Button>
    </div>
  )
}
