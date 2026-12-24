'use client'

import { ArrowRight, Pencil, Printer, RotateCcw, UserCheck, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { Translate } from '../../../../lib/i18n/messages'
import { useT } from '../../../../lib/i18n/provider'
import { useLastLabels } from '../../../../lib/garment-labels-pdf'
import type { OverrideWarning } from '../../../../lib/window-shell/override'
import { FloatLine, useFloatShown } from '../../../frame/view/FloatLine'
import { giveWarningWords } from '../../../leader/give'
import { FloorDoItAnyway } from '../../../tasks/shared/view/FloorDoItAnyway'
import { BASKET_NS, BasketPic } from '../../parts'
import { DockChip } from '../../dock/BasketDock'
import { basketNameOf } from '../../model'
import { WorkerMark } from '../../row-words'
import type { UndoEntry, UndoPart, UndoSaid } from '../store'
import '../../basket.css'

/**
 * owb-fl6 (design § 5zg "3. Undo"; round 36: also a give) — ONE bar at the foot of every floor page, above the dock: the basket (or
 * "3 baskets"), from → to (a department, Ready to ship, or who had it → who has it now), **Undo**, and a cross that closes it. owr-s5-2
 * step 2 (P/fsteps.js fundoBar `l.give`, undoLast: taken back to nobody): a give that nobody held before has Undo too. After an Undo
 * that came too late: "Somebody moved this basket after you. Your step stays as it is." owb-fl-f1c: an Undo with no network is saved on
 * the phone and says so; a move still waiting on the phone says Undo works once it has gone. owb-fl-lm2b (look match, P/fsteps.js
 * fundoBar `.fundo`): ONE low bar — the number in bold over "from → to" (the departments' pills), Undo and a square cross at the end.
 * owb-fl-lm6 row 24: ONE basket's picture (40 px) at the start of the bar; many baskets: none. owb-fl-lm10 row 24: Undo wears ↻
 * (`RotateCcw`, P `rotate-ccw`, the Steps window's Back). owr-s5-10 step 2 (P/core.js:575 done() → remember(b), fsteps.js:113
 * fundoBar): a worker's Done has the same bar as a move — the basket, from → to, Undo — until its Undo time is over; then only the cross.
 * View only: the floor app runs the Undo.
 * A basket passed and released: "B-0008D1 is released · Undo", until the next step has it (undo/release.ts).
 * owr-s5-17 (look rows W-92 (2), W-14 (2); P/fsteps.js:159 move → toast "B-0405 → Quality", P/app.js:194 done → toast "B-0405 →
 * Stitching", P/fplus.js:229 give → toast "B-0405 → Tilde"): with each new change, the short floating line at the top says it for 2.6 s
 * (frame/view/FloatLine) — the basket's name → where it went (the department's short name, Ready to ship, or who has it now); kept on
 * the phone, it says so. On whichever floor page the bar stands (a Done goes home: the line goes on there for the rest of its time).
 * owr-s5-19 step 3 (look rows W-97 (2), S5-13 (2); P/fsteps.js:113 fundoBar `l.give`: `pFace(id, 26)` + the first name in bold): a give's
 * "who had it → who has it" is the floor's person mark (row-words WorkerMark: the letters in their tone + the first name), on one line
 * — "PP Petra → OO Omar" — never a person icon with the whole name cut on a phone.
 * S5 N25 (the team leader's hand acts, one Undo each): a whole order given ("3 baskets → Omar"), a take back ("Omar → taken back"), a
 * Start for ("Started for Omar") and a Done for ("Done for Omar"); these two have a scan's Undo time.
 * Video build PR-12: the Undo of a take back (and of a give over a give) gives the basket back — when that give is held (the person lacks
 * the skill: the skills rule "hold" or "warn"; another team's basket or person), the give's own "Do it anyway" stands over the bar, in the
 * give's words ("This person is not set up for this step yet." · "Give it to Petra"); its reason sends the same Undo again.
 */
export interface UndoBarModel {
  readonly entry: UndoEntry | null
  readonly busy: boolean
  readonly said: UndoSaid | UndoPart | null
  /** owr-s5-17: when the entry was put (ms); null or absent: no floating line. */
  readonly at?: number | null
  /** PR-12: the warnings the Undo's give back asks (their codes); null or absent: no "Do it anyway". */
  readonly asks?: readonly string[] | null
}

/** PR-12 — the "Do it anyway" of a held give back: its warnings and its button in the give's own words (leader/GiveWindow), to whom it goes back. */
export function undoAnywayOf(entry: UndoEntry, codes: readonly string[], tb: Translate): { readonly warnings: OverrideWarning[]; readonly words: string } {
  const name = entry.kind === 'takeBack' ? entry.from : entry.kind === 'give' ? (entry.from ?? '') : ''
  return { warnings: codes.map((code) => ({ code, words: giveWarningWords(code, tb) })), words: tb('anyway.act.give', { name }) }
}

/**
 * owr-s5-17 — the floating line's words for a change (P toast): "B-0405 → Quality", "3 baskets → Quality", "B-0405 is ready to ship",
 * "B-0405 → Tilde" (a give: the first name, owr-s5-19), "B-0405: moved on to Stitching" (a second Done), "B-0405: saved on this phone. …" (kept on the
 * phone); null when it names no place (a step with no department).
 */
/** What the entry is about: the basket's name, or how many baskets (a move of many, a whole order given, all of a person taken back). */
export const undoNameOf = (entry: UndoEntry, tb: Translate): string =>
  entry.kind === 'told' && entry.what === 'handover' ? tb('undo.handover') :
  entry.kind === 'give' && entry.called ? entry.called :
  entry.code ? basketNameOf(entry.code) : tb('undo.baskets', { count: entry.kind === 'give' ? (entry.group?.count ?? 1) : entry.kind === 'move' || entry.kind === 'takeBack' ? entry.count : 1 })

/** owr-s5-19 step 14: a person's first name, as the prototype's toast and the bar's person mark (row-words WorkerMark) say it. */
export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] || name

