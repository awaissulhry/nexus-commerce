'use client'

import { useEffect, useRef, type KeyboardEvent } from 'react'
import { ChevronDown, ChevronUp, Lock, LockOpen, Plus, SlidersHorizontal } from 'lucide-react'
import type { DepartmentWork } from '@nexus/factory-domain/production/departments/ready'
import { Banner } from '@nexus/ui/components'
import { Button, Input, Tag, ToolbarButton } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import type { Words } from '../../route/model'
import { DEPARTMENT_NAME_MAX, goesOnFloor, type ManageRow } from '../manage'
import '../../../../../../lib/department/department.css'
import { DeptFlag } from './DeptFlag'
import { WorkSelect } from './WorkSelect'
import '../builder.css'

/**
 * owb-pd6 step 6.3 (S4; design plan § 5x; prototype prod.js routeBuilder's `pal` with Manage ON) — the departments list with Manage ON,
 * inside the route builder (no new page, no new window): a name field + Add (the new row is marked "new" and goes into the route at
 * once with its +), a rename in the row (Enter or leaving the field saves it; every route shows the new name), the lock closes a
 * department (it leaves the list, the routes keep it) or opens it again. A floor department keeps its name and has no lock ("on the
 * floor"). A refusal is said in words under the list. Draws its model; fetches nothing (../RouteBuilderWindow.tsx).
 * owr-s4-6b (6.5, D4; design gap: the prototype has no reorder control — the builder's own ↑ ↓, as the route's rows): every row ends
 * with ↑ ↓ (Alt + ↑ / Alt + ↓ anywhere on the row, the key hint in the route's ONE ⓘ); a move is the factory's order for every list.
 * The focus stays on the moved row's button (on the other one when it reached the first or last place).
 * owr-s4-11 (look SP-11, prototype prod.js routeBuilder + rbManage + deptAdd): Manage pressed stays outlined with the primary's tint
 * (builder.css); the ↑ ↓ are the design's chevrons (its route rows' arrows); "Add" is solid — a press without a name, or with a name
 * that is there already, says why under the list (the design's sayBad / "dup"), only a running write holds it.
 * "What happens here?": a choice beside the name of a new department (asked before Add) and of one whose work may still be said; there
 * another answer waits for Save, with what it means under it, because a department the floor works with keeps its name for good.
 */

export interface ManageViewModel {
  readonly rows: readonly ManageRow[]
  /** What is typed in a row's name field, by department id (absent: its name as it is). */
  readonly drafts: Readonly<Record<string, string>>
  /** What happens there, chosen in a row and not saved yet, by department id. */
  readonly works: Readonly<Record<string, DepartmentWork>>
  readonly newName: string
  /** What happens in the new department ('' = not said yet). */
  readonly newWork: DepartmentWork | ''
  /** Why Add is held: only a write running (owr-s4-11: a missing or taken name is said when Add is pressed). */
  readonly addHeld: Words | null
  readonly busy: boolean
  readonly problem: Words | null
  /** What the last act did ("Cutting is closed. …"), read out politely. */
  readonly done: Words | null
}

export interface ManageViewActions {
  readonly onDraft: (departmentId: string, text: string) => void
  readonly onRename: (departmentId: string) => void
  readonly onLock: (departmentId: string, open: boolean) => void
  /** owr-s4-6b: one place up (-1) or down (+1) in the factory's order. */
  readonly onMove: (departmentId: string, delta: -1 | 1) => void
  /** Another answer to "What happens here?" in a row: kept until Save. */
  readonly onWork: (departmentId: string, work: DepartmentWork) => void
  readonly onSaveWork: (departmentId: string) => void
  readonly onNewName: (text: string) => void
  readonly onNewWork: (work: DepartmentWork) => void
  readonly onAddDepartment: () => void
}

/** The small switch beside "Departments" (production.departments.manage only). */
export function ManageSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const t = useT('products-route')
  return (
    // owb-pd-lm10 (LOOK MATCH, prototype `rbManage`): a button that stays pressed while the list is the departments' own.
    <Button size="sm" className="fw-rb-manage" aria-pressed={on} onClick={() => onChange(!on)}>
      <SlidersHorizontal size={14} aria-hidden /> {t('manage.switch')}
    </Button>
  )
}

