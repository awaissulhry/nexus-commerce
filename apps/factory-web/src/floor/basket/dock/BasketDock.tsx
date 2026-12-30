'use client'

import type { ReactNode } from 'react'
import { ArrowRight, CircleAlert, CircleCheck, ClipboardCheck, FastForward, Image as ImageIcon, LockOpen, Package, Pause, Play, RotateCcw, Route, ShieldCheck, Shirt, TriangleAlert, UserCheck, UserRoundCheck } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, type Department } from '../../../lib/department/model'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import type { Dock } from '../model'
import { BASKET_NS, useDeptNumberWords } from '../parts'
import '../basket.css'
import '../check/check.css'

/**
 * owb-fl5 step 3 (design § 5zf A–B "the dock", § 5zg A "Pause now stands beside Done"; P/fplus.js floorDock) — the ONE next action,
 * in the floor frame's foot (sticky, always on the first screen, under the thumb), 64 px:
 *   Start → Pause + Done (Done shows the next department's chip; Passed at Quality; Packed at the last step) · I saw the new design
 *   (before the next Start) · a hold: why, and Ask your team leader · another department: Take it here (scanned, on its route) · a
 *   team leader from a list: Change the step (fl6) · owr-s5-43 step 1: a work order on hold — the same acts, held, with why.
 * owb-fl-lm6 (P/fplus.js floorDock, qcPass): a paused basket says Start too, as a waiting one; Passed stays green and enabled — a tap
 * before every point and photo is done says "First tick the 6 points and take the 2 photos." in a short message over the dock (an
 * aria-live region, `said`) and does nothing else; Take it here carries no warning line.
 * Built from DS FloorButtons (size lg = the main action's height); the layout puts Pause beside Done in ONE row (the DS action bar
 * gives the main action its own row on a phone). owb-fl-lm2a (look match, P/fplus.js floorDock): Start and Take it here in the
 * department's colour, Pause a small square (icon over its word), Done green with the next department's white pill (its number disc and
 * name), Ask your team leader purple, Change the step slate. View only.
 * owr-s5-4 (R6 D8): on a tablet at a production station the station's Operation screen (its timing, its crew) is ONE tap away — a small
 * square "Operation" (the Operation tile's shirt) at the start of the row while the basket can be started or is worked on. Kept, why: the
 * prototype has no Operation screen (no stations), so it draws no such button; the dock is the one place the brief names for it.
 * owr-s5-ov-c2a (BLOCKS.md C35): a refusal a team leader may override (a Done held by a check before it counts, a Start held by a skill)
 * says its words and, under them, ONE button "Override (team leader)" in the team leader's purple (as Ask your team leader): it opens the
 * tablet's override pop-up (PIN and a reason) over the page. Any other refusal draws its words alone, as before.
 * owr-s5-pr2a (BLOCKS.md C12, C13, C19; P/fplus.js:94 fHold): a held basket and a reader who may pass its hold (the read's `passes.may`:
 * a team leader, a floor inspector) — ONE button under the hold's note, in the team leader's purple: "Work on this basket anyway…" (in
 * the place of Ask your team leader; above the held acts of a work order on hold), "Run on, first piece pending…" for a first piece. It
 * opens the floor's "Do it anyway" window over the page (../anyway.ts).
 * The final check: for who checks and releases, the last tick turns Passed into "Passed and release" (their PIN signs it), and "Not good"
 * (red) stands beside Pause; a checked basket whose release waits has "Next basket". While a paper is missing, or another person releases
 * it, the button says "Passed": the press does not release then. No word on it is ever cut: the next department's pill goes under the
 * word where the row is narrow.
 */

export type DockAction = 'start' | 'pause' | 'done' | 'sawDesign' | 'takeHere' | 'workThere' | 'changeStep' | 'askLeader' | 'operation' | 'override' | 'pass' | 'release' | 'notGood' | 'notAllGood' | 'nextBasket' | 'inspect'

export interface BasketDockModel {
  readonly dock: Dock
  /** Where Done sends it (null: ready to ship). */
  readonly next: Department | null
  /** What stands on "Done" when there is no step after it; absent: "Ready to ship". */
  readonly readyWords?: string
  /** The department this phone stands in (Take it here's chip). */
  readonly here: Department | null
  /** The department of the step it is at (Start's colour when the phone names none). */
  readonly now?: Department | null
  /** fl8's ask window is built ("Ask your team leader"). */
  readonly canAsk: boolean
  /** This person may open the final inspection. */
  readonly inspects?: boolean
  readonly busy: boolean
  /** A refusal or a failure, in words. */
  readonly problem: string | null
  /** What to know before the act, said above Start and Done (the leather is on hold: do not cut it). */
  readonly beware?: ReactNode
  /** This person paused it: Start says "Go on", as their list does. */
  readonly again?: boolean
  /** owb-fl-lm6: a short message after a tap (Passed before the check is complete); null: none now. */
  readonly said?: string | null
  /** owr-s5-4: the station's Operation screen is one tap away (a tablet at a production station with the Operation tile). */
  readonly operation?: boolean
  /** owr-s5-ov-c2a (C35): the refusal said (`problem`) may be overridden by a team leader: "Override (team leader)" under it. */
  readonly override?: boolean
  /** owr-s5-pr2a (C12, C13, C19): this reader may pass the hold — "Work on this basket anyway…" or "Run on, first piece pending…". */
  readonly pass?: 'pass' | 'runOn' | null
}

