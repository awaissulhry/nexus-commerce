import { z } from 'zod'
import { defineContract, id, instant, output } from '@nexus/factory-domain/core/contracts'

/**
 * The facts of the page Settings that no other read gives in few words: what is set, what is missing, how many. A part is null when it
 * is not the reader's to know; `may` says whether they may change it. Never a value of its own: no bank account, no e-mail address, no
 * name of a person.
 */

export const MAIL_STATES = ['WORKS', 'TEST', 'PAUSED', 'STOPPED', 'NONE'] as const

const count = () => z.number().int().min(0)
const company = { companyId: id(), name: z.string() }

export const settingsFacts = output({
  /** The active companies, and whether each has a bank account for its customers to pay to. */
  bank: z.array(output({ ...company, set: z.boolean(), may: z.boolean() })).nullable(),
  /**
   * What happens to a mail of each active company: WORKS · TEST (its service is in test mode: nothing reaches anybody) · PAUSED ·
   * STOPPED (the factory's own mailbox no longer lets us in, or does not answer) · NONE (no sending address that is ready).
   */
  mail: z.array(output({ ...company, state: z.enum(MAIL_STATES) })).nullable(),
  /** The office's own people: who may sign in, how many did in the last seven days, how many never used their invitation. */
  office: output({ people: count(), thisWeek: count(), waiting: count() }).nullable(),
  /** The roles of the office and the floor in use, and how many of them the factory made itself. */
  roles: output({ all: count(), own: count() }).nullable(),
  /** The active companies, and what stands on their papers: a logo, a look of its own. */
  papers: z.array(output({ ...company, logo: z.boolean(), look: z.boolean(), may: z.boolean() })).nullable(),
  /** The languages the workers can choose, over the active sites. */
  floorLanguages: z.array(z.string()).nullable(),
  /** The last print that came out, and how many of the last seven days did not. */
  prints: output({ lastAt: instant().nullable(), failed: count() }).nullable(),
  /**
   * "Customers and suppliers may send files": the Owner's yes and since when, whether the virus scanner works now, is silent, or has an old list of viruses
   * (only while it works these doors are open, whatever the Owner said), `room`: the disk is not nearly full (the same), `may`: this person is the Owner. `record`: the settings whose history it stands in. Null also where no door is guarded (a practice machine).
   */
  outsideFiles: output({ allowed: z.boolean(), since: instant().nullable(), scanner: z.enum(['WORKS', 'SILENT', 'OLD']), room: z.boolean(), may: z.boolean(), record: id() }).nullable(),
})
export type SettingsFacts = z.infer<typeof settingsFacts>

export const settingsFactsContract = defineContract({ response: { 200: settingsFacts } })

export const outsideFilesContract = defineContract({
  body: z.strictObject({ allowed: z.boolean() }),
  response: { 200: output({ outsideFiles: settingsFacts.shape.outsideFiles }) },
})
