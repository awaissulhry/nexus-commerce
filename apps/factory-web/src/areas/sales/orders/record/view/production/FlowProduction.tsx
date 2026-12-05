'use client'

import { ChevronRight, Clock, Printer, ScanLine } from 'lucide-react'
import { ProgressBar } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { howFarOf } from '../../production/flow-now' // owr-s2-4 step 4
import { DeptChip } from '../../../../../../lib/department/view/DeptChip'
import type { Department } from '../../../../../../lib/department/model'
import type { BasketCard } from '../../../../../../lib/production/baskets-board'
import { useFlowWords } from '../../flow-words'
import './flow-production.css'
import { basketNameOf } from '../../../../../../lib/production/basket-name'

/**
 * owb-of6 step 1 (design plan § 5k; prototype rec.js productionTab) — the Production tab's new doors and the basket rows, drawn in
 * today's sections: Rush (L4: today's "Priority and rush…" — the office priority URGENT), Print again… (S3's window, production.print.start),
 * Place the scan code… (S3's window: production.print.start or the designer on the order), and the Baskets rows from S5's board read
 * (L8: until it answers, the section keeps today's work-order rows). A door this reader may not use is not drawn (the host decides).
 */

/**
 * Rush — a toggle on the order's priority URGENT (L4). owr-a-f8a (row 28; prototype rec.js:445 `aria-pressed`, "Rush" / "Rush: on"): off it
 * says "Rush…" and opens today's dialog on URGENT (the band's ⋯ Set priority… opens the same one: the domain asks why the order is urgent —
 * so the "…" of a window, P's own rule); on it says "Rush: on" and one press sets it back. `held`: why it waits (a write on its way).
 */
export function RushButton({ on, held, onRush }: { readonly on: boolean; readonly held?: string | null; readonly onRush: () => void }) {
  const f = useFlowWords()
  return (
    <Button key="rush" size="sm" variant="secondary" aria-pressed={on} heldReason={held ?? null} onClick={onRush}>
      {/* owr-s2-16 (prototype rec.js:443): the design's outlined Rush with its clock */}
      <Clock size={14} aria-hidden /> {on ? f('owr.now.rushOn') : f('production.rush')}
    </Button>
  )
}

/** Print again… (S3's window: the SAME codes, a reason; never a second first print). */
export function PrintAgainButton({ onOpen }: { readonly onOpen: () => void }) {
  const f = useFlowWords()
  return (
    <Button key="printAgain" size="sm" variant="quiet" onClick={onOpen}>
      <Printer size={14} aria-hidden /> {f('production.printAgain')}
    </Button>
  )
}

/** Place the scan code… (S3's window: where the code sits on each design page). */
export function PlaceScanCodeButton({ onOpen }: { readonly onOpen: () => void }) {
  const f = useFlowWords()
  return (
    <Button key="placeCode" size="sm" variant="quiet" onClick={onOpen}>
      <ScanLine size={14} aria-hidden /> {f('production.placeCode')}
    </Button>
  )
}

/** The words of a basket's state (Working · Paused · Waiting; anything else as its own word). */
const STATES = ['WORKING', 'PAUSED', 'WAITING', 'READY'] as const
export const basketStateKeyOf = (state: string | null | undefined): string | null => (state && (STATES as readonly string[]).includes(state.toUpperCase()) ? `baskets.state.${state.toUpperCase()}` : null)

/**
 * owr-s2-4 step 4 (O11, M-3; prototype rec.js productionTab › Baskets) — the design's Baskets TABLE: Basket · Piece · Where it is · How far
 * (a bar and "Step k of n" / "All n steps done") · Worker · Open. Where it is: the department chip (or Ready to ship), Working / Paused /
 * Waiting, late, "Set by hand". Worker: the name S5's office read gives, else "—". No price.
 * owr-ord-fin1 (P/rec.js:450-453, office.js:173-179): the code and the row's last button open the office basket window (Move it to, Give
 * it to, Problem solved, Print its card and pages again…) — the Baskets board's own (production/baskets/BasketWindowHost), never the
 * work order's page; the button says "Move or give…" for who may move or give a basket, "Open" for the others.
 */