export function BasketDock({ model, onAction }: { readonly model: BasketDockModel; readonly onAction: (action: DockAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const { dock } = model
  const held = model.busy ? tb('homePage.loading') : null
  const tone = model.here ?? model.now ?? null
  const fill = `fw-bk-dept-fill ${tone ? departmentToneClass(tone.tone) : departmentToneClass('slate')}`
  const ask = model.canAsk ? (
    <FloorButton size="lg" variant="primary" className={`fw-bk-ask ${departmentToneClass('purple')}`} icon={<UserCheck />} heldReason={held} onClick={() => onAction('askLeader')}>
      {fw('dock.askLeader')}
    </FloorButton>
  ) : null
  const problem = model.problem ? (
    <p role="alert" className="fw-bk-dock-note" data-tone="danger">
      {model.problem}
    </p>
  ) : null
  // owr-s5-ov-c2a (C35): ONE button under a refusal a team leader may override — the pop-up asks the reason, their badge and PIN.
  const override =
    model.problem && model.override ? (
      <div className="fw-bk-dock-row">
        <FloorButton size="lg" variant="primary" className={`fw-bk-ask ${departmentToneClass('purple')}`} icon={<UserRoundCheck />} heldReason={held} onClick={() => onAction('override')}>
          {fw('dock.override')}
        </FloorButton>
      </div>
    ) : null

  // owr-s5-pr2a (C12, C13, C19): the pass of a held basket — the purple of the team leader's acts, under the hold's note.
  const pass =
    model.pass && (dock.kind === 'hold' || dock.kind === 'onHold') ? (
      <FloorButton size="lg" variant="primary" className={`fw-bk-ask ${departmentToneClass('purple')}`} icon={model.pass === 'runOn' ? <FastForward /> : <LockOpen />} heldReason={held} onClick={() => onAction('pass')}>
        {fw(model.pass === 'runOn' ? 'dock.runOn' : 'dock.pass')}
      </FloorButton>
    ) : null

  // owr-s5-4: the station's Operation screen, a small square before the row's buttons (Start, or Pause and Done).
  const operation = model.operation ? (
    <FloorButton size="lg" variant="secondary" className="fw-bk-dock-side fw-bk-dock-op" icon={<Shirt />} heldReason={held} onClick={() => onAction('operation')}>
      {fw('dock.operation')}
    </FloorButton>
  ) : null
  let note: { readonly words: string; readonly tone?: 'warning' | 'danger' } | null = null
  let row: ReactNode = null
  let two = false
  let three = false
  let four = false
  switch (dock.kind) {
    case 'none':
      if (!problem) return null
      break
    case 'kept':
      note = { words: tb('homePage.flash.saved', { code: dock.name }) }
      break
    case 'hold':
      // The page says the hold's words; the dock says what it is, where Start would be.
      note = { words: tb(`needs.hold.${dock.hold}`), tone: 'warning' }
      // owr-s5-pr2a: who may pass the hold passes it (they are whom the ask would reach).
      row = pass ?? ask
      break
    case 'inspection':
      two = dock.pause
      row = (
        <>
          {dock.pause ? (
            <FloorButton size="lg" variant="secondary" className="fw-bk-dock-side" icon={<Pause />} heldReason={held} onClick={() => onAction('pause')}>
              {fw('dock.pause')}
            </FloorButton>
          ) : null}
          {model.inspects ? (
            <FloorButton size="lg" variant="primary" className="fw-bk-dock-main" icon={<ClipboardCheck />} heldReason={held} onClick={() => onAction('inspect')}>
              {fw('dock.inspect')}
            </FloorButton>
          ) : null}
        </>
      )
      if (!model.inspects) note = { words: tb('dock.waitsInspection') }
      break
    case 'stop':
      note = { words: tb(`dock.${dock.why}`), tone: 'warning' }
      two = dock.pause
      row = (
        <>
          {dock.pause ? (
            <FloorButton size="lg" variant="secondary" className="fw-bk-dock-side" icon={<Pause />} heldReason={held} onClick={() => onAction('pause')}>
              {fw('dock.pause')}
            </FloorButton>
          ) : null}
          {dock.why === 'noGoodPiece' ? ask : null}
        </>
      )
      break
    case 'onHold': {
      // owr-s5-43 step 1 (look F5; P/fplus.js floorDock on a held order): the acts P draws there, HELD in the floor's words
      // (refused.ON_HOLD: "This basket is on hold. Keep it aside and ask your team leader.") — on screen in the note, and on each held
      // button for a screen reader (the DS's held button: focusable, never a dead tap). Pause stays live: a hold never refuses a pause.
      const why = tb('refused.ON_HOLD')
      note = { words: why, tone: 'warning' }
      if (dock.main === 'start') {
        row = (
          <FloorButton size="lg" variant="primary" className={fill} icon={<Play />} heldReason={why} onClick={() => onAction('start')}>
            {fw('dock.start')}
          </FloorButton>
        )
      } else if (dock.main !== null) {
        two = dock.pause
        row = (
          <>
            {dock.pause ? (
              <FloorButton size="lg" variant="secondary" className="fw-bk-dock-side" icon={<Pause />} heldReason={held} onClick={() => onAction('pause')}>
                {fw('dock.pause')}
              </FloorButton>
            ) : null}
            <FloorButton size="lg" variant="success" className="fw-bk-dock-main" icon={dock.main === 'passed' ? <ShieldCheck /> : dock.main === 'packed' ? <Package /> : <CircleCheck />} heldReason={why} onClick={() => onAction('done')}>
              <span className="fw-bk-dock-word">{fw(`dock.${dock.main}`)}</span>
              {dock.pause ? null : <ArrowRight className="fw-bk-mirror fw-bk-dock-arrow" aria-hidden="true" />}
              <DockChip dept={model.next} ready={model.readyWords ?? tb('state.READY')} />
            </FloorButton>
          </>
        )
      }
      break
    }
    case 'offRoute':
      row = ask
      if (!row && !problem) return null
      break
    case 'takeHere':
      row = (
        <FloorButton size="lg" variant="primary" className={`fw-bk-dock-main ${fill}`} icon={<ArrowRight className="fw-bk-mirror" />} heldReason={held} onClick={() => onAction('takeHere')}>
          {fw('dock.takeHere')}
          {model.here ? <DockChip dept={model.here} /> : null}
        </FloorButton>
      )
      break
    case 'workThere':
      row = (
        <FloorButton size="lg" variant="primary" className={`fw-bk-dock-main ${model.now ? `fw-bk-dept-fill ${departmentToneClass(model.now.tone)}` : fill}`} icon={<ArrowRight className="fw-bk-mirror" />} heldReason={held} onClick={() => onAction('workThere')}>
          {fw('dock.workThere')}
          {model.now ? <DockChip dept={model.now} /> : null}
        </FloorButton>
      )
      break
    case 'changeStep':
      row = (
        <FloorButton size="lg" variant="primary" className={`fw-bk-dept-fill ${departmentToneClass('slate')}`} icon={<Route />} heldReason={held} onClick={() => onAction('changeStep')}>
          {fw('dock.changeStep')}
        </FloorButton>
      )
      break
    case 'sawDesign':
      row = (
        <FloorButton size="lg" variant="warning" className="fw-bk-warn-fill" icon={<ImageIcon />} heldReason={held} onClick={() => onAction('sawDesign')}>
          {fw('dock.sawDesign')}
        </FloorButton>
      )
      break
    case 'start':
      two = operation !== null
      row = (
        <>
          {operation}
          <FloorButton size="lg" variant="primary" className={fill} icon={<Play />} heldReason={held} onClick={() => onAction('start')}>
            {fw(model.again ? 'homePage.goOn' : 'dock.start')}
          </FloorButton>
        </>
      )
      break
    case 'nextBasket':
      row = (
        <FloorButton size="lg" variant="primary" className={fill} icon={<ArrowRight className="fw-bk-mirror" />} heldReason={held} onClick={() => onAction('nextBasket')}>
          {fw('dock.nextBasket')}
        </FloorButton>
      )
      break
    case 'working': {
      if (dock.again) note = { words: tb('dock.doneBefore') }
      const notGood = dock.notGood === true
      // A worker's basket: one bad garment is told here, beside Done (Quality has its own Not good, packing counts nothing).
      const counts = dock.main === 'done' && !notGood
      const beside = Number(operation !== null) + Number(dock.pause) + Number(notGood) + Number(counts)
      two = beside === 1
      three = beside === 2
      four = beside === 3
      const release = dock.main === 'release'
      row = (
        <>
          {operation}
          {dock.pause ? (
            <FloorButton size="lg" variant="secondary" className="fw-bk-dock-side" icon={<Pause />} heldReason={held} onClick={() => onAction('pause')}>
              {fw('dock.pause')}
            </FloorButton>
          ) : null}
          {notGood ? (
            <FloorButton size="lg" variant="secondary" className="fw-bk-dock-side fw-bk-red" icon={<RotateCcw className="fw-bk-mirror" />} heldReason={held} aria-haspopup="dialog" onClick={() => onAction('notGood')}>
              {fw('dock.notGood')}
            </FloorButton>
          ) : null}
          {counts ? (
            <FloorButton size="lg" variant="secondary" className="fw-bk-dock-side fw-bk-red" icon={<TriangleAlert />} heldReason={held} aria-haspopup="dialog" onClick={() => onAction('notAllGood')}>
              {fw('dock.notAllGood')}
            </FloorButton>
          ) : null}
          {release ? (
            <FloorButton size="lg" variant="success" className="fw-bk-dock-main fw-bk-dock-release" icon={beside < 2 ? <ShieldCheck /> : undefined} heldReason={held} onClick={() => onAction('release')}>
              <span className="fw-bk-dock-word">{fw(dock.waits ? 'dock.passed' : 'dock.release')}</span>
            </FloorButton>
          ) : (
            <FloorButton size="lg" variant="success" className="fw-bk-dock-main" icon={beside > 1 ? undefined : dock.main === 'passed' ? <ShieldCheck /> : dock.main === 'packed' ? <Package /> : <CircleCheck />} heldReason={held} onClick={() => onAction('done')}>
              <span className="fw-bk-dock-word">{fw(`dock.${dock.main}`)}</span>
              {dock.pause ? null : <ArrowRight className="fw-bk-mirror fw-bk-dock-arrow" aria-hidden="true" />}
              <DockChip dept={model.next} ready={model.readyWords ?? tb('state.READY')} />
            </FloorButton>
          )}
        </>
      )
      break
    }
  }

  return (
    <div className="fw-bk-dock" role="group" aria-label={tb('dock.label')}>
      {dock.kind === 'start' || dock.kind === 'working' ? model.beware : null}
      {note ? (
        <p className="fw-bk-dock-note" data-tone={note.tone}>
          {note.tone ? (
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CircleAlert />
            </span>
          ) : null}
          {note.words}
        </p>
      ) : null}
      {problem}
      {override}
      {/* owr-s5-pr2a: a work order on hold — the pass above its held acts */}
      {dock.kind === 'onHold' && pass ? <div className="fw-bk-dock-row">{pass}</div> : null}
      {row ? <div className={four ? 'fw-bk-dock-row is-four' : three ? 'fw-bk-dock-row is-three' : two ? 'fw-bk-dock-row is-two' : 'fw-bk-dock-row'}>{row}</div> : null}
      {/* owr-s5-43 step 5: the short message also where a step's own required check holds Done (not at Quality) */}
      {dock.kind === 'working' && (dock.main === 'passed' || dock.main === 'release' || dock.held) ? (
        <p className="fw-bk-dock-say" role="status" aria-live="polite">
          {model.said ?? ''}
        </p>
      ) : null}
    </div>
  )
}

/**
 * The next department in the dock's white pill (P/fplus.js `.nx`): its number in a disc of its colour and its ONE short name; null =
 * ready to ship (a box in the disc). Never colour alone: the number and the name say it.
 */
export function DockChip({ dept, ready }: { readonly dept: Department | null; readonly ready?: string }) {
  // owr-s5-n1 (look17b L17b-2 (2)): the hidden "Department 4:" in the floor's language (Urdu: the floor's word)
  const numberWords = useDeptNumberWords()
  if (!dept) {
    return (
      <span className={`fw-bk-nx ${departmentToneClass('emerald')}`}>
        <span className="fw-bk-nx-dn" aria-hidden="true">
          <Package />
        </span>
        <span className="fw-bk-nx-name">{ready}</span>
      </span>
    )
  }
  return (
    <span className={`fw-bk-nx ${departmentToneClass(dept.tone)}`} title={dept.name !== dept.shortName ? dept.name : undefined}>
      <span className="fw-bk-nx-dn" aria-hidden="true">
        {dept.no}
      </span>
      <span className="nds-vh">{numberWords(dept.no)}</span>
      <span className="fw-bk-nx-name">{dept.shortName}</span>
    </span>
  )
}

/** Whether the dock draws anything (the frame's foot is left out when it does not). */
export function dockDraws(model: Pick<BasketDockModel, 'dock' | 'canAsk' | 'problem'>): boolean {
  if (model.problem) return true
  if (model.dock.kind === 'none') return false
  if (model.dock.kind === 'offRoute') return model.canAsk
  return true
}
