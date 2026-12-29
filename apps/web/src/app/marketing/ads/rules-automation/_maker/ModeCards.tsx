'use client'

/** The four ways a rule runs. Auto opens when the server says so; the page only shows how far the rule is. */
import { ProgressBar } from '@/design-system/components'
import { RadioCard, Tag } from '@/design-system/primitives'
import { AUTO_RULE, type AutoState, type Mode } from './mode'

export function ModeCards({ mode, onMode, auto, fresh, readOnly }: { mode: Mode; onMode: (m: Mode) => void; auto: AutoState; /** A new rule: "Ask me" is the good start. */ fresh: boolean; readOnly?: boolean }) {
  const card = (m: Mode, title: React.ReactNode, says: React.ReactNode, closed?: boolean) => (
    <RadioCard name="rule-mode" checked={mode === m} selected={mode === m} disabled={readOnly || closed} onChange={() => { if (!closed) onMode(m) }} title={title} description={says} />
  )
  return (
    <div className="ads-modes" role="radiogroup" aria-label="How it runs">
      {card('OFF', 'Off', 'Does nothing.')}
      {card('WATCH', 'Watch', 'Notes what it would do. Changes nothing.')}
      {card('ASK', fresh ? <>Ask me <Tag tone="info">Good start</Tag></> : 'Ask me', 'Shows you each change. You say yes or no.')}
      {card('AUTO', 'Auto', <>{auto.says ?? AUTO_RULE}{!auto.open && auto.progress != null && <span className="ads-open"><ProgressBar value={auto.progress} ariaLabel="How far this rule is on its way to Auto" /></span>}</>, !auto.open)}
    </div>
  )
}
