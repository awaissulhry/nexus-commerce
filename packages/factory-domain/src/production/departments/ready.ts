import type { WorkCentreKind } from '../../product/routing/operations'

/**
 * The ready departments: the ONE list of the departments a garment factory may have, each with its number for ever, its names
 * (English, Italian, Urdu), the kind of work centre its work runs at, its icon and its tone. Pure. Read by the factory-db seed
 * (every one of the nine), by "Which departments do you have?" (the six of READY_NUMBERS as ticks, the rest under "Another one…")
 * and by the command that makes them (apps/factory-api modules/production/departments/ready.ts).
 *
 *   number      1 to 9 are kept for this list: a department made by hand starts at 10 (rules FIRST_MADE_NUMBER), because a step or
 *               a station that names only a kind finds its department by number (./kinds departmentOfKind)
 *   kind        what the screens and the rules know it by: the quality step is INSPECTION, a route ends in PACKING
 *   floorReady  the floor has screens for it from the first day: its name stays and it never closes (the database's guard)
 *   the turn    the factory's order of its departments (Design · Pattern · Cutting · Molding · Patch & print · Stitching ·
 *               Assembly · Quality · Packing); `seq` = place × 10, so one taken later comes in at its own place
 *
 * The Urdu names are DRAFT words: a native reader checks them before a site switches Urdu on.
 */

export interface ReadyDepartment {
  readonly number: number
  readonly name: string
  readonly shortName: string
  readonly it: string
  readonly ur: string
  readonly kind: WorkCentreKind
  /** One of the grid tones. */
  readonly tone: string
  /** A lucide icon id in kebab case. */
  readonly icon: string
  readonly floorReady: boolean
}

export const READY_DEPARTMENTS = [
  { number: 1, name: 'Pattern', shortName: 'Pattern', it: 'Cartamodello', ur: 'پیٹرن', kind: 'CUTTING', tone: 'blue', icon: 'ruler', floorReady: true },
  { number: 2, name: 'Cutting', shortName: 'Cutting', it: 'Taglio', ur: 'کٹنگ', kind: 'CUTTING', tone: 'orange', icon: 'scissors', floorReady: true },
  { number: 3, name: 'Patchwork & printing', shortName: 'Patch & print', it: 'Patchwork e stampa', ur: 'پیچ ورک اور پرنٹنگ', kind: 'FINISHING', tone: 'pink', icon: 'layers', floorReady: true },
  { number: 4, name: 'Stitching', shortName: 'Stitching', it: 'Cucitura', ur: 'سلائی', kind: 'SEWING', tone: 'cyan', icon: 'shirt', floorReady: true },
  { number: 5, name: 'Quality check', shortName: 'Quality', it: 'Controllo qualità', ur: 'کوالٹی چیک', kind: 'INSPECTION', tone: 'purple', icon: 'shield-check', floorReady: true },
  { number: 6, name: 'Packing', shortName: 'Packing', it: 'Imballaggio', ur: 'پیکنگ', kind: 'PACKING', tone: 'yellow', icon: 'package', floorReady: true },
  { number: 7, name: 'Product design', shortName: 'Design', it: 'Progettazione prodotto', ur: 'پروڈکٹ ڈیزائن', kind: 'FINISHING', tone: 'indigo', icon: 'pencil', floorReady: false },
  { number: 8, name: 'Injection molding', shortName: 'Molding', it: 'Stampaggio a iniezione', ur: 'انجیکشن مولڈنگ', kind: 'ASSEMBLY', tone: 'brown', icon: 'droplet', floorReady: false },
  { number: 9, name: 'Assembly', shortName: 'Assembly', it: 'Assemblaggio', ur: 'اسمبلی', kind: 'ASSEMBLY', tone: 'lime', icon: 'boxes', floorReady: false },
] as const satisfies readonly ReadyDepartment[]

/** The six a factory ticks: what a suit passes, in route order. */
export const READY_NUMBERS: readonly number[] = Object.freeze([1, 2, 3, 4, 5, 6])
/** Offered beside a typed name under "Another one…". */
export const READY_MORE: readonly number[] = Object.freeze([8])

export const readyDepartment = (number: number): ReadyDepartment | null => READY_DEPARTMENTS.find((entry) => entry.number === number) ?? null

/** The factory's order of its departments, by number. It only orders lists; a basket follows its route's steps. */
export const DEPARTMENT_TURN: readonly number[] = Object.freeze([7, 1, 2, 8, 3, 4, 9, 5, 6])
/** The `seq` of a ready department: its place in the turn × 10. */
export const readySeq = (number: number): number => (DEPARTMENT_TURN.indexOf(number) + 1) * 10

/** The names per language a ready department is written with. */
export const readyNames = (entry: ReadyDepartment): { readonly en: string; readonly it: string; readonly ur: string } => ({ en: entry.name, it: entry.it, ur: entry.ur })

// ---- which of them the factory has -----------------------------------------------------------------------------------------

export interface KnownDepartment {
  readonly id: string
  readonly number: number
  readonly name: string
  readonly shortName: string
  readonly workCentreKind: string
}

