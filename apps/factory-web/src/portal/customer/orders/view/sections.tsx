'use client'

import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { DetailPopover } from '@nexus/ui/components'
import { Section as KitSection, SectionCount, type SectionTone } from '../../../../lib/record-sections/Kit'
import { usePageWords } from '../page-words'
import './sections.css'

/**
 * owb-po-lm4 (LOOK MATCH; prototype rec.js `sec()` / `answerLine()` / `secFlow()` / `.reqrow`) — the order page's Money, Shipments and
 * Files tabs draw with the ONE section kit (`lib/record-sections/Kit.tsx`, S2's owb-of-lm2 marks: the tinted icon tile, the title, the
 * count chip, the answer line, the tab's answer card, the two-up flow). What this file adds is only what the kit does not have:
 *   Section   the kit's Section with its mark; its ⓘ in the order page's own words (the kit's `InfoTip` reads the office `orders`
 *             catalogue, which the portal does not load), given to the kit's `more` slot
 *   Row       a row of a section (a payment step, a shipment, an ask, a notice): its icon, its words, its chip and button at the end;
 *             `mine` frames the row that waits for you (the design's `.reqrow.mine`)
 *   RowGroup  rows under a small capital head with the kit's count chip
 *   rich      a catalogue sentence with `**…**` drawn bold (the design's `<b>` in an answer line)
 * The tab root carries the kit's `fw-pt` (the room its parts follow). Draws its props; fetches nothing.
 */
export { AnswerLine, SECTION_TONES, type SectionTone } from '../../../../lib/record-sections/Kit'

/** A sentence of the catalogue with its strong words marked `**…**`, drawn bold. */
export function rich(text: string): ReactNode {
  const parts = text.split('**')
  if (parts.length < 3) return text
  return <>{parts.map((part, index) => (index % 2 === 1 ? <b key={index}>{part}</b> : part))}</>
}

/** The first letter upper-cased (a sentence built from parts: "deposit … · the rest …" → "Deposit … · the rest …"). */
export const capital = (text: string): string => (text ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text)

/** The kit's section with the design's mark (icon · tone · count) and an ⓘ in the order page's words. */
export function Section({ id, title, icon, tone = 'slate', count = null, answer, buttons, info, children }: { id: string; title: string; icon: ReactNode; tone?: SectionTone; count?: number | null; answer?: ReactNode; buttons?: readonly ReactNode[]; info?: string; children?: ReactNode }): ReactNode {
  return (
    <KitSection id={id} title={title} icon={icon} tone={tone} count={count} answer={answer} buttons={buttons ?? []} more={info ? <InfoButton section={title}>{info}</InfoButton> : null}>
      {children ?? null}
    </KitSection>
  )
}

/** The section's ONE ⓘ: what it means (a DS toggletip on a square icon button, as the kit's). */
function InfoButton({ section, children }: { section: string; children: ReactNode }) {
  const page = usePageWords()
  const label = page('sec.about', { section })
  return (
    <DetailPopover trigger={<Info size={16} aria-hidden />} triggerLabel={label} triggerClassName="nds-btn icon" label={label} hoverDelay={0}>
      <div className="fw-pt-info">{children}</div>
    </DetailPopover>
  )
}

/** Two columns, each from the top (a short card is never stretched); one column in a narrow room (the kit's flow). */
export function Flow({ children }: { children: ReactNode }): ReactNode {
  return <div className="fw-sec-flow">{children}</div>
}

/** A row of a section: its icon, its words, its chip and its button at the end. */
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
          <SectionCount count={count ?? null} />
        </div>
      ) : null}
      {children}
    </div>
  )
}
