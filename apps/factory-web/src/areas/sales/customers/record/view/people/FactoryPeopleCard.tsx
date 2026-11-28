'use client'

import Link from 'next/link'
import { Avatar } from '../../../../../../lib/record-thread/parts/Avatar' // owb-of-lm8: letters, never a photo (K)
import { Users } from 'lucide-react'
import { Quiet, Section } from '../../../../../../lib/record-sections/Kit'
import { useFlowWords } from '../../../../orders/record/flow-words'
import type { FactoryPeopleCard as Card } from '../../people/factory-people'

/**
 * owb-of7 step 3 — "Factory people" on the customer's People & addresses tab: who of the factory is given to this customer, by name
 * (owb-of-f1c: the one-customer read gives the names only); a door to People › People by customer for the owner and admin only (sales
 * sees the names, no door). Draws its model; fetches nothing.
 */
export function FactoryPeopleCard({ card, prefix }: { readonly card: Card; readonly prefix: string }) {
  const f = useFlowWords()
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
      {card.people.length === 0 ? (
        <Quiet>{f('factoryPeople.none')}</Quiet>
      ) : (
        // owb-of-lm8 (LOOK MATCH; prototype rec.js custBody people .ppl): the factory's people as face chips — letters only (K).
        <ul className="fw-ca-factory fw-flow-ppl">
          {card.people.map((person) => (
            <li key={person.userId} className="fw-flow-ppl-chip">
              <Avatar name={person.name} size="sm" /> <strong>{person.name}</strong>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
