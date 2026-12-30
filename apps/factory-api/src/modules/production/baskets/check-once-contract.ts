import { COMPONENTS, LACKS } from '@nexus/factory-domain/compliance/textile-rules/composition'
import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'
import { CHECK_ITEMS, NOTE_MAX } from '@nexus/factory-domain/quality/final/rules'
import { NOT_ON_IT } from '@nexus/factory-domain/quality/final/tiles'
import { LABEL_WAITS } from '@nexus/factory-domain/quality/release/basket'
import { RELEASE_CHECKS } from '@nexus/factory-domain/quality/release/rules'

/**
 * The final check of one basket in ONE press (./check-once.ts):
 *
 *   POST /production/baskets/:bundleId/pass-and-release   floor (its own site, the PIN) and office (the app's code): the step's report,
 *                                                         the signed check, the garment labels, the release. The same press again on a
 *                                                         basket that was checked and waits: the labels and the release only.
 *   POST /production/baskets/pass-and-release             office: several baskets, one code, one result per basket (each its own act)
 *   POST /production/baskets/:bundleId/release/undo       the releaser's own release, before the next step is reported: no reason
 *
 * `released: false` answers what the release waits for and who can clear it: the check is signed and kept.
 */

const clientEventId = z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.')

/** A point of the check as a tick writes it: its code (good), or `NA_` before it (there is no such thing on this garment). */
export const POINT_MARKS = CHECK_ITEMS.flatMap((item) => [item.code, `${NOT_ON_IT}${item.code}`])
const pointMark = z.string().refine((mark) => POINT_MARKS.includes(mark), 'Not a point of the final check.')

const passFields = {
  /** The press, once: the same id again answers what the first one did. */
  clientEventId,
  /** The step the screen shows the basket at; a basket that went on meanwhile is refused. */
  workOrderOperationId: id().optional(),
  /** The office: the points the person looked at on the garment and found good. On the floor the ticks say them. */
  points: z.array(pointMark).max(CHECK_ITEMS.length).optional(),
  /** The office: the step's own list (Stitching, Measures …), looked at and good. On the floor the ticks say them. */
  steps: z.array(z.string().trim().min(1).max(40)).max(40).optional(),
  /** Points that are not quite good and may still pass, each with a few words: a second person then releases the basket. */
  faults: z.array(input({ code: z.string().min(1).max(40), note: z.string().trim().min(3).max(NOTE_MAX) })).max(CHECK_ITEMS.length).optional(),
  /** "I did not make these garments": asked where the site records the station only. */
  notMakerStatement: z.boolean().optional(),
  printerId: id().optional(),
  /** Why the garments go without a label printed here (GARMENT_LABELS_OUTSIDE, a batch style's): asked while none can be printed. */
  override: overrideField().optional(),
}
export const passAndReleaseBody = input(passFields)
export type PassAndReleaseBody = z.infer<typeof passAndReleaseBody>

/** The papers of a style that a release asks for, beside its certificate. */
export const PAPERS = ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] as const
export type Paper = (typeof PAPERS)[number]

export const clearerOut = output({ name: z.string().nullable(), where: z.enum(['OFFICE', 'SIGNED_IN']) })
/** What a label that cannot print lacks, as facts: the screens say it in their own words. */
export const labelWhyOut = output({
  size: z.string().nullable(),
  scaleId: id().nullable(),
  /** The record of measures that a made-to-measure label waits for: only its id. */
  profileId: id().nullable(),
  /** The person was measured again, not the same: when, and which measures (their codes, never a number). */
  again: output({ takenOn: businessDate(), points: z.array(z.string()) }).nullable(),
  /** The person's measures that are missing (codes). */
  lacks: z.array(z.string()),
  /** Its body measures with one end only, and which end is missing. */
  open: z.array(output({ point: z.string(), missing: z.enum(['min', 'max']) })),
  languages: z.array(z.string()),
  /** The textile parts without fibres, and their materials (empty on the floor). */
  parts: z.array(z.enum(COMPONENTS)),
  materials: z.array(output({ id: id(), code: z.string(), name: z.string(), part: z.enum(COMPONENTS), lacks: z.enum(LACKS), by: z.string().optional() })),
  printer: output({ id: id(), code: z.string(), widthMm: z.number().int(), heightMm: z.number().int() }).nullable(),
  label: output({ widthMm: z.string(), heightMm: z.string() }).nullable(),
})

