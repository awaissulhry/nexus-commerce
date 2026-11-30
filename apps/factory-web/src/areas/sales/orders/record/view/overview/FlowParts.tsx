'use client'

import type { ReactNode } from 'react'
import { ArrowRight, FileText, Hourglass, Image as ImageIcon, Lock, Plus, Send, Shirt, Users } from 'lucide-react'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { Banner } from '@nexus/ui/components'
import { MilestoneTracker } from '@nexus/ui/components/MilestoneTracker/index' // owb-of-lm2: the order's five steps
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../../../lib/i18n/format'
import { useLocale } from '../../../../../../lib/i18n/provider'
import { useRecordPicture } from '../../../../../../lib/record-picture/use-record-picture'
import type { ReadPictures } from '../../../../../../lib/record-picture/cache'
import type { PictureSource } from '../../../../../../lib/record-picture/model' // owb-of-lm14
import { DeptStrip } from '../../../../../../lib/department/view/DeptStrip'
import type { Department } from '../../../../../../lib/department/model'
import { OverviewCard } from '../../../../../../lib/record-overview/Overview'
import type { SectionTone } from '../../../../../../lib/record-sections/Kit' // owb-of-lm2
import { useFlowWords } from '../../flow-words'
import { useCellWords } from '../../../../../../lib/order-cells/words' // owb-of-lm2: the nine words of a life (L9)
import { StateChip } from '../../../../../../lib/order-cells/view/StateChip'
import type { TextCard } from '../../band/model'
import './flow-parts.css'

/**
 * owb-of5 step 2 (design plan § 5i, § 5g; prototype rec.js orderBody overview, mockViewer, nextBox, orderTextCard) — the Overview's new
 * parts, drawn in today's cards (the section kit): "Where it is now" gets the mockup (the order's picture as a whole A4 page, never
 * cut), the next box (the next step in plain words) and the departments strip (S5's baskets per department); Order facts gets "On the
 * floor" with Restrict on the floor / Open it to the department (orders.manage: sales and the owner, never the designer); People gets
 * Add people and "Give the graphics to the designer" (the conversation's followers door); a text order gets "The order as it was
 * written". Draws its model; fetches nothing (the picture's read is the container's port).
 */

/** The mockup: the order's picture whole (an A4 page, contain), or one quiet line while there is none. */
export function MockupViewer({ orderId, number, read, source = 'order' }: { readonly orderId: string; readonly number: string; readonly read: ReadPictures | null; /** owb-of-lm14: a Draft/Sent order's picture is its request's (`portalOrder`). */ readonly source?: PictureSource }) {
  const f = useFlowWords()
  const { src } = useRecordPicture({ source, recordId: orderId, read })
  return (
    <figure className="fw-flow-mock">
      {src ? (
        <img src={src} alt={f('mockup.alt', { number })} loading="lazy" />
      ) : (
        <span className="fw-flow-mock-none">
          <ImageIcon size={24} aria-hidden />
          <span>{f('mockup.none')}</span>
        </span>
      )}
    </figure>
  )
}

