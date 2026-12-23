'use client'

import type { ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight, CircleAlert, Hand, Hourglass, Image as ImageIcon, Lock, Package, Pause, Pin, Play, RotateCcw, Wrench } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, type Department, type DepartmentTone } from '../../../lib/department/model'
// owr-s5-17 (look row W-82 (4)): a basket's shown name is "B-0001J1" (the paper's), never its card code.
import { basketNameOf } from '../../basket/model'
import { departmentIconOf } from '../../../lib/department/icons'
import { useT } from '../../../lib/i18n/provider'
import type { HandPersonRow } from '../../../lib/team-hand/model'
import type { BasketPicture, WorkState } from '../../basket/api'
import { BASKET_NS, BasketPic } from '../../basket/parts'
import { BasketSub, RowSize, subLineOf, usePiecesWord, WorkerMark } from '../../basket/row-words'
import '../leader.css'

/**
 * owb-fl-lm3a (look match; P/fsteps.js lbRow, P/floor.js fbRow + fState, P/fplus.js whoHas; css/v2.css .fbx, .fb, .fstate, .sec) — the
 * rows the team leader's screens draw the same way: a basket row with its department's colour on its edge and its step as a button
 * (the leader's home, the Board), a basket card with a round "›" (Give a basket), a state chip in its tone, a section head with its
 * count. Colours are the ten DS grid tones (a department's own tone, or the meaning's: Working cyan, Waiting slate, Late red). Never
 * colour alone: an icon and a word come with every tone. Views only.
 */

/** One basket as the leader's rows draw it. */
export interface RowLook {
  readonly key: string
  readonly code: string
  readonly picture: BasketPicture | null
  readonly state: WorkState | 'READY'
  readonly first: boolean
  readonly problem: boolean
  /** The worker who holds it (only where the site names workers). */
  readonly worker: string | null
  /** The department of its step now (null: an outside step, or Ready to ship). */
  readonly dept: Department | null
  /** owb-fl-lm8 (look G6; P/fsteps.js lbRow `fLab(b)`): what the basket is and its pieces when not one garment (the sub-line). */
  readonly label?: string | null
  readonly pieces?: number | null
  /** The size of its garments, beside its number: the first thing a worker asks for. Made to measure is said in its place. */
  readonly size?: string | null
  readonly toMeasure?: boolean
  /** owb-fl-lm8: the basket's design changed lately ("New design"). */
  readonly newDesign?: boolean
  /** Sent back to be worked again ("Sent back", as on the worker's list). */
  readonly sentBack?: boolean
  /** owb-fl-lm8: the reader holds it ("Mine" in place of the name). */
  readonly mine?: boolean
  /** owr-s5-6 (F5; P/fsteps.js lbRow): its order is restricted on the floor ("Restricted", slate, the lock). */
  readonly restricted?: boolean
  /** A garment that came back and is mended ("Repair", orange, the wrench). */
  readonly repair?: boolean
  /** owr-s5-6 (F5; P/fsteps.js lbRow fHold): its work is on hold — ONE "On hold" chip in the place of the state. */
  readonly onHold?: boolean
  /** S5 N25 (picture floor-baskets): given to this person today, not started — "Given · Omar" in the place of the state. */
  readonly given?: { readonly name: string; readonly mine: boolean } | null
  /** S5 N25: the state and who has it in ONE chip ("Working · Petra"): the leader's home; the other lists keep the person's mark. */
  readonly joined?: boolean
}

/** owb-fl-lm8: the row's sub-line under its number ("Race suit No. 19", "Knee slider, molded · 20 pieces"); nothing when it says nothing. */
function RowSub({ look }: { readonly look: RowLook }) {
  const sub = subLineOf({ label: look.label ?? null, pieces: look.pieces ?? null }, usePiecesWord())
  return sub ? <BasketSub sub={sub} /> : null
}

/** Its number, and its size beside it. */
const RowCode = ({ look, big = false }: { readonly look: RowLook; readonly big?: boolean }) => (
  <span className="fw-rw-codeline">
    <bdi className={big ? 'fw-ld-code is-big' : 'fw-ld-code'}>{basketNameOf(look.code)}</bdi>
    <RowSize size={look.size} toMeasure={look.toMeasure} />
  </span>
)

/** The colour of a row: its department's tone; Ready to ship emerald; a step of no department slate. */
export const rowToneOf = (look: Pick<RowLook, 'dept' | 'state'>): DepartmentTone => (look.state === 'READY' ? 'emerald' : (look.dept?.tone ?? 'slate'))

/** A chip in one of the ten tones: an icon and a word. */
export function ToneChip({ tone, icon, children, className }: { readonly tone: DepartmentTone; readonly icon?: ReactNode; readonly children: ReactNode; readonly className?: string }) {
  return (
    <span className={['fw-ld-chip', departmentToneClass(tone), className ?? ''].filter(Boolean).join(' ')}>
      {icon ? <span aria-hidden="true">{icon}</span> : null}
      {children}
    </span>
  )
}

