import { z } from 'zod'
import type { DepartmentWork } from '@nexus/factory-domain/production/departments/ready'
import type { ApiClient } from '../../../../../lib/api/client'
import type { DepartmentAnswer } from '../../../../../lib/department/model'
import { departmentsAnswerSchema } from '../../../../../lib/department/use-departments'
import { writeKey } from '../route/api'

/**
 * owb-pd6 step 6.3 (S4; design plan § 5x; brief owb-pd-server.md pd1 step 1.3) — Manage, inside the route builder: add a department
 * (a name and what happens there; the server gives the number, the tone, the icon, the kind of work centre and its ONE default library operation), rename it, close it (it leaves
 * the list, the routes keep it, nothing is deleted) or open it again. Right: production.departments.manage. Each answers
 * `{ department }` — the same row as `GET /production/departments` (lib/department's own zod), with its `version` (pd1, PR #2054: sent
 * back on a rename, a close or an open). The route parameter is the department's id (`:departmentId`). Closing archives its default
 * `DEPT-n` operation, opening makes it active again. Refusals (code at `refusal/<code>`): NAME_EMPTY 400 · NAME_TAKEN 409 · FLOOR_FIXED
 * 409 (a floor department keeps its name and short name) · WORK_… 409 (what stands in the way of another kind of work, named at
 * `refusal/names`) · CLOSED 409 (a closed one is opened before a rename) · CODE_TAKEN 409 · a
 * stale version 409 — builder/model.ts refusalOf says them in words.
 * owr-s4-6b (D4; owr-s4-5 step 4): the factory's ONE order of its departments — `PUT /production/departments/order` with every
 * department once (closed ones too), each at its version; it answers the whole list again, by seq. Refusals: ORDER_TWICE, ORDER_UNKNOWN,
 * ORDER_MISSING 400 · a stale version 409. No "moved" event yet (S5's file): the window takes the answer as the list read again.
 */

const oneDepartment = z.object({ department: departmentsAnswerSchema.shape.departments.element })
const PATH = '/production/departments'
const at = (id: string) => `${PATH}/${encodeURIComponent(id)}`

/** `POST /production/departments { name, work }` — a new department, ACTIVE, with the next number; `work` = what happens there. */
export function addDepartment(api: ApiClient, name: string, work: DepartmentWork): Promise<DepartmentAnswer> {
  return api.post(PATH, { body: { name, work }, schema: oneDepartment, ...writeKey() }).then((answer) => answer.department)
}

/** `POST /production/departments/:id/work { version, work }` — what happens in a department that is there already. */
export function sayWork(api: ApiClient, row: Pick<DepartmentAnswer, 'id' | 'version'>, work: DepartmentWork): Promise<DepartmentAnswer> {
  return api.post(`${at(row.id)}/work`, { body: { version: row.version ?? 1, work }, schema: oneDepartment, ...writeKey() }).then((answer) => answer.department)
}

/** `POST /production/departments/ready { numbers }` — departments of the ready list, by number; the answer is every department. */
export function addReadyDepartments(api: ApiClient, numbers: readonly number[]): Promise<readonly DepartmentAnswer[]> {
  return api.post(`${PATH}/ready`, { body: { numbers }, schema: departmentsAnswerSchema, ...writeKey() }).then((answer) => answer.departments)
}

/** A rename as sent: the base name and short name (English), or the page language's name. */
export type DepartmentRename = { readonly name: string; readonly shortName: string } | { readonly nameI18n: Readonly<Record<string, string>> }

/** `PATCH /production/departments/:id { version, … }` — a new name; every route shows it (its default operation is renamed too). */
export function renameDepartment(api: ApiClient, row: Pick<DepartmentAnswer, 'id' | 'version'>, rename: DepartmentRename): Promise<DepartmentAnswer> {
  return api.request('PATCH', at(row.id), { body: { version: row.version ?? 1, ...rename }, schema: oneDepartment, ...writeKey() }).then((answer) => answer.department)
}

/** One department's place in the order as sent: its id and the version read. */
export interface DepartmentOrderEntry {
  readonly id: string
  readonly version: number
}

/** `PUT /production/departments/order { order }` — the factory's order; the answer is every department again, by seq. */
export function orderDepartments(api: ApiClient, order: readonly DepartmentOrderEntry[]): Promise<DepartmentAnswer[]> {
  return api.request('PUT', `${PATH}/order`, { body: { order }, schema: departmentsAnswerSchema, ...writeKey() }).then((answer) => [...answer.departments].sort((a, b) => (a.seq ?? a.number) - (b.seq ?? b.number) || a.number - b.number))
}

/** `POST /production/departments/:id/close|open { version }`. */
export function setDepartmentOpen(api: ApiClient, row: Pick<DepartmentAnswer, 'id' | 'version'>, open: boolean): Promise<DepartmentAnswer> {
  return api.post(`${at(row.id)}/${open ? 'open' : 'close'}`, { body: { version: row.version ?? 1 }, schema: oneDepartment, ...writeKey() }).then((answer) => answer.department)
}
