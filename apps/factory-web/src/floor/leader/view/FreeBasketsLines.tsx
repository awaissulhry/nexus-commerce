import { PackageOpen } from 'lucide-react'
import { departmentToneClass } from '../../../lib/department/model'
import { useT } from '../../../lib/i18n/provider'
import { BASKET_NS } from '../../basket/parts'
import type { FreeBaskets } from '../free-baskets'

/** One line for each person who left with baskets on their name; nothing to press: the baskets stand in the list below. */
export function FreeBasketsLines({ people }: { readonly people: readonly FreeBaskets[] }) {
  const tb = useT(BASKET_NS)
  if (people.length === 0) return null
  return (
    <ul className="fw-fy-list" aria-label={tb('leader.freeTitle')}>
      {people.map((person) => (
        <li key={person.workerId}>
          <div className={`fw-fy ${departmentToneClass('yellow')}`}>
            <span className="fw-fy-icon" aria-hidden="true">
              <PackageOpen size={24} />
            </span>
            <span className="fw-fy-text">
              <span className="fw-fy-title" dir="auto">
                {tb('leader.free', { count: person.baskets, name: person.name })}
              </span>
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}
