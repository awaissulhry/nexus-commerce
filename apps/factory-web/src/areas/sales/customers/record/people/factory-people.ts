'use client'

import { useEffect, useState } from 'react'
import { z } from 'zod'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { PEOPLE_BY_CUSTOMER_RIGHT } from '@nexus/factory-domain/people/by-customer/rules'
import type { ApiClient } from '../../../../../lib/api/client'

/**
 * owb-of7 step 3 (design plan § 5f "People by customer", § 5i customer page) — the customer page's card "Factory people": the office
 * people given to THIS customer. owb-of-f1c: read from the server's ONE-customer read `GET /people/by-customer/:partyId` (owb-of-f1a:
 * `{ people: { userId, name }[] }`, for anybody who sees the customer — sales too), so the browser never keeps rows of a company-wide
 * list by a customer's id (the brand wall). The door to People › People by customer only for who keeps that page (the Owner and the
 * Administrator: `roles.assign`). A reader the read refuses (403 / 404) sees no card.
 */

const factoryPeopleSchema = z.object({
  people: z.array(z.object({ userId: z.string(), name: z.string() })),
})
export type FactoryPeopleRead = z.infer<typeof factoryPeopleSchema>

/** The people given to ONE customer (the server keeps the rows of that customer only). */
export const readFactoryPeople = (api: ApiClient, partyId: string, signal?: AbortSignal): Promise<FactoryPeopleRead> =>
  api.get(`/people/by-customer/${encodeURIComponent(partyId)}`, { schema: factoryPeopleSchema, signal })

export interface FactoryPeopleCard {
  /** The people given to this customer, by name. */
  readonly people: readonly { readonly userId: string; readonly name: string }[]
  /** The door to People › People by customer (owner / admin only). */
  readonly door: boolean
}

/**
 * gh-c (glitch hunt C17, BASE's page sweep): whether the reader may make the card's read at all — its own right, `parties.view`
 * (people/by-customer manifest). A person without it (a planner who opens a customer) sends no read: before, a 403 on every open.
 */
export const mayReadFactoryPeople = (permissions: readonly string[]): boolean => permissions.includes(PARTIES_VIEW)

/** Whether the reader keeps People by customer (the page's own right): the door is drawn for them only. */
export const mayKeepPeopleByCustomer = (permissions: readonly string[]): boolean => permissions.includes(PEOPLE_BY_CUSTOMER_RIGHT)

/** The card: each person once, by name; the door by the reader's right. */
export function factoryPeopleOf(read: FactoryPeopleRead, door: boolean): FactoryPeopleCard {
  const once = new Map(read.people.map((person) => [person.userId, { userId: person.userId, name: person.name }]))
  return { people: [...once.values()].sort((a, b) => a.name.localeCompare(b.name)), door }
}

/** The card's read; null: not for this reader, refused, or failed (no card); undefined: still read for the first time, so its place is kept (lib/stand-still). */
export function useFactoryPeople(api: ApiClient, partyId: string, enabled: boolean, door: boolean): FactoryPeopleCard | null | undefined {
  const [card, setCard] = useState<FactoryPeopleCard | null | undefined>(enabled ? undefined : null)
  useEffect(() => {
    if (!enabled) return setCard(null)
    const abort = new AbortController()
    readFactoryPeople(api, partyId, abort.signal)
      .then((read) => setCard(factoryPeopleOf(read, door)))
      .catch(() => {
        if (!abort.signal.aborted) setCard(null)
      })
    return () => abort.abort()
  }, [api, partyId, enabled, door])
  return card
}
