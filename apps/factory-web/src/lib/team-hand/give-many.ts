import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { shareStopsOf, type ShareStop } from '@nexus/factory-domain/production/dispatch/share-out'
import { isApiError, issuePath } from '../api/errors'
import type { OverrideWarning } from '../window-shell/override'
import type { HandRequest } from './requests'

/**
 * Work shared out in ONE press, for the office's pages and the team leader's phone: baskets to one person or several, all or nothing, with ONE
 * Undo (undoGiveOrderRequest of the answer's group). The server's rule is factory-domain production/dispatch/share-out.
 */

export interface ShareGiveBody {
  readonly workerId: string
  readonly bundleIds: readonly string[]
}

const givenSchema = z.object({ groupId: z.string(), gives: z.array(z.object({ workerId: z.string(), bundleIds: z.array(z.string()) })), already: z.array(z.string()) })
export type SharedOut = z.infer<typeof givenSchema>

/** A basket the screen showed with somebody: with whom. */
export interface SeenWith {
  readonly bundleId: string
  readonly workerId: string
}

/**
 * `passOn`: the baskets the screen showed with somebody (those go on to the new person; any other one that somebody has stops the press). Said
 * with whom it showed them, a basket that somebody else has by now stops the press too.
 */
export const shareOutRequest = (gives: readonly ShareGiveBody[], more: { readonly passOn?: readonly (string | SeenWith)[]; readonly note?: string } = {}, override: OverrideInput | null = null): HandRequest<SharedOut> => ({
  method: 'POST',
  path: '/production/dispatch/give',
  body: { gives, ...(more.passOn && more.passOn.length > 0 ? { passOn: more.passOn } : {}), ...(more.note ? { note: more.note } : {}), ...(override ? { override } : {}) },
  schema: givenSchema,
})

export interface StoppedBasket {
  readonly bundleId: string
  readonly name: string
  readonly stop: ShareStop
  readonly words: { readonly en: string; readonly it: string }
}

/** The baskets that stopped a press, each with why (nothing was given): the page marks their rows. null: another answer. */
export const stoppedBasketsOf = (error: unknown): StoppedBasket[] | null =>
  isApiError(error) && error.status === 409 ? shareStopsOf(error.issues.map((issue) => ({ path: issuePath(issue), message: issue.message ?? '', ...(issue.label ? { label: issue.label } : {}), ...(issue.words ? { words: issue.words } : {}) }))) : null

/** The warnings of a press for several people, each with the person it is about in front ("Stan Stitcher: …"), where the server names them. */
export const namedWarnings = (error: unknown, warnings: readonly OverrideWarning[]): OverrideWarning[] =>
  warnings.map((warning, index) => {
    const who = isApiError(error) ? error.issues[index]?.label : undefined
    return who ? { code: warning.code, words: `${who}: ${warning.words}`, ...(warning.said ? { said: { en: `${who}: ${warning.said.en}`, it: `${who}: ${warning.said.it}` } } : {}) } : warning
  })