/** What the last Undo said: "1 taken back. B-12 stays: …" when it left some of many. */
export const undoSaidWords = (said: UndoSaid | UndoPart, tb: Translate): string => (typeof said === 'string' ? tb(`undo.${said}`) : tb(said.names.length === said.stay ? 'undo.part.named' : 'undo.part.count', { count: said.stay, done: said.done, names: said.names.join(', ') }))

export function undoFloatWords(entry: UndoEntry, tb: Translate): string | null {
  const name = undoNameOf(entry, tb)
  // owr-s5-19 step 14 (P/fplus.js:229 `toast(\`${bid} → ${tPerson(who).name.split(' ')[0]}\`)`): a give names who has it by the FIRST name.
  if (entry.kind === 'give' && entry.shared) return tb(entry.kept ? 'undo.float.sharedKept' : 'undo.float.shared', { count: entry.group?.count ?? 1 })
  if (entry.kind === 'give') return tb('homePage.flash.done', { code: name, dept: firstNameOf(entry.to) })
  if (entry.kind === 'told') return entry.kept ? tb(`undo.float.told.${entry.what}Kept`, { code: name }) : tb(`undo.float.told.${entry.what}`, { code: name })
  if (entry.kind === 'takeBack') return tb('undo.float.takenBack', { code: name, name: firstNameOf(entry.from) })
  if (entry.kind === 'release') return tb('undo.float.released', { code: name })
  if (entry.kind === 'startFor') return entry.kept ? tb('homePage.flash.saved', { code: name }) : tb('undo.float.startedFor', { code: name, name: firstNameOf(entry.to) })
  if (entry.kind === 'move' ? (entry.kept?.length ?? 0) > 0 : Boolean(entry.kept)) return tb('homePage.flash.saved', { code: name })
  if (entry.kind === 'done' && entry.forPerson) return tb('undo.float.doneFor', { code: name, name: firstNameOf(entry.forPerson) })
  if (entry.toReady) return tb(entry.kind === 'done' && entry.repair ? 'homePage.flash.repairDone' : 'homePage.flash.ready', { code: name })
  if (!entry.to) return null
  if (entry.kind === 'done' && entry.groupId) return tb('homePage.flash.moved', { code: name, dept: entry.to.shortName })
  return tb('homePage.flash.done', { code: name, dept: entry.to.shortName })
}