const WORK_LOOK: Readonly<Record<WorkState | 'READY', { readonly tone: DepartmentTone; readonly icon: ReactNode }>> = {
  WORKING: { tone: 'cyan', icon: <Play /> },
  PAUSED: { tone: 'yellow', icon: <Pause /> },
  WAITING: { tone: 'slate', icon: <Hourglass /> },
  READY: { tone: 'emerald', icon: <Package /> },
}

/** Working · Paused · Waiting · Ready to ship; S5 N25: with who has it ("Working · Petra"). */
export function WorkChip({ state, who }: { readonly state: WorkState | 'READY'; readonly who?: string | null }) {
  const tb = useT(BASKET_NS)
  const look = WORK_LOOK[state]
  return (
    <ToneChip tone={look.tone} icon={look.icon}>
      {tb(`state.${state}`)}
      {who ? <ChipWho name={who} /> : null}
    </ToneChip>
  )
}

/** S5 N25 — "· Petra" at the end of a chip: the first name, whole, in its own direction. */
const ChipWho = ({ name }: { readonly name: string }) => (
  <>
    <span aria-hidden="true">·</span>
    <bdi>{name}</bdi>
  </>
)

/** S5 N25 — "Given · Omar" (violet, the hand): handed to a person today, not started. */
export function GivenChip({ who }: { readonly who?: string | null }) {
  const tb = useT(BASKET_NS)
  return (
    <ToneChip tone="violet" icon={<Hand />}>
      {tb('flag.given')}
      {who ? <ChipWho name={who} /> : null}
    </ToneChip>
  )
}

/**
 * The chips of a row: Do this first, the state, a problem, a new design (owb-fl-lm8), the person who holds it ("Mine": the reader).
 * owr-s5-6 (F5; P/fsteps.js lbRow): "On hold" (yellow, the pause) in the place of the state; "Restricted" (slate, the lock) before the person.
 */
function RowChips({ look }: { readonly look: RowLook }) {
  const tb = useT(BASKET_NS)
  const short = (name: string, mine: boolean | undefined): string => (mine ? tb('leader.you') : (name.trim().split(/\s+/)[0] ?? name))
  const joined = look.joined === true && look.worker !== null && look.state !== 'READY' && !look.onHold
  return (
    <span className="fw-ld-chips">
      {look.first ? (
        <ToneChip tone="violet" icon={<Pin />}>
          {tb('flag.first')}
        </ToneChip>
      ) : null}
      {look.sentBack ? (
        <ToneChip tone="red" icon={<RotateCcw />}>
          {tb('flag.sentBack')}
        </ToneChip>
      ) : null}
      {look.onHold && look.state !== 'READY' ? (
        <ToneChip tone="yellow" icon={<Pause />}>
          {tb('flag.onHold')}
        </ToneChip>
      ) : look.given && look.state !== 'READY' ? (
        <GivenChip who={short(look.given.name, look.given.mine)} />
      ) : (
        <WorkChip state={look.state} who={joined ? short(look.worker, look.mine) : null} />
      )}
      {look.problem ? (
        <ToneChip tone="red" icon={<CircleAlert />}>
          {tb('flag.problem')}
        </ToneChip>
      ) : null}
      {look.newDesign ? (
        <ToneChip tone="yellow" icon={<ImageIcon />}>
          {tb('flag.newDesign')}
        </ToneChip>
      ) : null}
      {look.repair ? (
        <ToneChip tone="orange" icon={<Wrench />}>
          {tb('flag.repair')}
        </ToneChip>
      ) : null}
      {look.restricted ? (
        <ToneChip tone="slate" icon={<Lock />}>
          {tb('flag.restricted')}
        </ToneChip>
      ) : null}
      {look.worker && !joined ? <WorkerMark name={look.worker} mine={look.mine} /> : null}
    </span>
  )
}

/**
 * S5 N25 (picture floor-team) — what a person has, in chips: the baskets they work on (▶; paused: ‖), the ones given to them today (the
 * hand on the first), another team's basket (never named), Free, or Not signed in today (dashed). Codes, never a count.
 */
export function PersonChips({ person }: { readonly person: Pick<HandPersonRow, 'working' | 'given' | 'elsewhere' | 'free' | 'away'> }) {
  const tb = useT(BASKET_NS)
  return (
    <>
      {person.working.map((one) => (
        <ToneChip key={one.code} tone={one.paused ? 'yellow' : 'cyan'} icon={one.paused ? <Pause /> : <Play />}>
          <bdi>{basketNameOf(one.code)}</bdi>
        </ToneChip>
      ))}
      {person.given.map((code, index) => (
        <ToneChip key={code} tone="violet" icon={index === 0 ? <Hand /> : undefined}>
          <bdi>{basketNameOf(code)}</bdi>
        </ToneChip>
      ))}
      {person.elsewhere ? (
        <ToneChip tone="slate" className="is-words">
          {tb('give.elsewhere')}
        </ToneChip>
      ) : null}
      {person.away ? (
        <ToneChip tone="slate" className="is-words is-away">
          {tb('leader.away')}
        </ToneChip>
      ) : person.free ? (
        <ToneChip tone="emerald" icon={<Check />}>
          {tb('give.free')}
        </ToneChip>
      ) : null}
    </>
  )
}

