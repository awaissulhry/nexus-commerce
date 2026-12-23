import { z } from 'zod'
import { id, input, instant, output } from '../../core/contracts'
import { paperDesign, READY_LOOKS } from './design'
import { PAPERS } from './papers'

/**
 * What the looks routes take and answer (apps/factory-api platform/documents/looks; the page How papers look and the designer in
 * apps/factory-web read with the same shapes). Codes, never words. A design is checked by its own schema on the way in and by
 * designProblems; on the way out it is what was stored.
 */
export const LOOK_SCOPES = ['EVERYBODY', 'CUSTOMER', 'PAPER'] as const
export type LookScope = (typeof LOOK_SCOPES)[number]

/** The record type of a look's own picture (StoredFile; its record id is the look it was put into): read and added only through the looks' routes. */
export const LOOK_PICTURE_RECORD = 'DocumentLook'

const person = output({ id: id(), name: z.string() })
const papers = z.array(z.enum(PAPERS))

/** One version, without its design. */
export const lookView = output({
  id: id(),
  companyId: id(),
  scope: z.enum(LOOK_SCOPES),
  /** The customer; null for everybody. */
  party: output({ id: id(), name: z.string() }).nullable(),
  revision: z.number().int(),
  /** The ready look it still is, letter for letter; null: a look of one's own. */
  ready: z.enum(READY_LOOKS).nullable(),
  /** The papers it was put into use on; empty: a draft. */
  papers,
  /** The papers it dresses now. */
  dresses: papers,
  usedAt: instant().nullable(),
  usedBy: person.nullable(),
  /** When it stopped dressing its last paper; null: in use, or a draft. */
  endedAt: instant().nullable(),
  /** The invoices made with it (issued ones). */
  invoices: z.number().int(),
  updatedAt: instant(),
  version: z.number().int(),
})
export type LookView = z.infer<typeof lookView>

export const lookWithDesign = lookView.extend({ design: paperDesign })
export type LookWithDesign = z.infer<typeof lookWithDesign>

/** What stands on every paper whatever its look: typed once, elsewhere (branding, the company, its bank account). */
export const paperBasics = output({
  companyId: id(),
  companyName: z.string(),
  /** The company's legal data as a paper prints it (documents/model.ts CompanyLegal), for the paper on the screen. */
  legal: z.record(z.string(), z.unknown()),
  /** What a paper cannot be printed without yet: the issues' paths (`company/address`); empty: complete. */
  missing: z.array(z.string()),
  inItaly: z.boolean(),
  /** The logo's stored files and the company's colour; null: none. */
  logoFileId: id().nullable(),
  logoDarkFileId: id().nullable(),
  colour: z.string().nullable(),
  footWords: z.string().nullable(),
  /** The company's own version (its foot words are written with it). */
  companyVersion: z.number().int(),
})
export type PaperBasics = z.infer<typeof paperBasics>

export const looksPage = output({
  basics: paperBasics,
  /** The looks in use (everybody's first, then each customer's), with their designs. */
  inUse: z.array(lookWithDesign),
  /** The versions begun and not in use. One that somebody only opened, and changed nothing on, is none. */
  drafts: z.array(lookView),
  /** The papers no look dresses for everybody: they print as before. */
  asBefore: papers,
  /** The three ready looks as one press would use them for everybody: with the words these papers say today. */
  ready: output({ CLEAR: paperDesign, BAND: paperDesign, LETTER: paperDesign }),
  /** The invoices issued so far: they stay as they are. */
  issuedInvoices: z.number().int(),
  may: output({ manage: z.boolean(), branding: z.boolean(), foot: z.boolean() }),
})
export type LooksPage = z.infer<typeof looksPage>

export const lookPage = output({ basics: paperBasics, look: lookWithDesign, /** The version that dresses its papers now, for "you can go back to". */ before: output({ id: id(), revision: z.number().int() }).nullable(), issuedInvoices: z.number().int(), may: output({ change: z.boolean(), manage: z.boolean() }) })
export type LookPage = z.infer<typeof lookPage>

const version = z.number().int().min(1)
export const lookParams = input({ lookId: id() })

/**
 * A draft: from a version, or a ready look; for a customer when one is named. Neither: the draft these people have begun, when there is
 * one. A look that was asked for is what opens: a draft that still is the same, else a new one beside the others. `fresh`: always new.
 */
export const createLookBody = input({ companyId: id(), partyId: id().optional(), from: id().optional(), ready: z.enum(READY_LOOKS).optional(), fresh: z.boolean().optional() })
export const saveLookBody = input({ version, design: paperDesign })
export const useLookBody = input({ version, /** The customer; absent: everybody. */ partyId: id().optional(), papers: papers.min(1).max(PAPERS.length) })
export const useReadyBody = input({ companyId: id(), ready: z.enum(READY_LOOKS) })
export const lookVersionBody = input({ version })
export const stopLooksBody = input({ companyId: id(), /** The customer whose own looks stop; absent: everybody's (the paper as before). */ partyId: id().optional() })
export const resumeLooksBody = input({ companyId: id(), lookIds: z.array(id()).min(1).max(100) })

export const lookAnswer = output({ look: lookWithDesign })
export const usedAnswer = output({ look: lookView })
export const stoppedAnswer = output({ lookIds: z.array(id()) })
