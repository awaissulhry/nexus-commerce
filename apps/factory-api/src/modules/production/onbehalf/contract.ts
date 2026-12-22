import { z } from 'zod'
import { defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { OVERRIDE_REASON_CODES } from '@nexus/factory-domain/production/guards/rules'
import { ON_BEHALF_REASON_CODES, SEVERAL_LIMITS } from '@nexus/factory-domain/production/onbehalf/rules'
import { SCAN_SUBJECTS } from '@nexus/factory-domain/production/settings/monitoring'
import { TIMING_CLIENT_ID } from '@nexus/factory-domain/production/terminal/rules'
import { reportContract } from '../scans/contract'
import { startBody, startContract } from '../terminal/contract'

/**
 * Scan on behalf and several bundles at once (B-W2b-47; MES-099, MES-100). A report entered on behalf is the scans' report
 * with the station picked, the person (where the site names workers), a reason tile and its note; a refusal is the scans'
 * 409 (`refusal/<CODE>`, with BEHALF_… codes of its own). No field carries money. People are named only for the team leader
 * who holds production.scan.behalf, in its own picker.
 */

const scanAnswer = reportContract.response[201]

/** What an entry for a person says beside the report or the start itself (S5 N25: the same fields for both). */
const forPerson = {
  /** Where the work was done. S5 N25: left out, the device's own station (a phone's has none; the office names one only where it matters). */
  stationId: id().optional(),
  /** The person who did it: required where the site names workers, absent where it records the station. */
  workerId: id().optional(),
  reasonCode: z.enum(ON_BEHALF_REASON_CODES),
  /** A few words; required with OTHER. */
  note: z.string().trim().min(3).max(200).optional(),
}

/** S5 N25 (G8): `override` — another team's basket or person (BASKET_OTHER_TEAM, PERSON_OTHER_TEAM), passed with a reason. */
export const onBehalfBody = reportContract.body.extend({ ...forPerson, override: overrideField().optional() })

/** S5 N25: a START for a person (./start.ts). `override`: the own-team warnings, and the START's own (OTHER_RUNNING: their other work is paused first). */
export const startForBody = startBody.omit({ memberIds: true }).extend(forPerson)

export const startForContract = defineContract({ body: startForBody, response: startContract.response })

/** S5 N25: the one Undo of a Start for (./undo-start.ts): the START's id; `undone`: the row that closed it. */
export const undoStartForContract = defineContract({
  params: input({ scanId: id() }),
  body: input({ clientScanId: z.string().regex(TIMING_CLIENT_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.'), occurredAt: instant().optional() }),
  response: { 200: output({ undone: id(), bundleId: id(), replayed: z.boolean() }) },
})

/** S5 N25: the office's one Undo of a Done for (./undo-report.ts): what the Done for answered, its `scan.id` or its `movedGroupId`. */
export const undoDoneForContract = defineContract({ params: input({ doneId: id() }), body: undoStartForContract.body, response: undoStartForContract.response })

export const optionsContract = defineContract({
  /** The office names the site; a floor device reads its own. */
  querystring: input({ siteId: id().optional() }),
  response: {
    200: output({
      subject: z.enum(SCAN_SUBJECTS),
      stations: z.array(output({ id: id(), code: z.string(), name: z.string(), lineId: id().nullable() })),
      /** The people who may be named (their notice in force acknowledged), the team leader left out; empty where the site records stations. */
      people: z.array(output({ id: id(), name: z.string() })),
      reasons: z.array(output({ code: z.enum(ON_BEHALF_REASON_CODES), label: output({ it: z.string(), en: z.string() }), needsNote: z.boolean() })),
    }),
  },
})

export const onBehalfContract = defineContract({ body: onBehalfBody, response: { 200: scanAnswer, 201: scanAnswer } })

export const onBehalfOverrideContract = defineContract({
  body: input({
    /** The held entry, as the tablet sent it (the same clientScanId). */
    report: onBehalfBody,
    /** ANOTHER team leader (four eyes): their badge, scanned, or their worker id, picked by name; and their 6-digit PIN (never stored, never logged). */
    lead: input({ badgeCode: z.string().trim().min(1).max(64).optional(), workerId: id().optional(), pin: z.string().regex(/^\d{6}$/, 'Expected 6 digits.') }),
    overrideReasonCode: z.enum(OVERRIDE_REASON_CODES),
    /** A few words; required with OTHER. */
    overrideNote: z.string().trim().min(3).max(200).optional(),
  }),
  response: { 200: scanAnswer, 201: scanAnswer },
})

const stackItem = reportContract.body.omit({ occurredAt: true })

export const severalBody = input({
  /** The stack in the order scanned: each bundle is its own report, under its own clientScanId. */
  items: z.array(stackItem).min(1).max(SEVERAL_LIMITS.maxBundles),
  /** When Finish was tapped, by the tablet's clock. */
  occurredAt: instant().optional(),
})

export const severalContract = defineContract({
  body: severalBody,
  response: {
    200: output({
      items: z.array(
        output({
          clientScanId: z.string(),
          status: z.enum(['accepted', 'duplicate', 'refused']),
          scan: scanAnswer.shape.scan.nullable(),
          /** A refused bundle stays on the stack: its code, words and one fix. */
          refusal: output({ code: z.string(), message: z.string(), fix: z.string(), final: z.boolean() }).nullable(),
        }),
      ),
      finished: z.number().int(),
      refused: z.number().int(),
      good: z.number().int(),
      scrap: z.number().int(),
      rework: z.number().int(),
      /** The receipt in words: "3 bundles finished · 60 good". */
      words: z.string(),
    }),
  },
})