/** A department's number in its round disc (Ready to ship: the box). */
export function DeptDisc({ dept }: { readonly dept: Department | null }) {
  return <span className="fw-ld-disc">{dept ? dept.no : <Package aria-hidden="true" />}</span>
}

/** A department's icon in its round disc (the Board's chips). */
export function DeptIconDisc({ dept }: { readonly dept: Department | null }) {
  const Icon = dept ? departmentIconOf(dept.icon) : Package
  return <span className="fw-ld-disc">{Icon ? <Icon aria-hidden="true" /> : dept?.no}</span>
}

/**
 * The leader's basket row (P/fsteps.js lbRow): the department's colour on the edge, the picture, the B-number, the chips; on the right
 * the step as a tinted block (number, department, ⌄) that opens the Steps window. `onStep` absent: no block.
 */
export function LeadRow({ look, now, stepLabel, readyWord, onOpen, onStep }: { readonly look: RowLook; readonly now: number; readonly stepLabel: string; readonly readyWord: string; readonly onOpen: () => void; readonly onStep?: () => void }) {
  return (
    <div className={`fw-ld-row ${departmentToneClass(rowToneOf(look))}`} data-problem={look.problem || undefined} data-step={onStep ? true : undefined}>
      <FloorButton className="fw-ld-row-main" onClick={onOpen}>
        <BasketPic id={look.key} code={look.code} picture={look.picture} size="lineLarge" now={now} />
        <span className="fw-ld-row-text">
          <RowCode look={look} />
          <RowSub look={look} />
          <RowChips look={look} />
        </span>
      </FloorButton>
      {onStep ? (
        <FloorButton className="fw-ld-row-step" aria-label={stepLabel} onClick={onStep}>
          <DeptDisc dept={look.state === 'READY' ? null : look.dept} />
          <span className="fw-ld-row-dept">{look.state === 'READY' || !look.dept ? readyWord : look.dept.shortName}</span>
          <ChevronDown aria-hidden="true" className="fw-ld-row-chev" />
        </FloorButton>
      ) : null}
    </div>
  )
}

/** A basket card with a round "›" (P/floor.js fbRow; Give a basket): the department's colour on the edge, the picture, the chips. */
export function BasketCardRow({ look, now, label, onOpen, held }: { readonly look: RowLook; readonly now: number; readonly label?: string; readonly onOpen: () => void; readonly held?: string | null }) {
  return (
    <FloorButton className={`fw-ld-card ${departmentToneClass(rowToneOf(look))}`} data-problem={look.problem || undefined} aria-label={label} heldReason={held ?? null} onClick={onOpen}>
      <BasketPic id={look.key} code={look.code} picture={look.picture} size="board" now={now} />
      <span className="fw-ld-row-text">
        <RowCode look={look} big />
        <RowSub look={look} />
        <RowChips look={look} />
      </span>
      <span className="fw-ld-go" aria-hidden="true">
        <ChevronRight />
      </span>
    </FloorButton>
  )
}

/** A section's head (P/v2.css .fl .sec): the words, the count in its tone's disc, and an action on the far side. */
export function SectionHead({ id, title, count, tone, children }: { readonly id?: string; readonly title: string; readonly count?: number; readonly tone: DepartmentTone; readonly children?: ReactNode }) {
  return (
    <div className={`fw-ld-sec ${departmentToneClass(tone)}`}>
      <h2 id={id} className="fw-ld-sec-title">
        {title}
      </h2>
      {count !== undefined ? <span className="fw-ld-sec-count">{count}</span> : null}
      {children ? <span className="fw-ld-sec-act">{children}</span> : null}
    </div>
  )
}

/** The empty state of the floor (P/v2.css .fempty): a big icon, a sentence, the next step. */
export function FloorEmpty({ icon, title, next, children }: { readonly icon?: ReactNode; readonly title: string; readonly next?: string | null; readonly children?: ReactNode }) {
  return (
    <div className="fw-ld-empty" role="status">
      <span className="fw-ld-empty-icon" aria-hidden="true">
        {icon ?? <Package />}
      </span>
      <span className="fw-ld-empty-title">{title}</span>
      {next ? <span className="fw-ld-empty-next">{next}</span> : null}
      {/* N27: the next step as a button (the Baskets part's All departments) */}
      {children}
    </div>
  )
}
