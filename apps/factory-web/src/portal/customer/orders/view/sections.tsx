'use client'

import { Children } from 'react'
import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { Card, DetailPopover } from '@nexus/ui/components'
import { headButtonsOf } from '../../../../lib/record-sections/model'
import { usePageWords } from '../page-words'
import './sections.css'

/**
 * owb-po-lm4 (LOOK MATCH; prototype rec.js `sec()` / `answerLine()` / `secFlow()`) — the design's section head on the order page's
 * Money, Shipments and Files tabs: a card with a tinted icon tile, the title, a count chip, at most three buttons and ONE ⓘ, then ONE
 * answer line and the body; an empty section is its answer line alone. A tab starts with ONE answer line (a tinted card with its icon).
 *
 * A STAND-IN, by the S1 lead's word: S2's owb-of-lm2 gives the shared kit (`lib/record-sections/Kit.tsx`) the same marks (`Section`
 * with `icon` · `tone` · `count`, `AnswerLine`, `SECTION_TONES`). Once it is on main this file becomes re-exports of the kit and
 * sections.css goes. Its ⓘ reads the order page's own words (the portal loads no office catalogue). Draws its props; fetches nothing.
 */

/** A sentence of the catalogue with its strong words marked `**…**` (the design's `<b>` in an answer line), drawn bold. */
export function rich(text: string): ReactNode {
  const parts = text.split('**')
  if (parts.length < 3) return text
  return <>{parts.map((part, index) => (index % 2 === 1 ? <b key={index}>{part}</b> : part))}</>
}

/** The first letter upper-cased (a sentence built from parts: "deposit … · the rest …" → "Deposit … · the rest …"). */
export const capital = (text: string): string => (text ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text)

/** The ten DS group tones (light and dark: `--nds-grid-tone-<tone>-{bg,fg,rule}`). */
export const SECTION_TONES = ['slate', 'blue', 'emerald', 'yellow', 'orange', 'red', 'violet', 'pink', 'cyan', 'purple'] as const
export type SectionTone = (typeof SECTION_TONES)[number]

/** A section: the card, its address, the head (tile · title · count · buttons · ⓘ), its answer line, its body. */
export function Section({ id, title, icon, tone = 'slate', count, answer, buttons, info, wide = true, children }: { id: string; title: string; icon: ReactNode; tone?: SectionTone; count?: number | null; answer?: ReactNode; buttons?: readonly ReactNode[]; info?: string; wide?: boolean; children?: ReactNode }): ReactNode {
  const { shown } = headButtonsOf(buttons ?? [])
  const headId = `fw-pord-sec-h-${id}`
  return (
    <section id={id} className={`fw-pord-sec${wide ? ' is-wide' : ''}`} aria-labelledby={headId}>
      <Card padded>
        <div className="fw-pord-sec-body">
          <div className="fw-pord-sec-head">
            <span className={`fw-pord-sec-tile fw-pord-tone-${tone}`} aria-hidden="true">
              {icon}
            </span>
            <h2 className="fw-pord-sec-h2" id={headId}>
              {title}
            </h2>
            {count == null || count === 0 ? null : <span className="fw-pord-sec-n">{count}</span>}
            <span className="fw-pord-sec-acts">
              {Children.toArray(shown)}
              {info ? <InfoButton section={title}>{info}</InfoButton> : null}
            </span>
          </div>
          {answer ? <p className="fw-pord-sec-answer">{answer}</p> : null}
          {children}
        </div>
      </Card>
    </section>
  )
}

/** The section's ONE ⓘ: what it means (a DS toggletip on a square icon button). */
function InfoButton({ section, children }: { section: string; children: ReactNode }) {
  const page = usePageWords()
  const label = page('sec.about', { section })
  return (
    <DetailPopover trigger={<Info size={16} aria-hidden />} triggerLabel={label} triggerClassName="nds-btn icon fw-pord-sec-info" label={label} hoverDelay={0}>
      <div className="fw-pord-sec-tip">{children}</div>
    </DetailPopover>
  )
}

/** A tab's ONE answer line: its icon tile, the sentence, the tab's own doors at its end. */
export function AnswerLine({ icon, tone = 'slate', children, doors }: { icon: ReactNode; tone?: SectionTone; children: ReactNode; doors?: ReactNode }): ReactNode {
  return (
    <div className={`fw-pord-ans fw-pord-tone-${tone}`}>
      <span className="fw-pord-ans-i" aria-hidden="true">
        {icon}
      </span>
      <p className="fw-pord-ans-p">{children}</p>
      {doors ? <span className="fw-pord-ans-d">{doors}</span> : null}
    </div>
  )
}

/** Two columns, each from the top (a short card is never stretched); a wide section spans both; one column in a narrow room. */
export function Flow({ children }: { children: ReactNode }): ReactNode {
  return <div className="fw-pord-flow">{children}</div>
}

/** A row of a section (a payment step, a shipment, an ask): its icon, its words, its chip and its button at the end. */
export function Row({ id, icon, mine = false, children, end }: { id?: string; icon: ReactNode; mine?: boolean; children: ReactNode; end?: ReactNode }): ReactNode {
  return (
    <div id={id} className={`fw-pord-row${mine ? ' is-mine' : ''}`}>
      <span className="fw-pord-row-i" aria-hidden="true">
        {icon}
      </span>
      <span className="fw-pord-row-t">{children}</span>
      {end ? <span className="fw-pord-row-e">{end}</span> : null}
    </div>
  )
}

/** A group of rows under a small capital head with its count ("What you told the factory 1"). */
export function RowGroup({ title, count, children }: { title?: string; count?: number; children: ReactNode }): ReactNode {
  return (
    <div className="fw-pord-rows">
      {title ? (
        <div className="fw-pord-rows-h">
          {title}
          {count ? <span className="fw-pord-sec-n">{count}</span> : null}
        </div>
      ) : null}
      {children}
    </div>
  )
}
