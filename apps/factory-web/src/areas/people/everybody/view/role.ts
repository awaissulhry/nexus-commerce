import { useLocale, useT } from '../../../../lib/i18n/provider'
import { roleName } from '../../../../lib/role-name/role-name'
import type { Person } from '../api'
import { NS } from '../model'

/** The person's place in one word: the floor role, the office role, or what the record says. */
export function useRoleOf() {
  const t = useT(NS)
  const locale = useLocale()
  return (person: Person): string => {
    const floor = person.floor?.roles[0]
    if (person.isLead) return t('role.lead')
    if (floor) {
      const word = t(`floorRole.${floor.key}`)
      return word.startsWith('floorRole.') ? floor.name : word
    }
    const office = person.office?.roles[0]
    return office ? roleName({ name: office }, locale) : t(person.office ? 'role.office' : 'role.none')
  }
}
