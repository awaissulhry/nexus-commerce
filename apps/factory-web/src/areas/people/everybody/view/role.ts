import { useT } from '../../../../lib/i18n/provider'
import type { Person } from '../api'
import { NS } from '../model'

/** The person's place in one word: the floor role, the office role, or what the record says. */
export function useRoleOf() {
  const t = useT(NS)
  return (person: Person): string => {
    const floor = person.floor?.roles[0]
    if (person.isLead) return t('role.lead')
    if (floor) {
      const word = t(`floorRole.${floor.key}`)
      return word.startsWith('floorRole.') ? floor.name : word
    }
    return person.office?.roles[0] ?? t(person.office ? 'role.office' : 'role.none')
  }
}
