import { z } from 'zod'
import { id, instant, output } from '@nexus/factory-domain/core/contracts'
import { PAGE_WHYS } from '@nexus/factory-domain/quality/release/basket'
import { clearerOut, waitOut } from './check-once-contract'

/** The final check of a basket as a screen shows it (./check-state.ts). */

export const checkRights = output({
  /** This reader may pass and release a basket here (the rights to record a check and to release garments). */
  mayPass: z.boolean(),
  /** They may also pass it over a point that is not quite good, with words: a second person then releases it. */
  mayOverFault: z.boolean(),
  /** The site's records cannot tell who made the garments: whoever signs says "I did not make these garments". */
  statementNeeded: z.boolean(),
  /** The garments have no label now, and signing them here prints none: the points of the label are asked when it is there. */
  labelToCome: z.boolean(),
  /** The rule of the company or of this customer asks a second person for every release: a check passed here is released by another. */
  secondName: z.boolean(),
  /** The garments a press here signs: fewer than the basket's when some were found bad after the check, or left the house already. */
  garments: z.number().int(),
  /** What the release would wait for if the check were signed now (none: this press releases too): said before anybody signs. */
  waits: z.array(waitOut),
})
export type CheckRights = z.infer<typeof checkRights>

export const checkStanding = output({
  inspectionId: id(),
  passedAt: instant(),
  mine: z.boolean(),
  /** The garments it judged, all of them released together. */
  garments: z.number().int(),
  /** What it was passed over, in the inspector's words. */
  faults: z.string().nullable(),
  release: output({ id: id() }).nullable(),
  /** What the release waits for now, for this reader (none: it can be released). */
  waits: z.array(waitOut),
  /** A second person must release it: who can, and when they were told. */
  secondPerson: output({ people: z.array(clearerOut), toldAt: instant().nullable() }).nullable(),
  /** This reader may release it now (a wait with `pass` among them: with the reason for it). */
  mayRelease: z.boolean(),
})
export type CheckStanding = z.infer<typeof checkStanding>

/** How a basket at the quality step is checked: on its own page with the points (TILES), or on the check's page (`why`). */
export const checkWay = output({ way: z.enum(['TILES', 'PAGE']), why: z.enum(PAGE_WHYS).nullable(), inspectionId: id().nullable() })
