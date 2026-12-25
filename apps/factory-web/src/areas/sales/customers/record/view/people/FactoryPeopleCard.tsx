'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Avatar } from '../../../../../../lib/record-thread/parts/Avatar' // owb-of-lm8: letters, never a photo (K)
import { Users } from 'lucide-react'
import { Quiet, Section } from '../../../../../../lib/record-sections/Kit'
import { useFlowWords } from '../../../../orders/record/flow-words'
import type { FactoryPeopleCard as Card } from '../../people/factory-people'
import '../../../../../../lib/designer-contact/designer-contact.css'
import '../../../../orders/record/view/overview/flow-parts.css'

/**
 * owb-of7 step 3 — "Factory people" on the customer's People & addresses tab: who of the factory is given to this customer, by name
 * (owb-of-f1c: the one-customer read gives the names only); a door to People › People by customer for the owner and admin only (sales
 * sees the names, no door). Draws its model; fetches nothing.
 */
export interface DesignersHere {
  /** The factory's designers for this customer (given to it, or with a contact), each with the menu of their contact. */
  readonly people: readonly { readonly id: string; readonly name: string; readonly until: string | null; readonly menu: ReactNode }[]
  /** "Seed Racing sees a designer's name only when you allow the contact." */
  readonly says: string
}

export function FactoryPeopleCard({ card, prefix, designers = null }: { readonly card: Card; readonly prefix: string; readonly designers?: DesignersHere | null }) {
  const f = useFlowWords()
  // The designer's wall: a designer stands in the list with their contact, not a second time as a face.
  const listed = new Set((designers?.people ?? []).map((person) => person.id))
  const faces = card.people.filter((person) => !listed.has(person.userId))
  const none = faces.length === 0 && listed.size === 0
  return (
    <Section
      id="factory-people"
      icon={<Users aria-hidden />}
      tone="violet"
      count={card.people.length}
      title={f('factoryPeople.title')}
      answer={card.people.length > 0 ? f('factoryPeople.count', { count: card.people.length }) : null}
      more={
        card.door ? (
          <Link className="fw-pt-link" href={`${prefix}/people/by-customer`}>
            {f('factoryPeople.door')}
          </Link>
        ) : undefined
      }
      info={<p>{f('factoryPeople.info')}</p>}
    >
      {none ? <Quiet>{f('factoryPeople.none')}</Quiet> : null}
      {faces.length > 0 ? (
        // owb-of-lm8 (LOOK MATCH; prototype rec.js custBody people .ppl): the factory's people as face chips — letters only (K).
        <ul className="fw-ca-factory fw-flow-ppl">
          {faces.map((person) => (
            <li key={person.userId} className="fw-flow-ppl-chip">
              <Avatar name={person.name} size="sm" /> <strong>{person.name}</strong>
            </li>
          ))}
        </ul>
      ) : null}
      {designers && designers.people.length > 0 ? (
        <>
          <p className="fw-dc-note">{designers.says}</p>
          <ul className="fw-dc-people">
            {designers.people.map((person) => (
              <li key={person.id} className="fw-dc-person">
                <Avatar name={person.name} size="sm" />
                <span className="fw-dc-who">
                  <strong>{person.name}</strong>
                  {person.until ? <small>{person.until}</small> : null}
                </span>
                {person.menu}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Section>
  )
}
