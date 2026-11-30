'use client'

import { ArrowRight, RotateCcw, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import type { Translate } from '../../../../lib/i18n/messages'
import { useT } from '../../../../lib/i18n/provider'
import { FloatLine, useFloatShown } from '../../../frame/view/FloatLine'
import { BASKET_NS, BasketPic } from '../../parts'
import { DockChip } from '../../dock/BasketDock'
import { basketNameOf } from '../../model'
import { WorkerMark } from '../../row-words'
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
 * owr-s5-17 (look rows W-92 (2), W-14 (2); P/fsteps.js:159 move → toast "B-0405 → Quality", P/app.js:194 done → toast "B-0405 →
 * Stitching", P/fplus.js:229 give → toast "B-0405 → Tilde"): with each new change, the short floating line at the top says it for 2.6 s
 * (frame/view/FloatLine) — the basket's name → where it went (the department's short name, Ready to ship, or who has it now); kept on
 * the phone, it says so. On whichever floor page the bar stands (a Done goes home: the line goes on there for the rest of its time).
 * owr-s5-19 step 3 (look rows W-97 (2), S5-13 (2); P/fsteps.js:113 fundoBar `l.give`: `pFace(id, 26)` + the first name in bold): a give's
 * "who had it → who has it" is the floor's person mark (row-words WorkerMark: the letters in their tone + the first name), on one line
 * — "PP Petra → OO Omar" — never a person icon with the whole name cut on a phone.
 */
export interface UndoBarModel {
  readonly entry: UndoEntry | null
  readonly busy: boolean
  readonly said: UndoSaid | null
  /** owr-s5-17: when the entry was put (ms); null or absent: no floating line. */
  readonly at?: number | null
}

/**
 * owr-s5-17 — the floating line's words for a change (P toast): "B-0405 → Quality", "3 baskets → Quality", "B-0405 is ready to ship",
 * "B-0405 → Tilde" (a give: the first name, owr-s5-19), "B-0405: moved on to Stitching" (a second Done), "B-0405: saved on this phone. …" (kept on the
 * phone); null when it names no place (a step with no department).
 */
/** owr-s5-19 step 14: a person's first name, as the prototype's toast and the bar's person mark (row-words WorkerMark) say it. */
export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] || name

export function undoFloatWords(entry: UndoEntry, tb: Translate): string | null {
  const name = entry.code ? basketNameOf(entry.code) : tb('undo.baskets', { count: entry.kind === 'move' ? entry.count : 1 })
  // owr-s5-19 step 14 (P/fplus.js:229 `toast(\`${bid} → ${tPerson(who).name.split(' ')[0]}\`)`): a give names who has it by the FIRST name.
  if (entry.kind === 'give') return tb('homePage.flash.done', { code: name, dept: firstNameOf(entry.to) })
  if (entry.kind === 'move' ? (entry.kept?.length ?? 0) > 0 : Boolean(entry.kept)) return tb('homePage.flash.saved', { code: name })
  if (entry.toReady) return tb('homePage.flash.ready', { code: name })
  if (!entry.to) return null
  if (entry.kind === 'done' && entry.groupId) return tb('homePage.flash.moved', { code: name, dept: entry.to.shortName })
  return tb('homePage.flash.done', { code: name, dept: entry.to.shortName })
}

export function UndoBar({ model, onUndo, onClose }: { readonly model: UndoBarModel; readonly onUndo: () => void; readonly onClose: () => void }) {
  const tb = useT(BASKET_NS)
  const { entry } = model
  // owr-s5-2: a give nobody held has Undo too, while its Undo time lasts (the store marks it `expired` after); owr-s5-10: a Done the same.
  const canUndo = entry !== null && (entry.kind === 'move' || (entry.kind === 'give' && entry.backTo !== null) || entry.expired !== true)
  // owr-s5-17: the short floating line while the change is new (P toast, 2.6 s).
  const floating = useFloatShown(entry ? (model.at ?? null) : null)
  const floatWords = floating && entry ? undoFloatWords(entry, tb) : null
  return (
    <div className="fw-bk-undo" role="status" aria-label={tb('undo.label')}>
      {floatWords ? <FloatLine words={floatWords} /> : null}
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
                {entry.from ? <WorkerMark name={entry.from} /> : null}
                <ArrowRight className="fw-bk-mirror" aria-hidden="true" />
                <WorkerMark name={entry.to} />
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
