import type { Issue } from '../../core/errors'
import type { CheckResult } from '../../core/overrides'
import type { ReleaseCheck, ReleaseCheckCode, ReleaseChecklist } from './release'

/**
 * owr-ov-b1 — the work-order release's stops a person may pass with a reason (design/finish-audit-2026-12-03 BLOCKS B11, B13, B14,
 * B16; the Owner, 2026-12-04: "in manufacturing, everything should be able to be overridden"), on the override kit (core/overrides.ts):
 * each is a WARNING the person passes with "Do it anyway…" and a reason, kept on every audit row of the act (`after.overridden`).
 * Who may: who may release (workorders.release) or print and start (production.print.start); a cell outside what the revision is
 * released for also needs product.bom.release (BLOCKS B14). Pure: apps/factory-api's release, its check and the print read it.
 *
 *   BOM_GAP        B13  a cell line the revision's BOM does not cover: no material is planned for it      `cells/<id>/bom/<line>`
 *   SIZE_RANGE     B14  a cell's size is no longer in the style's size range                              `cells/<id>/size`
 *   RELEASE_SCOPE  B14  a cell outside what the revision is released for (+ product.bom.release)          `cells/<id>/scope`
 *   MEASUREMENTS   B16  a made-to-measure unit: no measurement template, made to measure not started,     `cells/<id>/mtm`,
 *                       its measures not reviewed by the factory (owr-print-override)                     `cells/<id>/measures`
 *   REVISION_DRAFT B9   (owr-ov-b3) the work order's revision is a DRAFT: "Release revision N and start"  `checks/REVISION/draft`
 *                       releases it first (the product's own release, its "Release as is" stops passed with the same
 *                       reason by a holder of product.release.override), then the work order — with product.bom.release
 *   NO_LABEL       B10  (owr-ov-b2) the revision names no garment label template: the work starts       `checks/LABEL_TEMPLATE/none`
 *                       without one; the garment labels refuse in words until a revision names one (the law's
 *                       LABEL_PRINT gate stays). The database lets a work order of such a revision carry none
 *                       (its label is the revision's)
 *   LABEL_RETIRED B10  (owr-ov-bmig) the revision's label template is RETIRED: the work order keeps it     `checks/LABEL_TEMPLATE/retired`
 *                       (the database's release guard reads the same code; the LABEL_PRINT gate stays)
 *   NO_WORK_CENTRE B12  (owr-ov-bmig) a kind of work with no active work centre on the site: its steps     `checks/WORK_CENTRES/<kind>`,
 *                       are left out of the work order; a routing with no step (or none for these cells):  `…/none`, `…/steps/<seq>`
 *                       the work order goes with what it has (the release guard reads the same code)
 *   MEASUREMENTS   B4   (owr-ov-bmig) also a made-to-measure unit that names no measurement profile: its     `cells/<id>/profile`
 *                       measures are in the order's files (the cell and release guards read the same code)
 *
 *   OLD_VERSION         the work order's version was in use before and another one is now: an order that keeps its   `checks/REVISION/old`
 *                       version (the customer said yes to it, or its first pieces left) is made to it. A tick is enough (the
 *                       release guard reads the same code; a version that was never in use stays refused)
 *
 * Every other stop stays hard, in today's words: REVISION otherwise (the database's release guard), CERTIFICATE (B11: the compliance gate's own
 * override in force passes it — certificateOverridden), a work order with no cell, BATCH_NUMBER, HOLDS (the database), and MATERIAL,
 * which keeps its own reason (the release's materialOverride). The deposit is no check at all (owr-s2-f15dep).
 */

export const RELEASE_OVERRIDE_CODES = ['REVISION_DRAFT', 'OLD_VERSION', 'BOM_GAP', 'SIZE_RANGE', 'RELEASE_SCOPE', 'MEASUREMENTS', 'NO_LABEL', 'LABEL_RETIRED', 'NO_WORK_CENTRE'] as const
export type ReleaseOverrideCode = (typeof RELEASE_OVERRIDE_CODES)[number]

/** What the person holds beyond the act's own right. */
export interface ReleaseOverrideRights {
  /** product.bom.release over the style: a cell outside the revision's released scope may be passed. */
  readonly scope: boolean
  /** owr-ov-b3 (BLOCKS B9): product.bom.release over the style too — a DRAFT revision may be released first ("Release revision N and start"). */
  readonly revision?: boolean
}

/** The work places' check of a product that has no steps at all: no place is missing. It passes with the code of a missing place (the release guard reads that one). */
export const NO_STEPS_PATH = 'checks/WORK_CENTRES/none'

/** The label check's path for a revision that names no label, on a product traced by batch (labelCheck). */
export const NO_LABEL_PATH = 'checks/LABEL_TEMPLATE/none'