export function BasketRows({
  baskets,
  mayMove,
  onOpen,
  shipped = false,
  pieceOf,
}: {
  readonly baskets: readonly { readonly card: BasketCard; readonly dept: Department | null }[]
  /** owr-ord-fin1: who may move or give a basket ("Move or give…"; else "Open"). */
  readonly mayMove: boolean
  /** owr-ord-fin1: open the basket window. */
  readonly onOpen: (card: BasketCard) => void
  /** owr-s5-f3 (row 19; P rec.js productionTab `b.shipped ? lifeChip({ life:'shipped' })`): the order went out whole — a ready basket says Shipped. */
  readonly shipped?: boolean
  /**
   * owr-a-f15b (F15 W10; P rec.js:43 pieceName → :61 lineLabel): the Piece of a basket — the name of its order line ("Race suit 1"), found by
   * the card's `salesOrderLineId`; null or absent: the card's own label, as before.
   */
  readonly pieceOf?: (card: BasketCard) => string | null
}) {
  const f = useFlowWords()
  const openWords = mayMove ? f('owr.baskets.moveOrGive') : f('owr.baskets.open')
  return (
    <div className="fw-flow-btable-wrap">
      <table className="fw-flow-btable" aria-label={f('baskets.label')}>
        <thead>
          <tr>
            <th scope="col">{f('owr.baskets.basket')}</th>
            <th scope="col">{f('owr.baskets.piece')}</th>
            <th scope="col">{f('owr.baskets.where')}</th>
            <th scope="col">{f('owr.baskets.howFar')}</th>
            <th scope="col">{f('owr.baskets.worker')}</th>
            <th scope="col">
              <span className="nds-vh">{f('owr.baskets.open')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {baskets.map(({ card, dept }) => {
            const state = basketStateKeyOf(card.state)
            const far = howFarOf(card, dept === null)
            return (
              <tr key={card.bundleId}>
                <td className="fw-flow-btable-code">
                  {card.code ? (
                    <Button size="sm" variant="link" inline className="fw-flow-btable-codebtn" onClick={() => onOpen(card)}>
                      {/* owr-s5-f3 (look18 N4; P rec.js productionTab "B-0405"): the basket's name, as the floor and the printed card */}
                      {basketNameOf(card.code)}
                    </Button>
                  ) : (
                    '—'
                  )}
                </td>
                <td data-label={f('owr.baskets.piece')}>{pieceOf?.(card) ?? card.label ?? '—'}</td>
                <td data-label={f('owr.baskets.where')}>
                  <span className="fw-flow-btable-where">
                    {dept ? <DeptChip dept={dept} /> : <Tag tone="success">{f(shipped ? 'owr.baskets.shipped' : 'baskets.ready')}</Tag>}
                    {dept && state ? <Tag tone={card.state?.toUpperCase() === 'WORKING' ? 'info' : card.state?.toUpperCase() === 'PAUSED' ? 'warning' : 'neutral'}>{f(state)}</Tag> : null}
                    {card.late ? <Tag tone="danger">{f('baskets.late', { count: card.late.days, days: card.late.days })}</Tag> : null}
                    {card.byHand ? <Tag tone="neutral">{f('baskets.byHand')}</Tag> : null}
                  </span>
                </td>
                <td data-label={f('owr.baskets.howFar')} className="fw-flow-btable-far">
                  <ProgressBar value={far.pct} height={6} ariaLabel={f('owr.baskets.howFar')} />
                  <small>{far.words ? (far.words.kind === 'done' ? f('owr.baskets.allDone', { count: far.words.n, n: far.words.n }) : f('owr.baskets.stepOf', { k: far.words.k, n: far.words.n })) : '—'}</small>
                </td>
                {/* owr-s5-f3 (row 20; the lead 12-03 (a)): a basket someone works while the law keeps the name says so — never "—" */}
                <td data-label={f('owr.baskets.worker')}>{card.worker?.name ?? (card.workerHidden ? f('owr.baskets.someone') : '—')}</td>
                <td className="fw-flow-btable-open">
                  {card.code ? (
                    <Button size="sm" variant="secondary" onClick={() => onOpen(card)} aria-label={`${openWords} · ${basketNameOf(card.code)}`}>
                      <ChevronRight size={14} aria-hidden /> {openWords}
                    </Button>
                  ) : null}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
