import { readyDepartment, WORK_GIVES, workOfKind, type DepartmentWork } from '@nexus/factory-domain/production/departments/ready'
import type { Department, DepartmentAnswer } from '../../../../../lib/department/model'
import type { DeptLook, Words } from '../route/model'
import type { DepartmentOrderEntry, DepartmentRename } from './departments-api'

/**
 * owb-pd6 step 6.3 (S4; design plan § 5x; prototype prod.js deptAdd, deptName, deptClose) — Manage, the departments list's small
 * switch in the route builder: who sees it (production.departments.manage only: the designer and sales have no Manage), what each row
 * allows (a floor department — `floorReady` — keeps its name and never closes: "on the floor"; a closed one opens again and is not
 * renamed), the name rules before anything is sent (a name is needed; the same name twice is refused, case not counted), and the
 * list after the server's answer. No React, no API.
 * "What happens here?" (factory-domain departments/ready.ts): asked of a new department, and it may be said of one that is there
 * already unless it is one of the ready list; the kind of work centre follows, so the quality step and Packing are known for what they are.
 * owr-s4-6b (6.5, D4; design gap: the prototype has no reorder control, `P/floor.js:128` is the seed's order — the builder's own ↑ ↓):
 * a department moves one place up or down in the factory's ONE order; what is sent is the whole order again, every department once
 * (closed ones too) at its version (`PUT /production/departments/order`, owr-s4-5 step 4).
 */

export const MANAGE_RIGHT = 'production.departments.manage'
export const DEPARTMENT_NAME_MAX = 40

/** The Manage switch is drawn only for this right. */
export const mayManage = (can: (permission: string) => boolean): boolean => can(MANAGE_RIGHT)

export interface ManageRow {
  readonly id: string
  readonly dept: Department
  readonly closed: boolean
  /** "on the floor": fixed name, no lock. */
  readonly floorReady: boolean
  /** The name may be changed here. */
  readonly rename: boolean
  /** The lock (close / open) is drawn. */
  readonly lock: boolean
  /** Made in this window: the mark "new". */
  readonly fresh: boolean
  /** What happens there, when it may be said here; null: closed, or one of the ready departments (theirs is known). */
  readonly work: DepartmentWork | null
  /** owr-s4-6b: ↑ moves it (not the first). */
  readonly up: boolean
  /** owr-s4-6b: ↓ moves it (not the last). */
  readonly down: boolean
}

/** May "What happens here?" be said of it (the server checks again): it is open, and not one of the ready list with its own kind. */
export function workSayable(look: Pick<DeptLook, 'closed' | 'kind' | 'dept'>): boolean {
  if (look.closed || look.kind === null) return false
  const ready = readyDepartment(look.dept.no)
  return !(ready && ready.kind === look.kind && [ready.name, ready.it, ready.shortName].includes(look.dept.name))
}

/** This work puts the department on the floor at once, for good: its name stays and it cannot be closed (said before the press). */
export const goesOnFloor = (work: DepartmentWork): boolean => WORK_GIVES[work].floorReady

/** Every department (closed ones too, at the end of their place), with what Manage allows on it. */
export function manageRowsOf(looks: readonly DeptLook[], fresh: ReadonlySet<string>): ManageRow[] {
  return looks.map((look, index) => ({
    id: look.id,
    dept: look.dept,
    closed: look.closed,
    floorReady: look.floorReady,
    rename: !look.floorReady && !look.closed,
    lock: !look.floorReady,
    fresh: fresh.has(look.id),
    work: workSayable(look) ? workOfKind(look.kind!) : null,
    up: index > 0,
    down: index < looks.length - 1,
  }))
}

/**
 * owr-s4-6b (D4): the factory's order after one department moves one place up (-1) or down (+1) — every department once (closed ones
 * too), each at its version, as `PUT /production/departments/order` takes it. null: it is first (up) or last (down) already, or no
 * department of the list has this id.
 */
export function orderAfterMove(looks: readonly DeptLook[], departmentId: string, delta: -1 | 1): DepartmentOrderEntry[] | null {
  const from = looks.findIndex((look) => look.id === departmentId)
  const to = from + delta
  if (from < 0 || to < 0 || to >= looks.length) return null
  const next = [...looks]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next.map((look) => ({ id: look.id, version: look.version ?? 1 }))
}

/** Why a name is refused before it is sent (the server checks again): none typed, or another department's name. */
export function nameProblemOf(name: string, looks: readonly DeptLook[], selfId: string | null): Words | null {
  const wanted = name.trim().toLowerCase()
  if (!wanted) return { key: 'refusal.NAME_EMPTY' }
  const taken = looks.some((look) => look.id !== selfId && [look.dept.name, look.dept.shortName].some((each) => each.trim().toLowerCase() === wanted))
  return taken ? { key: 'refusal.NAME_TAKEN' } : null
}

/** A rename as sent: in English the base name (and its short name, the ONE name of every chip); in another language that language's name. */
export function renameOf(row: Pick<DepartmentAnswer, 'nameI18n'>, name: string, locale: string): DepartmentRename {
  const value = name.trim().slice(0, DEPARTMENT_NAME_MAX)
  return locale === 'en' ? { name: value, shortName: value } : { nameI18n: { ...(row.nameI18n ?? {}), [locale]: value } }
}

/** The list after the server answered one department: replaced where it was, else added; in the factory's order. */
export function withDepartment(rows: readonly DepartmentAnswer[], row: DepartmentAnswer): DepartmentAnswer[] {
  const next = rows.some((each) => each.id === row.id) ? rows.map((each) => (each.id === row.id ? row : each)) : [...rows, row]
  return next.sort((a, b) => (a.seq ?? a.number) - (b.seq ?? b.number) || a.number - b.number)
}
