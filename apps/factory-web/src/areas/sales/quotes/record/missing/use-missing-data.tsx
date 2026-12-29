'use client'

import { useCallback, useState, type ReactNode } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { addAddress, addContact, getParty, updateContact, type Party } from '../../../../parties/_shared/api'
import { addressBody, blankAddress, contactBody, contactDraftOf, problemKey, refusedFields, type AddressDraft, type ContactDraft } from '../../../../parties/_shared/model'
import { AddressModal, ContactModal } from '../../../../parties/_shared/view/dialogs'
import { PartiesMessages } from '../../../../parties/_shared/view/parts'
import type { QuoteDetail } from '../../api'
import { addedIn, kindsFor, placedOnQuote, withoutEmail, type MissingAt } from './model'

type TermsPlaced = ReturnType<typeof placedOnQuote>

/**
 * What the quote waits for is added where it is missed: the customer record's own windows for an address and for a person, over the quote.
 * One save writes it on the customer and puts it on the quote; then `onPlaced` reads again what waited for it.
 */
export function useMissingData({ api, quote, onPlace, onPlaced, onCustomer, onProblem }: {
  readonly api: ApiClient
  readonly quote: QuoteDetail | null
  /** Puts it on the quote (its own save, with its own notice); nothing to put: the customer alone changed. */
  readonly onPlace: (patch: TermsPlaced) => Promise<boolean>
  readonly onPlaced: () => void
  /** The customer's record changed: read it again, also when the quote then said no (what was added stands in the lists, and is never added twice). */
  readonly onCustomer: () => void
  /** The customer could not be read: said on the page, no window opens. */
  readonly onProblem: (key: string) => void
}): { readonly open: (at: MissingAt) => void; readonly window: ReactNode } {
  const [at, setAt] = useState<MissingAt | null>(null)
  const [party, setParty] = useState<Party | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [refused, setRefused] = useState<readonly string[]>([])
  const partyId = quote?.partyId ?? null

  const open = useCallback(
    (next: MissingAt) => {
      if (!partyId) return
      setProblem(null)
      setRefused([])
      getParty(api, partyId)
        .then((answer) => {
          setParty(answer)
          setAt(next)
        })
        .catch((error: unknown) => onProblem(problemKey(error)))
    },
    [api, partyId, onProblem],
  )
  const close = () => setAt(null)

  const write = async (work: (held: Party) => Promise<{ readonly answer: Party; readonly id: string | null; readonly kinds?: readonly string[] }>) => {
    if (!party || !quote || !at || busy) return
    setBusy(true)
    setProblem(null)
    setRefused([])
    try {
      const { answer, id, kinds } = await work(party)
      setParty(answer)
      setAt(null)
      onCustomer()
      const patch = id ? placedOnQuote(at, id, quote, kinds) : {}
      if (Object.keys(patch).length === 0 || (await onPlace(patch))) onPlaced()
    } catch (error) {
      setProblem(problemKey(error))
      setRefused(refusedFields(error))
    } finally {
      setBusy(false)
    }
  }

  const first = party !== null && !party.addresses.some((address) => address.status === 'ACTIVE')
  const person = party ? withoutEmail(party.contacts, quote?.contactId ?? null) : null
  const saveAddress = (draft: AddressDraft) =>
    void write(async (held) => {
      const answer = await addAddress(api, held.id, { ...addressBody(draft), isDefaultBillTo: draft.isDefaultBillTo, isDefaultShipTo: draft.isDefaultShipTo })
      const added = addedIn(held.addresses, answer.addresses)
      return { answer, id: added?.id ?? null, kinds: added?.kinds ?? [] }
    })
  const saveContact = (draft: ContactDraft) =>
    void write(async (held) => {
      if (person) return { answer: await updateContact(api, held.id, person.id, { ...contactBody(draft), version: person.version }), id: person.id }
      const answer = await addContact(api, held.id, contactBody(draft))
      return { answer, id: addedIn(held.contacts, answer.contacts)?.id ?? null }
    })

  return {
    open,
    window:
      party && at ? (
        <PartiesMessages>
          {at === 'contact' ? (
            <ContactModal
              side="customers"
              open
              editing={person !== null}
              busy={busy}
              problem={problem}
              refused={refused}
              {...(person ? { initial: contactDraftOf(person) } : {})}
              others={party.contacts.filter((contact) => contact.id !== person?.id)}
              onSave={saveContact}
              onClose={close}
            />
          ) : (
            <AddressModal
              open
              editing={false}
              busy={busy}
              problem={problem}
              refused={refused}
              initial={{ ...blankAddress(party.country, first), kinds: kindsFor(at, first) }}
              partyCountry={party.country}
              first={first}
              onSave={saveAddress}
              onClose={close}
            />
          )}
        </PartiesMessages>
      ) : null,
  }
}