const same = (a: string, b: string): boolean => a.trim().toLocaleLowerCase('en') === b.trim().toLocaleLowerCase('en')

/**
 * The factory's own department that stands for a ready one, or null: the one with its number and its kind, else one that answers
 * to its name (typed by hand before; its work may still be the wrong kind: the screen offers to say what happens there).
 */
export function madeOf<Department extends KnownDepartment>(entry: ReadyDepartment, departments: readonly Department[]): Department | null {
  const numbered = departments.find((department) => department.number === entry.number && department.workCentreKind === entry.kind)
  if (numbered) return numbered
  const names = [entry.name, entry.shortName, entry.it]
  return departments.find((department) => names.some((name) => same(name, department.name) || same(name, department.shortName))) ?? null
}

/** The ready departments of `numbers` the factory lacks, in the list's order (a number that is not on the list is left out). */
export function missingReady(numbers: readonly number[], departments: readonly KnownDepartment[]): ReadyDepartment[] {
  return READY_DEPARTMENTS.filter((entry) => numbers.includes(entry.number) && madeOf(entry, departments) === null)
}

// ---- "What happens here?" ------------------------------------------------------------------------------------------------

/** What a person says of a department they add, or of one whose kind was never said. */
export const DEPARTMENT_WORKS = ['CUTTING', 'SEWING', 'FINISHING', 'CHECK', 'PACKING', 'OTHER'] as const
export type DepartmentWork = (typeof DEPARTMENT_WORKS)[number]

/**
 * What each answer gives: the kind of work centre and whether the floor has screens for it at once. OTHER is ASSEMBLY and not on
 * the floor yet: no screen knows it, so its name may change and it may close.
 */
export const WORK_GIVES: Readonly<Record<DepartmentWork, { readonly workCentreKind: WorkCentreKind; readonly floorReady: boolean }>> = Object.freeze({
  CUTTING: { workCentreKind: 'CUTTING', floorReady: true },
  SEWING: { workCentreKind: 'SEWING', floorReady: true },
  FINISHING: { workCentreKind: 'FINISHING', floorReady: true },
  CHECK: { workCentreKind: 'INSPECTION', floorReady: true },
  PACKING: { workCentreKind: 'PACKING', floorReady: true },
  OTHER: { workCentreKind: 'ASSEMBLY', floorReady: false },
})

/** What happens in a department of this kind (a kind no answer gives: OTHER). */
export const workOfKind = (kind: string): DepartmentWork => DEPARTMENT_WORKS.find((work) => WORK_GIVES[work].workCentreKind === kind) ?? 'OTHER'

// ---- the work centre a kind stands on ------------------------------------------------------------------------------------

/** The code and the name of the ONE work centre made for a kind at a site that has none (the codes a site is set up with), as the ready departments say it. */
export const WORK_CENTRE_OF_KIND: Readonly<Record<Exclude<WorkCentreKind, 'SUBCONTRACT'>, { readonly code: string; readonly name: string; readonly it: string; readonly ur: string }>> = Object.freeze({
  CUTTING: { code: 'CUT', name: 'Cutting', it: 'Taglio', ur: 'کٹنگ' },
  SEWING: { code: 'SEW', name: 'Stitching', it: 'Cucitura', ur: 'سلائی' },
  ASSEMBLY: { code: 'ASM', name: 'Assembly', it: 'Assemblaggio', ur: 'اسمبلی' },
  FINISHING: { code: 'FIN', name: 'Patch & print', it: 'Patchwork e stampa', ur: 'پیچ ورک اور پرنٹنگ' },
  INSPECTION: { code: 'QC', name: 'Quality', it: 'Controllo qualità', ur: 'کوالٹی چیک' },
  PACKING: { code: 'PACK', name: 'Packing', it: 'Imballaggio', ur: 'پیکنگ' },
})

/** Its name at a company that speaks this language: a work centre and a station keep ONE name, so it is written in the company's own. */
export function centreNameOf(kind: Exclude<WorkCentreKind, 'SUBCONTRACT'>, locale: string): string {
  const { name, it, ur } = WORK_CENTRE_OF_KIND[kind]
  return locale === 'it' ? it : locale === 'ur' ? ur : name
}

/** A station's code of the site that is free: the kind's own with a number, SEW-01, SEW-02 … */
export function freeStationCode(kind: Exclude<WorkCentreKind, 'SUBCONTRACT'>, taken: ReadonlySet<string>): string {
  for (let n = 1; ; n++) {
    const code = `${WORK_CENTRE_OF_KIND[kind].code}-${String(n).padStart(2, '0')}`
    if (!taken.has(code)) return code
  }
}

/** A code of the site that is free: the kind's own, else with -2, -3 … (a code is given once at a site). */
export function freeCentreCode(kind: Exclude<WorkCentreKind, 'SUBCONTRACT'>, taken: ReadonlySet<string>): string {
  const { code } = WORK_CENTRE_OF_KIND[kind]
  if (!taken.has(code)) return code
  for (let n = 2; ; n++) if (!taken.has(`${code}-${n}`)) return `${code}-${n}`
}