/** The kit's code of ONE problem of a BLOCKED check (by its path), or null: no override passes it. */
export function releaseOverrideCodeOf(code: ReleaseCheckCode, issue: Pick<Issue, 'path'>): ReleaseOverrideCode | null {
  const parts = issue.path.split('/')
  if (code === 'LABEL_TEMPLATE' && issue.path === NO_LABEL_PATH) return 'NO_LABEL' // owr-ov-b2 (BLOCKS B10)
  if (code === 'REVISION' && issue.path === 'checks/REVISION/draft') return 'REVISION_DRAFT' // owr-ov-b3 (BLOCKS B9)
  if (code === 'REVISION' && issue.path === 'checks/REVISION/old') return 'OLD_VERSION'
  if (code === 'LABEL_TEMPLATE' && issue.path === 'checks/LABEL_TEMPLATE/retired') return 'LABEL_RETIRED' // owr-ov-bmig (BLOCKS B10)
  if (code === 'WORK_CENTRES' && issue.path.startsWith('checks/WORK_CENTRES/')) return 'NO_WORK_CENTRE' // owr-ov-bmig (BLOCKS B12)
  if (parts[0] !== 'cells' || !parts[1]) return null
  if (code === 'BOM' && parts[2] === 'bom' && parts.length === 4) return 'BOM_GAP'
  if (code !== 'CELLS' || parts.length !== 3) return null
  if (parts[2] === 'size') return 'SIZE_RANGE'
  if (parts[2] === 'scope') return 'RELEASE_SCOPE'
  if (parts[2] === 'mtm' || parts[2] === 'measures' || parts[2] === 'profile') return 'MEASUREMENTS' // owr-ov-bmig (B4): `profile`
  return null
}

/** The code this person may pass for that problem, or null (a hard stop for them). */
export function passableCodeOf(code: ReleaseCheckCode, issue: Pick<Issue, 'path'>, rights: ReleaseOverrideRights): ReleaseOverrideCode | null {
  const found = releaseOverrideCodeOf(code, issue)
  if (found === 'RELEASE_SCOPE' && !rights.scope) return null
  if (found === 'REVISION_DRAFT' && rights.revision !== true) return null // owr-ov-b3 (B9): product.bom.release
  return found
}

export interface ReleaseOverrides {
  /** The warnings this person may pass with a reason: one per code, its problems' words together, in the kit's shape. */
  readonly warnings: readonly CheckResult[]
  /** The blocked problems nobody passes here (MATERIAL's included: it has its own reason). */
  readonly hard: readonly Issue[]
}

/** A release checklist sorted for the override kit (see the module's head). */
export function releaseOverrides(checklist: Pick<ReleaseChecklist, 'checks'>, rights: ReleaseOverrideRights): ReleaseOverrides {
  const found = new Map<ReleaseOverrideCode, Issue[]>()
  const hard: Issue[] = []
  for (const check of checklist.checks) {
    if (check.state !== 'BLOCKED') continue
    for (const issue of check.problems) {
      const code = passableCodeOf(check.code, issue, rights)
      if (code) found.set(code, [...(found.get(code) ?? []), issue])
      else hard.push(issue)
    }
  }
  const warnings = RELEASE_OVERRIDE_CODES.filter((code) => found.has(code)).map((code): CheckResult => {
    const issues = found.get(code)!
    const said = issues.every((issue) => issue.words) ? { en: issues.map((issue) => issue.words!.en).join(' '), it: issues.map((issue) => issue.words!.it).join(' ') } : null
    return { code, words: issues.map((issue) => issue.message).join(' '), ...(said ? { said } : {}), overridable: true }
  })
  return { warnings, hard }
}

/** A BLOCKED check whose every problem this person may pass (the record's "Release anyway…" is offered for it). */
export function checkPassable(check: Pick<ReleaseCheck, 'code' | 'state' | 'problems'>, rights: ReleaseOverrideRights): boolean {
  return check.state === 'BLOCKED' && check.problems.length > 0 && check.problems.every((issue) => passableCodeOf(check.code, issue, rights) !== null)
}

// ---- B11: the compliance gate's override in force -----------------------------------------------------------------------------

/** A certificate-coverage override of the work-order release gate in force for this work order (a GateEvent OVERRIDDEN). */
export interface CertificateOverride {
  readonly until: Date
  readonly reason: string | null
}

/**
 * BLOCKS B11: W1's CERTIFICATE check honours the compliance gate's own override (Compliance › a refused release › Override, the
 * requirement's role, a reason, an end): while it is in force the check is OVERRIDDEN, its problems kept — before, the gate let the
 * work order pass and this check still refused it, so the override never worked. The law still locks the label print, the final
 * release and the shipment.
 */
export function certificateOverridden(check: ReleaseCheck, override: CertificateOverride | null): ReleaseCheck {
  if (check.code !== 'CERTIFICATE' || check.state !== 'BLOCKED' || override === null) return check
  const until = override.until.toISOString().slice(0, 10)
  const why = override.reason?.trim() ? ` (${override.reason.trim()})` : ''
  return { ...check, state: 'OVERRIDDEN', message: `${check.message} The compliance override of this release lets it go until ${until}${why}; the label, the final release and the shipment still need the certificate.` }
}

/** The words the print and the release answer with when a passable stop was not given its reason (409). */
export const RELEASE_OVERRIDE_WORDS = Object.freeze({
  en: 'The work can start anyway: say why (the reason is kept with the release).',
  it: 'Il lavoro può partire comunque: scrivi perché (il motivo resta con il rilascio).',
})
