'use client'

import type { ReactNode } from 'react'
import { ArrowUpToLine, Check, CircleAlert, Clock, Hourglass, Package, Pause, Play, Zap } from 'lucide-react'
import type { FloorTone } from '@nexus/ui/floor'
import { departmentToneClass, type Department, type DepartmentTone } from '../../lib/department/model'
import { DeptChip } from '../../lib/department/view/DeptChip'
import { useDepartmentWords } from '../../lib/department/words'
import type { PictureSize } from '../../lib/record-picture/model'
import { RecordPicture } from '../../lib/record-picture/view/RecordPicture'
import { useFloorWords } from '../../lib/floor-words/FloorWords'
import type { BasketPicture, WorkState } from './api'
import { heldOf, rowPictureOf } from './model'
import './basket.css'

/**
 * owb-fl5 — the small parts every basket screen draws the same way: a step's department (the base's DeptChip; a step with no
 * department says its name), the basket's picture (the base's picture part, source `basket`: its order's picture stamped for this
 * site), a state word and a flag. Never colour alone: an icon and a word always come with the tone. Views only: nothing is fetched.
 * owr-s5-40 step 2 (look S5-8 (2); P/floor.js fState, fbRow `FW`): on an Urdu floor a state's and a flag's word is the Urdu word above its
 * small English word (lib/floor-words) — on every floor screen that draws them; one word in Italian and English, and off the floor.
 */

export const BASKET_NS = 'floor-basket'

/** A step's department as the chip every door draws, or the step's own name when it names no department. */
export function StepName({ dept, name }: { readonly dept: Department | null; readonly name: string }) {
  return dept ? <DeptChip dept={dept} /> : <span className="fw-bk-plain">{name}</span>
}

/** The basket's picture (a placeholder when it has none). `now`: when the read came (the address's life). */
export function BasketPic({ id, code, label, picture, size, now, onOpen }: { readonly id: string; readonly code: string; readonly label?: string | null; readonly picture: BasketPicture | null; readonly size: PictureSize; readonly now: number; readonly onOpen?: () => void }) {
  return <RecordPicture source="basket" recordId={id} number={code} picture={rowPictureOf({ id, code, label: label ?? null }, picture)} held={heldOf(picture, now)} size={size} {...(onOpen ? { onOpen } : {})} />
}

/** One flag: an icon and a word in a tone. */
export function Flag({ tone, icon, children }: { readonly tone: FloorTone; readonly icon: ReactNode; readonly children: ReactNode }) {
  return (
    <span className="fw-bk-flag" data-tone={tone}>
      <span aria-hidden="true">{icon}</span>
      {children}
    </span>
  )
}

/** owb-fl-lm6 (P/floor.js fState): the state's colour is a group tone, as the leader's rows draw it — Working cyan, Paused yellow,
 *  Waiting slate, Ready to ship emerald. */
const STATE_TONE: Readonly<Record<WorkState | 'READY', DepartmentTone>> = { WAITING: 'slate', WORKING: 'cyan', PAUSED: 'yellow', READY: 'emerald' }
const STATE_ICON: Readonly<Record<WorkState | 'READY', ReactNode>> = { WAITING: <Hourglass />, WORKING: <Play />, PAUSED: <Pause />, READY: <Package /> }

/** owb-fl-lm10: a flag in one of the ten group tones (P `.fstate.t-<tone>`), as the leader's ToneChip draws it, at a flag's size. */
export function ToneFlag({ tone, icon, children }: { readonly tone: DepartmentTone; readonly icon: ReactNode; readonly children: ReactNode }) {
  return (
    <span className={`fw-bk-flag fw-bk-flag-tone ${departmentToneClass(tone)}`}>
      <span aria-hidden="true">{icon}</span>
      {children}
    </span>
  )
}

/** Waiting · Working · Paused · Ready to ship. */
export function StateFlag({ state }: { readonly state: WorkState | 'READY' }) {
  const fw = useFloorWords(BASKET_NS)
  return (
    <ToneFlag tone={STATE_TONE[state]} icon={STATE_ICON[state]}>
      {fw(`state.${state}`)}
    </ToneFlag>
  )
}

/**
 * The row flags of a basket: Do this first, a problem, late, rush. owr-s5-43 step 6 (look S5-12; P/floor.js:24 fbRow and :59 floorBasket
 * `.fstate.t-violet` with `i-first`, an arrow up to a line): "First" is VIOLET in the group tones on the home's rows and the basket's
 * head, as the leader's rows draw it (leader/view/parts.tsx) — it was the primary blue.
 */
export function RowFlags({ first, problem, late, rush }: { readonly first?: boolean; readonly problem?: boolean; readonly late?: boolean; readonly rush?: boolean }) {
  const fw = useFloorWords(BASKET_NS)
  return (
    <>
      {first ? (
        <ToneFlag tone="violet" icon={<ArrowUpToLine />}>
          {fw('flag.first')}
        </ToneFlag>
      ) : null}
      {rush ? (
        <Flag tone="warning" icon={<Zap />}>
          {fw('flag.rush')}
        </Flag>
      ) : null}
      {problem ? (
        <Flag tone="danger" icon={<CircleAlert />}>
          {fw('flag.problem')}
        </Flag>
      ) : null}
      {late ? (
        <Flag tone="danger" icon={<Clock />}>
          {fw('flag.late')}
        </Flag>
      ) : null}
    </>
  )
}

/** owb-fl-lm2b: a step's number in a disc of its department's colour (P/fsteps.js sRow `.dn`; the row carries the tone class): done =
 * filled with a tick; Ready to ship = a box. The Steps window and the route editor draw it. */
export function StepDot({ dept, ready, done = false }: { readonly dept: Department | null; readonly ready: boolean; readonly done?: boolean }) {
  const t = useDepartmentWords()
  return (
    <span className="fw-bk-dn" data-done={done || undefined}>
      {done ? <Check aria-hidden="true" /> : ready ? <Package aria-hidden="true" /> : dept ? (
        <>
          <span aria-hidden="true">{dept.no}</span>
          <span className="nds-vh">{t('chip.number', { no: dept.no })}</span>
        </>
      ) : null}
    </span>
  )
}