export function ManageDepartments({ model, actions }: { model: ManageViewModel; actions: ManageViewActions }) {
  const t = useT('products-route')
  const say = (words: Words) => t(words.key, words.params)
  // owr-s4-6b: the move that is out; when the list answers, the focus goes back to that row — its name field when the keys were pressed
  // there, else its button (the other one when the row reached the first or last place).
  const list = useRef<HTMLUListElement>(null)
  const moving = useRef<{ readonly id: string; readonly delta: -1 | 1; readonly field: boolean } | null>(null)
  const order = model.rows.map((row) => row.id).join(',')
  useEffect(() => {
    const out = moving.current
    if (model.busy || !out || !list.current) return
    moving.current = null
    const field = out.field ? list.current.querySelector<HTMLInputElement>(`[data-fw-mrow="${out.id}"] input`) : null
    if (field) {
      field.focus()
      return
    }
    const button = (delta: -1 | 1) => list.current?.querySelector<HTMLButtonElement>(`[data-fw-move="${out.id}:${delta}"]`) ?? null
    const same = button(out.delta)
    ;(same && !same.disabled ? same : button(out.delta === -1 ? 1 : -1))?.focus()
  }, [model.busy, order])
  const move = (departmentId: string, delta: -1 | 1, field = false) => {
    moving.current = { id: departmentId, delta, field }
    actions.onMove(departmentId, delta)
  }
  /** Alt + ↑ / Alt + ↓ anywhere on a row (its name field, its buttons) moves it. */
  const moveByKeys = (row: ManageRow) => (event: KeyboardEvent<HTMLLIElement>) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    if (model.busy || !(event.key === 'ArrowUp' ? row.up : row.down)) return
    move(row.id, event.key === 'ArrowUp' ? -1 : 1, (event.target as HTMLElement).tagName === 'INPUT')
  }
  return (
    <div className="fw-rb-col">
      <p className="fw-rb-hint">{t('manage.hint')}</p>
      <ul ref={list} className="fw-rb-list" aria-label={t('manage.listLabel')}>
        {model.rows.map((row) => (
          <li key={row.id} className="fw-rb-dept fw-rb-mrow" data-closed={row.closed || undefined} data-fw-mrow={row.id} onKeyDown={moveByKeys(row)}>
            {row.rename ? (
              <>
                <DeptFlag dept={row.dept} />
                <Input
                  size="sm"
                  fieldClassName="fw-rb-mname"
                  value={model.drafts[row.id] ?? row.dept.shortName}
                  maxLength={DEPARTMENT_NAME_MAX}
                  disabled={model.busy}
                  aria-label={t('manage.nameOf', { name: row.dept.shortName })}
                  onChange={(event) => actions.onDraft(row.id, event.target.value)}
                  onBlur={() => actions.onRename(row.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      actions.onRename(row.id)
                    }
                  }}
                />
              </>
            ) : (
              <>
                <DeptFlag dept={row.dept} />
                <span className="fw-rb-name">{row.dept.shortName}</span>
              </>
            )}
            {row.work && <WorkSelect value={model.works[row.id] ?? row.work} label={t('manage.work.of', { name: row.dept.shortName })} disabled={model.busy} onChange={(work) => actions.onWork(row.id, work)} />}
            {row.closed && <Tag tone="warning">{t('manage.closed')}</Tag>}
            {row.fresh && <Tag tone="neutral">{t('builder.new')}</Tag>}
            <span className="fw-rb-grow" />
            {row.floorReady && <span className="fw-rb-times">{t('manage.onFloor')}</span>}
            {row.lock && (
              <ToolbarButton
                icon={row.closed ? <LockOpen size={16} /> : <Lock size={16} />}
                label={row.closed ? t('manage.openOf', { name: row.dept.shortName }) : t('manage.closeOf', { name: row.dept.shortName })}
                description={row.closed ? t('manage.openHint') : t('manage.closeHint')}
                active={row.closed}
                disabled={model.busy}
                onClick={() => actions.onLock(row.id, row.closed)}
              />
            )}
            {/* owr-s4-6b (D4): ↑ ↓ end every row, so they stand in one column (a floor department has no lock). */}
            <ToolbarButton icon={<ChevronUp size={16} />} label={t('manage.upOf', { name: row.dept.shortName })} disabled={model.busy || !row.up} data-fw-move={`${row.id}:-1`} onClick={() => move(row.id, -1)} />
            <ToolbarButton icon={<ChevronDown size={16} />} label={t('manage.downOf', { name: row.dept.shortName })} disabled={model.busy || !row.down} data-fw-move={`${row.id}:1`} onClick={() => move(row.id, 1)} />
            {row.work && model.works[row.id] !== undefined && model.works[row.id] !== row.work && (
              <span className="fw-rb-mwork">
                <span className="fw-rb-hint">{row.floorReady ? null : t(goesOnFloor(model.works[row.id]!) ? 'manage.work.onFloor' : 'manage.work.notOnFloor')}</span>
                <Button size="sm" variant="primary" disabled={model.busy} onClick={() => actions.onSaveWork(row.id)}>
                  {t('manage.work.save')}
                </Button>
              </span>
            )}
            {/* owb-pd-lm14 (prototype routeBuilder in Manage): no "+" while managing — adding to the route is the list's job, Manage off. */}
          </li>
        ))}
        <li className="fw-rb-dept fw-rb-mnew">
          <Input
            size="sm"
            fieldClassName="fw-rb-mname"
            value={model.newName}
            maxLength={DEPARTMENT_NAME_MAX}
            placeholder={t('manage.newPlaceholder')}
            aria-label={t('manage.newLabel')}
            onChange={(event) => actions.onNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                actions.onAddDepartment()
              }
            }}
          />
          <WorkSelect value={model.newWork} label={t('manage.work.ofNew')} disabled={model.busy} onChange={actions.onNewWork} />
          <Button size="sm" heldReason={model.addHeld ? say(model.addHeld) : null} onClick={actions.onAddDepartment}>
            <Plus size={13} aria-hidden /> {t('manage.add')}
          </Button>
          {model.newWork !== '' && <span className="fw-rb-mwork fw-rb-hint">{t(goesOnFloor(model.newWork) ? 'manage.work.onFloor' : 'manage.work.notOnFloor')}</span>}
        </li>
      </ul>
      <div aria-live="polite" className="fw-rb-notes">
        {model.problem && <Banner tone="danger" title={say(model.problem)} />}
        {model.done && <p className="fw-rb-note">{say(model.done)}</p>}
      </div>
    </div>
  )
}