/** The next step in plain words, by the order's life (prototype nextBox): what happens next and who does it, then the order's three facts. */
export function NextBox({ life, act, facts, tone = 'slate', printsNot = false }: { readonly life: OrderLife; /** owb-of-lm8: the reader does not print (the designer): "Sales prints the pages and starts the work." */ readonly printsNot?: boolean; /** owb-of-lm2: the tile's tone (the life's, as the card's). */ readonly tone?: SectionTone; /** The band's act words when this reader may do it (one door, the band's). */ readonly act?: string | null; /** owb-of-lm2: Pieces · Promised · Open points (prototype nextBox's kv). */ readonly facts?: readonly { readonly label: string; readonly value: string }[] }) {
  const f = useFlowWords()
  return (
    <div className="fw-flow-next" role="note">
      <span className="fw-flow-next-row">
        <span className={`fw-flow-next-i fw-sec-tone-${tone}`} aria-hidden="true">
          <ArrowRight size={15} />
        </span>
        <span className="fw-flow-next-said">
          <span className="fw-flow-next-h">{f('next.title')}</span>
          <span className="fw-flow-next-w">{life === 'CONFIRMED' && printsNot ? f('lm.next.salesPrints') : f(`next.${life}`)}</span>
          {act ? <span className="fw-flow-next-act">{f('next.yours', { act })}</span> : null}
        </span>
      </span>
      {facts && facts.length > 0 ? (
        <dl className="fw-flow-next-kv">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  )
}

/**
 * owb-of-lm2 (LOOK MATCH; prototype ui.js lifeLine) — the order's five steps, Sent · Confirmed · In production · Shipped · Delivered,
 * each done, now or to come (the DS MilestoneTracker, across). The step words are the base's nine (`order-life`, L9: no second word
 * map); "now" in production names the department (`stage`). A draft has none done; a withdrawn order draws no steps.
 */
const LIFE_STEPS = ['SENT', 'CONFIRMED', 'IN_PRODUCTION', 'SHIPPED', 'DELIVERED'] as const
const LIFE_STEP_AT: Record<OrderLife, number> = { DRAFT: -1, SENT: 0, CONFIRMED: 1, IN_PRODUCTION: 2, READY_TO_SHIP: 2, SHIPPED: 3, AT_OUR_WAREHOUSE: 3, DELIVERED: 4, WITHDRAWN: -2 }
export function lifeStepsOf(life: OrderLife): { readonly id: (typeof LIFE_STEPS)[number]; readonly state: 'done' | 'todo'; readonly current: boolean }[] {
  const at = LIFE_STEP_AT[life]
  if (at < -1) return []
  return LIFE_STEPS.map((step, index) => ({ id: step, state: index < at || (index === at && life === 'DELIVERED') ? 'done' : 'todo', current: index === at }))
}
export function LifeSteps({ life, stage }: { readonly life: OrderLife; /** The department the order is in now (production), in words. */ readonly stage?: string | null }) {
  const f = useFlowWords()
  const words = useCellWords()
  const shown = lifeStepsOf(life)
  if (shown.length === 0) return null
  const steps = shown.map((step) => ({
    id: step.id,
    label: words.life(`life.${step.id}`),
    state: step.state,
    current: step.current,
    note: step.current && life === 'IN_PRODUCTION' && stage ? stage : step.current && life !== step.id ? words.life(`life.${life}`) : null,
  }))
  return (
    <MilestoneTracker
      className="fw-flow-life"
      layout="horizontal"
      steps={steps}
      label={f('lm.steps.list')}
      labels={{ list: f('lm.steps.list'), states: { done: f('lm.steps.done'), partly: f('lm.steps.done'), current: f('lm.steps.now'), todo: f('lm.steps.todo'), skipped: f('lm.steps.todo') } }}
    />
  )
}

/**
 * owb-of-lm2 (LOOK MATCH; prototype rec.js whereTable compact) — "Progress by line" inside "Where it is now" while the order is not in
 * production: one row a line — its picture, its name and pieces, and where it is (Not started · Waits for the print · the order's life).
 */
export function LinesWhere({ lines, life, onAll }: { readonly lines: readonly { readonly id: string; readonly name: string; readonly pieces: number; readonly picture: string | null }[]; readonly life: OrderLife; readonly onAll?: ReactNode }) {
  const f = useFlowWords()
  if (lines.length === 0) return null
  const where =
    life === 'DRAFT' || life === 'SENT' ? (
      <Tag tone="neutral">
        <Hourglass size={12} aria-hidden /> {f('lm.where.notStarted')}
      </Tag>
    ) : life === 'CONFIRMED' ? (
      <Tag tone="neutral">
        <Hourglass size={12} aria-hidden /> {f('lm.where.waitsPrint')}
      </Tag>
    ) : (
      <StateChip life={life} />
    )
  return (
    <div className="fw-flow-lw">
      <div className="fw-flow-lw-h">
        <span className="fw-flow-lw-t">{f('lm.where.lines')}</span>
        <span className="fw-sec-n">{lines.length}</span>
        <span className="fw-flow-lw-grow" />
        {onAll}
      </div>
      <table className="fw-flow-lw-table">
        <thead>
          <tr>
            <th>
              <span className="fw-flow-vh">{f('lm.where.picture')}</span>
            </th>
            <th>{f('lm.where.piece')}</th>
            <th>{f('lm.where.where')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id}>
              <td className="fw-flow-lw-pic">{line.picture ? <img src={line.picture} alt="" loading="lazy" /> : <Shirt size={18} aria-hidden />}</td>
              <td className="fw-flow-lw-name">
                {line.name} <span className="fw-so-hint">· {f('lm.where.pieces', { count: line.pieces })}</span>
              </td>
              <td>{where}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * The mockup beside the order's steps, the next box and — in production — the departments strip, else the lines and where each is (the
 * hero of "Where it is now"; one column in a narrow card). owb-of-lm2: the prototype's order (lifeLine · nextBox · deptStrip | whereTable).
 */
export function WhereHero({ orderId, number, read, life, act, departments, stage, facts, lines, tone, printsNot = false, source = 'order', mockup }: { /** owr-s2-4 step 1 (O7): the mockup viewer (each line's design page); absent: the order's ONE picture. */ readonly mockup?: ReactNode; readonly tone?: SectionTone; readonly printsNot?: boolean; /* owb-of-lm14 */ readonly source?: PictureSource; readonly orderId: string; readonly number: string; readonly read: ReadPictures | null; readonly life: OrderLife; readonly act?: string | null; readonly departments: readonly { readonly dept: Department; readonly count: number }[] | null; /* owb-of-lm2 */ readonly stage?: string | null; readonly facts?: readonly { readonly label: string; readonly value: string }[]; readonly lines?: ReactNode }) {
  return (
    <div className="fw-flow-hero">
      {mockup ?? <MockupViewer orderId={orderId} number={number} read={read} source={source} />}
      <div className="fw-flow-hero-side">
        <LifeSteps life={life} stage={stage ?? null} />
        <NextBox life={life} act={act} facts={facts} tone={tone} printsNot={printsNot} />
        {life === 'IN_PRODUCTION' && departments && departments.length > 0 ? <DeptStrip tiles={departments} kind="baskets" /> : null}
        {life !== 'IN_PRODUCTION' ? lines : null}
      </div>
    </div>
  )
}

/** "On the floor": the department sees the order, or only the named workers; Restrict on the floor / Open it to the department. */
export function FloorFact({ restricted, may, busy, problem, onRestrict }: { readonly restricted: { readonly by: string; readonly at: string } | null; readonly may: boolean; readonly busy: boolean; readonly problem: string | null; readonly onRestrict?: (restricted: boolean) => void }) {
  const f = useFlowWords()
  const locale = useLocale()
  return (
    <div className="fw-flow-floor">
      <span className="fw-flow-floor-label">{f('floor.label')}</span>
      <span className="fw-flow-floor-value">
        {restricted ? (
          <>
            <Tag tone="danger">
              <Lock size={12} aria-hidden /> {f('floor.restricted')}
            </Tag>{' '}
            <span className="fw-so-hint">{f('floor.by', { name: restricted.by, at: formatDateTime(restricted.at, { locale }) })}</span>
          </>
        ) : (
          f('floor.open')
        )}
      </span>
      {/* A button you may not use is not drawn (the designer, a reader): only orders.manage (sales and the owner, L6). */}
      {may ? (
        <Button size="sm" variant="quiet" heldReason={busy ? f('floor.busy') : null} onClick={() => onRestrict?.(!restricted)}>
          {restricted ? <Users size={14} aria-hidden /> : <Lock size={14} aria-hidden />} {restricted ? f('floor.lift') : f('floor.restrict')}
        </Button>
      ) : null}
      {problem ? <Banner tone="danger" title={problem === 'restrict.failed' ? f('floor.failed') : problem} /> : null}
    </div>
  )
}

/** People's two doors (prototype: Add people · Give the graphics to the designer): the conversation's followers, where it lives. */
export function PeopleDoors({ onFollowers, designer }: { readonly onFollowers: () => void; /** "Give the graphics to the designer": sales, before the print. */ readonly designer: boolean }) {
  const f = useFlowWords()
  return (
    <div className="fw-flow-peopledoors">
      {/* owb-of-lm2 (prototype rec.js "People"): outline buttons with their icons (+ · picture). */}
      <Button size="sm" variant="secondary" onClick={onFollowers}>
        <Plus size={14} aria-hidden /> {f('people.add')}
      </Button>
      {designer ? (
        <Button size="sm" variant="secondary" onClick={onFollowers}>
          <ImageIcon size={14} aria-hidden /> {f('people.designer')}
        </Button>
      ) : null}
    </div>
  )
}

/** "The order as it was written" (design § 5g): the customer's subject and text, its lines in its own words, its files. */
export function OrderTextCard({ card }: { readonly card: TextCard }) {
  const f = useFlowWords()
  return (
    <OverviewCard title={f('text.title')}>
      <div className="fw-flow-text">
        {card.subject ? <p className="fw-flow-text-subject">{card.subject}</p> : null}
        {card.text ? <p className="fw-flow-text-body">{card.text}</p> : null}
        {card.lines.length > 0 ? (
          <ul className="fw-flow-text-lines" aria-label={f('text.lines')}>
            {card.lines.map((line) => (
              <li key={line.seq}>
                <span className="fw-so-hint">{f('text.line', { seq: line.seq })}</span> {line.words}
              </li>
            ))}
          </ul>
        ) : null}
        {card.files.length > 0 ? (
          <ul className="fw-flow-text-files" aria-label={f('text.files')}>
            {card.files.map((file) => (
              <li key={file.id}>
                <FileText size={14} aria-hidden /> {file.name}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </OverviewCard>
  )
}

/**
 * owb-of7 step 2 (design plan § 5f, § 5zk; prototype office.js designAsk) — "Send the design for approval": ONE `POST /approvals-out`
 * (kind ARTWORK on the order, its picture as the mockup); the state then shows as the band's Design tag (waits / approved / change).
 * Drawn only for who may (band/model.ts maySendDesign: partners.approvals.ask + orders.manage, or the office designer on the order —
 * owb-b8); held in words while the order has no picture or a request waits.
 */
export function SendDesignDoor({ design, onSend }: { readonly design: { readonly state: 'WAITS' | 'APPROVED' | 'CHANGE' | null; readonly may: boolean; readonly held: string | null; readonly busy: boolean; readonly problem: string | null }; readonly onSend?: () => void }) {
  const f = useFlowWords()
  if (!design.may) return null
  return (
    <div className="fw-flow-design">
      <Button size="sm" variant="secondary" heldReason={design.busy ? f('design.busy') : design.held ? f(design.held) : null} onClick={() => onSend?.()}>
        <Send size={14} aria-hidden /> {f('design.send')}
      </Button>
      {design.state ? <span className="fw-so-hint">{f(`design.state.${design.state}`)}</span> : null}
      {design.problem ? <Banner tone="danger" title={design.problem === 'design.failed' ? f('design.failed') : design.problem} /> : null}
    </div>
  )
}
