'use client'

import { ArrowRight, RotateCcw, UserRound, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useT } from '../../../../lib/i18n/provider'
import { BASKET_NS, BasketPic } from '../../parts'
import { DockChip } from '../../dock/BasketDock'
import { basketNameOf } from '../../model'
import type { UndoEntry, UndoSaid } from '../store'
import '../../basket.css'

/**
 * owb-fl6 (design § 5zg "3. Undo"; round 36: also a give) — ONE bar at the foot of every floor page, above the dock: the basket (or
 * "3 baskets"), from → to (a department, Ready to ship, or who had it → who has it now), **Undo**, and a cross that closes it. owr-s5-2
 * step 2 (P/fsteps.js fundoBar `l.give`, undoLast: taken back to nobody): a give that nobody held before has Undo too (this phone takes
 * its give back), until its Undo time is over; then the bar says what was done, with only the cross. After an Undo
 * that came too late: "Somebody moved this basket after you. Your step stays as it is." owb-fl-f1c: an Undo with no network is saved on
 * the phone and says so; a move still waiting on the phone says Undo works once it has gone. owb-fl-lm2b (look match, P/fsteps.js
 * fundoBar `.fundo`): ONE low bar — the number in bold over "from → to" (the departments' pills), Undo and a square cross at the end.
 * owb-fl-lm6 row 24: ONE basket's picture (40 px) at the start of the bar; many baskets: none. owb-fl-lm10 row 24: Undo wears ↻
 * (`RotateCcw`, P `rotate-ccw`, the Steps window's Back). owr-s5-10 step 2 (P/core.js:575 done() → remember(b), fsteps.js:113
 * fundoBar): a worker's Done has the same bar as a move — the basket, from → to, Undo — until its Undo time is over; then only the cross.
 * View only: the floor app runs the Undo.
 */
export interface UndoBarModel {
  readonly entry: UndoEntry | null
  readonly busy: boolean
  readonly said: UndoSaid | null
}

export function UndoBar({ model, onUndo, onClose }: { readonly model: UndoBarModel; readonly onUndo: () => void; readonly onClose: () => void }) {
  const tb = useT(BASKET_NS)
  const { entry } = model
  // owr-s5-2: a give nobody held has Undo too, while its Undo time lasts (the store marks it `expired` after); owr-s5-10: a Done the same.
  const canUndo = entry !== null && (entry.kind === 'move' || (entry.kind === 'give' && entry.backTo !== null) || entry.expired !== true)
  return (
    <div className="fw-bk-undo" role="status" aria-label={tb('undo.label')}>
      {entry?.pic && entry.code ? (
        <span className="fw-bk-undo-pic">
          <BasketPic id={entry.pic.id} code={entry.code} label={entry.pic.label} picture={entry.pic.picture} size="line" now={entry.pic.at} />
        </span>
      ) : null}
      {entry ? (
        <span className="fw-bk-undo-what">
          {/* owr-s5-17 (look row W-82 (4)): the basket's name "B-0001J1" (the paper's), never its card code */}
          <bdi className="fw-bk-code">{entry.kind === 'move' ? (entry.code ? basketNameOf(entry.code) : tb('undo.baskets', { count: entry.count })) : basketNameOf(entry.code)}</bdi>
          <span className="fw-bk-undo-way">
            {entry.kind !== 'give' ? (
              <>
                {entry.from ? <DockChip dept={entry.from} /> : null}
                <ArrowRight className="fw-bk-mirror" aria-hidden="true" />
                {entry.toReady || entry.to ? <DockChip dept={entry.toReady ? null : entry.to} ready={tb('state.READY')} /> : null}
              </>
            ) : (
              <>
                {entry.from ? (
                  <span className="fw-bk-undo-p">
                    <UserRound aria-hidden="true" />
                    <bdi>{entry.from}</bdi>
                  </span>
                ) : null}
                <ArrowRight className="fw-bk-mirror" aria-hidden="true" />
                <span className="fw-bk-undo-p">
                  <UserRound aria-hidden="true" />
                  <bdi>{entry.to}</bdi>
                </span>
              </>
            )}
          </span>
        </span>
      ) : null}
      {model.said ? <span className="fw-bk-undo-said">{tb(`undo.${model.said}`)}</span> : null}
      <span className="fw-bk-undo-acts">
        {canUndo ? (
          <FloorButton size="md" variant="secondary" className="fw-bk-inl" icon={<RotateCcw className="fw-bk-mirror" />} heldReason={model.busy ? tb('homePage.loading') : null} onClick={onUndo}>
            {tb('undo.undo')}
          </FloorButton>
        ) : null}
        <FloorButton size="md" variant="secondary" className="fw-bk-inl fw-bk-sq" icon={<X />} aria-label={tb('undo.close')} onClick={onClose} />
      </span>
    </div>
  )
}