export const waitOut = output({
  code: z.enum([...RELEASE_CHECKS, 'COMPLIANCE']),
  message: z.string(),
  fix: z.string(),
  /** Both in Italian, where they are known. */
  messageIt: z.string().optional(),
  fixIt: z.string().optional(),
  /** A paper is missing; else a second person, a label or a lot. */
  paper: z.boolean(),
  people: z.array(clearerOut),
  toldAt: instant().nullable(),
  /** This reader's own role clears it: their screen gives the way to it. */
  mine: z.boolean(),
  /** The style whose paper it is, and (DOCUMENTS) which of its papers are not on file. */
  styleId: id(),
  papers: z.array(z.enum(PAPERS)),
  /** DOCUMENTS: the languages those papers are not on file in; empty: there is no such paper at all. */
  languages: z.array(z.string()),
  /** DOCUMENTS: each of those papers with its own languages, so that a screen says each missing paper once, with its button. */
  lacks: z.array(output({ paper: z.enum(PAPERS), languages: z.array(z.string()) })),
  /** The override code this wait is passed with, by whoever may release the basket, with a reason; null: no reason passes it. */
  pass: z.string().nullable(),
  /** LABELS: why none can be printed. */
  label: z.enum(LABEL_WAITS).nullable(),
  /** The facts behind it: the size without body measures, the languages it lacks, the printer whose labels are too small and the label's own size. */
  labelWhy: labelWhyOut.nullable(),
})

export const passAndReleaseAnswer = output({
  bundleId: id(),
  code: z.string(),
  garments: z.number().int(),
  released: z.boolean(),
  /** The check was signed before: this press released only. */
  resumed: z.boolean(),
  inspection: output({ id: id(), number: z.string().nullable() }),
  release: output({ id: id(), number: z.string().nullable(), releasedAt: instant() }).nullable(),
  waits: z.array(waitOut),
  /** The garment labels this press printed; `problem`: made, but not on the printer (reprint them). */
  labels: output({ printed: z.number().int(), problem: z.string().nullable(), /** The prints to fetch as one PDF; none: a printer has them. */ pdf: z.array(id()) }),
  replayed: z.boolean(),
})
export type PassAndReleaseAnswer = z.infer<typeof passAndReleaseAnswer>

export const passAndReleaseContract = defineContract({
  params: input({ bundleId: id() }),
  body: passAndReleaseBody,
  response: { 201: passAndReleaseAnswer, 200: passAndReleaseAnswer },
})

/** The most baskets one press of the office takes. */
export const MAX_BASKETS = 50
export const passManyContract = defineContract({
  body: input({ baskets: z.array(input({ bundleId: id(), ...passFields })).min(1).max(MAX_BASKETS) }),
  response: {
    200: output({
      results: z.array(
        output({
          bundleId: id(),
          answer: passAndReleaseAnswer.nullable(),
          /** Why this basket was not passed, in words; the others were not held up by it. */
          problem: output({ code: z.string(), message: z.string(), messageIt: z.string().optional(), fix: z.string().nullable(), fixIt: z.string().optional() }).nullable(),
        }),
      ),
    }),
  },
})
export type PassManyBody = z.infer<typeof passManyContract.body>

export const undoReleaseBody = input({ clientEventId, releaseId: id() })
export type UndoReleaseBody = z.infer<typeof undoReleaseBody>
const undoReleaseAnswer = output({ bundleId: id(), code: z.string(), releaseId: id(), reversalId: id(), replayed: z.boolean() })
export type UndoReleaseAnswer = z.infer<typeof undoReleaseAnswer>
export const undoReleaseContract = defineContract({
  params: input({ bundleId: id() }),
  body: undoReleaseBody,
  response: { 201: undoReleaseAnswer, 200: undoReleaseAnswer },
})