export function UndoBar({ model, onUndo, onClose, onCorrect, onAnyway, onAnywayClose }: { readonly model: UndoBarModel; readonly onUndo: () => void; /** The count of this Done was wrong: it goes to the team leader. */ readonly onCorrect?: (scanId: string) => void; readonly onClose: () => void; readonly onAnyway?: (override: OverrideInput) => void; readonly onAnywayClose?: () => void }) {
  const tb = useT(BASKET_NS)
  const tc = useT('floor-counts')
  const { entry } = model
  // The labels of this release were made as a PDF: printed once more from here (no paper, the wrong size, a window closed), counted once.
  const pdf = useLastLabels(entry?.kind === 'release' ? `release:${entry.releaseId}` : null)
  const anyway = entry && model.asks && model.asks.length > 0 && onAnyway ? undoAnywayOf(entry, model.asks, tb) : null
  // owr-s5-10: a Done (S5 N25: a Start for) has Undo while its Undo time lasts (the store marks it `expired` after); the others always.
  const canUndo = entry !== null && !((entry.kind === 'done' || entry.kind === 'startFor') && entry.expired === true)
  // owr-s5-17: the short floating line while the change is new (P toast, 2.6 s).
  const floating = useFloatShown(entry ? (model.at ?? null) : null)
  const floatWords = floating && entry ? undoFloatWords(entry, tb) : null
  return (
    <>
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
            <bdi className="fw-bk-code">{undoNameOf(entry, tb)}</bdi>
            <span className="fw-bk-undo-way">
              <UndoWay entry={entry} />
            </span>
          </span>
        ) : null}
        {entry?.kind === 'release' && entry.labelProblem && !model.said ? <span className="fw-bk-undo-said">{tb(pdf && !pdf.came ? 'undo.pdfLost' : 'undo.labelNotPrinted')}</span> : null}
        {model.said ? <span className="fw-bk-undo-said">{undoSaidWords(model.said, tb)}</span> : null}
        <span className="fw-bk-undo-acts">
          {onCorrect && entry?.kind === 'done' && entry.scanId && !entry.forPerson ? (
            <FloorButton size="md" variant="secondary" className="fw-bk-inl" icon={<Pencil />} onClick={() => onCorrect(entry.scanId!)}>
              {tc('correct.open')}
            </FloorButton>
          ) : null}
          {entry?.kind === 'release' && pdf ? (
            <FloorButton size="md" variant={pdf.came ? 'secondary' : 'primary'} className="fw-bk-inl" icon={<Printer />} onClick={() => void pdf.again()}>
              {tb(pdf.came ? 'undo.pdfOnce' : 'undo.pdfPrint', { count: pdf.count, name: pdf.name })}
            </FloorButton>
          ) : null}
          {canUndo ? (
            <FloorButton size="md" variant="secondary" className="fw-bk-inl" icon={<RotateCcw className="fw-bk-mirror" />} heldReason={model.busy ? tb('homePage.loading') : null} onClick={onUndo}>
              {tb('undo.undo')}
            </FloorButton>
          ) : null}
          <FloorButton size="md" variant="secondary" className="fw-bk-inl fw-bk-sq" icon={<X />} aria-label={tb('undo.close')} onClick={onClose} />
        </span>
      </div>
      {anyway && onAnyway ? <FloorDoItAnyway open onClose={() => onAnywayClose?.()} warnings={anyway.warnings} act={{ words: anyway.words, icon: <UserCheck />, busy: model.busy, run: onAnyway }} /> : null}
    </>
  )
}

/** Where it went: a department → a department (a move, a Done), a person → a person (a give), a person alone (a hand act). */
function UndoWay({ entry }: { readonly entry: UndoEntry }) {
  const tb = useT(BASKET_NS)
  const arrow = <ArrowRight className="fw-bk-mirror" aria-hidden="true" />
  switch (entry.kind) {
    case 'give':
      if (entry.shared) return <span>{tb(entry.kept ? 'undo.way.sharedKept' : 'undo.way.shared', { count: entry.group?.count ?? 1 })}</span>
      return (
        <>
          {entry.from ? <WorkerMark name={entry.from} /> : null}
          {arrow}
          <WorkerMark name={entry.to} />
        </>
      )
    case 'told':
      return <span>{tb(`undo.way.told.${entry.what}${entry.kept ? 'Kept' : ''}`)}</span>
    case 'takeBack':
      return (
        <>
          <WorkerMark name={entry.from} />
          {arrow}
          <span>{tb('undo.way.takenBack')}</span>
        </>
      )
    case 'release':
      return <span>{tb('undo.way.released')}</span>
    case 'startFor':
      return (
        <>
          <span>{tb('undo.way.startedFor')}</span>
          <WorkerMark name={entry.to} />
        </>
      )
    default:
      // Done for a person: whose work it was (the team's read names no next step: the list, read again, shows where it stands).
      if (entry.kind === 'done' && entry.forPerson)
        return (
          <>
            <span>{tb('undo.way.doneFor')}</span>
            <WorkerMark name={entry.forPerson} />
          </>
        )
      return (
        <>
          {entry.from ? <DockChip dept={entry.from} /> : null}
          {arrow}
          {entry.toReady || entry.to ? <DockChip dept={entry.toReady ? null : entry.to} ready={tb(entry.kind === 'done' && entry.repair ? 'flag.repairDone' : 'state.READY')} /> : null}
        </>
      )
  }
}
