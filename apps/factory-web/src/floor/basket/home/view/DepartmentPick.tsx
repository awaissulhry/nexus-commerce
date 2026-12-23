'use client'

import { Check, ChevronDown, CircleAlert, Layers, MapPin, Warehouse } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentIconOf } from '../../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../../lib/department/model'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { FloorWords, useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import { BASKET_NS, useFloorWindowLabels } from '../../parts'
import '../../basket.css'
import './home.css'

/**
 * owb-fl5 (lead settle 2; design § 5 Floor "the department's colour on top (tap to change it)") — the phone's "where am I": the
 * department in the top bar (its colour, number, icon and short name: the base's DeptChip); a tap opens the pick, a centred window
 * that is a sheet on a phone. One tap picks; a department with several stations at the site lists their names once; one with none
 * says so in words. Views only: the container sends `POST /floor/session/department`.
 * owr-s5-42 (full list row 6; P/core.js:451 one tap per department): the server takes the station of the team's line, so the names
 * (`stations`) come only where it cannot tell — several or none on that line, no team, no line (a help call must reach a real station).
 * owb-fl-lm1 (look match; P/floor.js floorModal 'dept', q-floor `.fdepts`): the window "Department" — the note, then the departments in
 * the factory's order as tiles in their own colour, three a row: the icon above "7 · Design" (the whole short name, never cut), the
 * one in force ringed with a ✓. The window's × closes it (no second Close).
 */

export interface DepartmentPickModel {
  /** The session's department; null: none picked yet. */
  readonly current: Department | null
  readonly open: boolean
  /** The open departments of the factory (the server's: each has its id). */
  readonly departments: readonly Department[]
  /** After a pick with several stations: their names; null: no question. */
  readonly stations: readonly { readonly id: string; readonly name: string }[] | null
  readonly problem: 'noStation' | 'offline' | 'failed' | null
  readonly busy: boolean
  /** owr-s5-16 (look W-4; P/floor.js:128): a team leader reads "This phone stands in one department. Tap to change it."; a worker (absent
   *  or false) "The office sets the department of this device. Here you can tap, to test each department." */
  readonly leader?: boolean
  /**
   * owr-s5-n1 (look17b L17b-2 (1); P/floor.js:127): on an Urdu floor, by department id, its English short name — the tile's small line
   * under "2 · کٹنگ" (basket/model deptEnglishOf). Absent, or a department not in it: one line, as before.
   */
  readonly english?: Readonly<Record<string, string>>
  /**
   * N27 (the Owner, 2026-12-17): a team leader's window starts with "All departments" (true: it is on, ringed). Absent: a worker's
   * window — a worker sees only their own department (need to know).
   */
  readonly all?: boolean
  /** The warehouse stands last, for who gives, receives or moves material (true: they are there, ringed). It is no department. */
  readonly warehouse?: boolean
}

export type DepartmentPickAction =
  | { readonly type: 'pickOpen' }
  | { readonly type: 'pickClose' }
  | { readonly type: 'pick'; readonly departmentId: string }
  | { readonly type: 'station'; readonly stationId: string }
  // N27: a team leader's All departments (a view only: nothing is sent).
  | { readonly type: 'pickAll' }
  | { readonly type: 'pickWarehouse' }

/** The top bar's button (a tablet's frame; a phone's head draws its own pill: frame/view/PhoneBars.tsx). */
export function DepartmentButton({ current, onPress }: { readonly current: Department | null; readonly onPress: () => void }) {
  const tb = useT(BASKET_NS)
  // owr-s5-40 step 2: "Department" (none picked) on two lines on an Urdu floor; the department's name is data (one)
  const fw = useFloorWords(BASKET_NS)
  return (
    <FloorButton size="sm" variant="secondary" className="fw-bk-dept" aria-haspopup="dialog" aria-label={current ? tb('dept.button', { name: current.name }) : tb('dept.none')} onClick={onPress} icon={current ? undefined : <MapPin />}>
      {current ? <DeptChip dept={current} /> : fw('dept.none')}
      <ChevronDown aria-hidden="true" />
    </FloorButton>
  )
}

/** The pick window. */
export function DepartmentPickWindow({ model, onAction }: { readonly model: DepartmentPickModel; readonly onAction: (action: DepartmentPickAction) => void }) {
  const tb = useT(BASKET_NS)
  // owr-s5-40 step 2 (P/floor.js:128 `FW('deptNote')`): the window's line on two lines on an Urdu floor
  const fw = useFloorWords(BASKET_NS)
  // owr-s5-n1 (look17b L17b-2 (2)): the window's x says the floor's Close in Urdu
  const labels = useFloorWindowLabels()
  const picking = model.stations !== null && model.stations.length > 0
  return (
    <Modal open={model.open} onClose={() => onAction({ type: 'pickClose' })} title={tb('dept.title')} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <p className="fw-floor-dialog-line fw-floor-muted fw-dpick-note">{picking ? fw('dept.chooseStation') : fw(model.leader ? 'dept.note' : 'dept.noteWorker')}</p>
        {picking ? (
          <div className="fw-bk-picks" role="group" aria-label={tb('dept.chooseStation')}>
            {model.stations!.map((station) => (
              <FloorButton key={station.id} size="md" variant="secondary" icon={<MapPin />} heldReason={model.busy ? tb('homePage.loading') : null} onClick={() => onAction({ type: 'station', stationId: station.id })}>
                {station.name}
              </FloorButton>
            ))}
          </div>
        ) : model.departments.length > 0 ? (
          <DepartmentTiles model={model} onAction={onAction} />
        ) : (
          <p className="fw-floor-dialog-line fw-floor-muted" aria-busy="true">
            {tb('homePage.loading')}
          </p>
        )}
        {model.problem ? (
          <p role="status" className="fw-floor-notice" data-tone={model.problem === 'noStation' ? 'warning' : 'danger'}>
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CircleAlert />
            </span>
            {tb(`dept.${model.problem}`)}
          </p>
        ) : null}
      </div>
    </Modal>
  )
}

/** The departments as tiles in their own colour, three a row, the one in force ringed with a ✓ (the window's body). */
export function DepartmentTiles({ model, onAction }: { readonly model: DepartmentPickModel; readonly onAction: (action: DepartmentPickAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS) // N27: "All departments" on two lines on an Urdu floor
  const fww = useFloorWords('floor-warehouse')
  return (
    <div className="fw-dpick" role="group" aria-label={tb('dept.title')}>
      {model.all !== undefined ? (
        <FloorButton
          size="md"
          variant="secondary"
          className={`fw-dpick-tile fw-dpick-all ${departmentToneClass('slate')}`}
          aria-pressed={model.all}
          aria-label={tb('dept.all')}
          heldReason={model.busy ? tb('homePage.loading') : null}
          onClick={() => onAction({ type: 'pickAll' })}
        >
          <Layers className="fw-dpick-icon" aria-hidden="true" />
          <span className="fw-dpick-name">{fw('dept.all')}</span>
          {model.all ? (
            <span className="fw-dpick-on" aria-hidden="true">
              <Check />
            </span>
          ) : null}
        </FloorButton>
      ) : null}
      {model.departments.map((dept) => {
        const Icon = departmentIconOf(dept.icon)
        const on = model.current?.no === dept.no
        return (
          <FloorButton
            key={dept.id ?? dept.no}
            size="md"
            variant="secondary"
            className={`fw-dpick-tile ${departmentToneClass(dept.tone)}`}
            aria-pressed={on}
            aria-label={`${dept.no} · ${dept.name}`}
            heldReason={model.busy ? tb('homePage.loading') : null}
            onClick={() => (dept.id ? onAction({ type: 'pick', departmentId: dept.id }) : undefined)}
          >
            {Icon ? <Icon className="fw-dpick-icon" aria-hidden="true" /> : null}
            {/* owr-s5-39 step 4 (look S5-9 (2); P/floor.js:128 `<bdi>${s.n}</bdi> · ${s.ur}`): the number and the name each isolated, so right
                to left reads "2 · کٹنگ" and never tangles a wrapped English name with the number ("Patch & · 3 print") */}
            {/* owr-s5-n1 (look17b L17b-2 (1); P/floor.js:127 `FL({ en: s.short, ur: '<bdi>n</bdi> · ' + s.ur })`): in Urdu the English short
                name stands small under it (the floor's two-line words); one line where there is none */}
            <span className="fw-dpick-name">
              <FloorWords
                words={
                  <>
                    <bdi>{dept.no}</bdi> · <bdi>{dept.shortName}</bdi>
                  </>
                }
                english={dept.id ? model.english?.[dept.id] : null}
              />
            </span>
            {on ? (
              <span className="fw-dpick-on" aria-hidden="true">
                <Check />
              </span>
            ) : null}
          </FloorButton>
        )
      })}
      {model.warehouse !== undefined ? (
        <FloorButton
          size="md"
          variant="secondary"
          className={`fw-dpick-tile ${departmentToneClass('slate')}`}
          aria-pressed={model.warehouse}
          heldReason={model.busy ? tb('homePage.loading') : null}
          onClick={() => onAction({ type: 'pickWarehouse' })}
        >
          <Warehouse className="fw-dpick-icon" aria-hidden="true" />
          <span className="fw-dpick-name">{fww('name')}</span>
          {model.warehouse ? (
            <span className="fw-dpick-on" aria-hidden="true">
              <Check />
            </span>
          ) : null}
        </FloorButton>
      ) : null}
    </div>
  )
}
