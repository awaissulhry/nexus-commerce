import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { navPages, officeNavFor } from '../../../shell/nav/office-nav'
import { settingsFor } from '../../../shell/palette/find-list'
import { SETTINGS_OPENED_BY } from '../nav'
import { CARD_RIGHTS, cardsFor } from './cards'

/** Who has the row Settings in the menu: whoever may change something there, and nobody else but the readers of the companies. */

const roles = ROLE_TEMPLATES.filter((role) => role.audience === 'office')
const canOf = (role: (typeof roles)[number]) => (right: string) => (role.permissions as readonly string[]).includes(right)
const pages = (role: (typeof roles)[number]) => new Set(navPages(officeNavFor(canOf(role))).map((page) => page.href))

describe('the row Settings', () => {
  it('names only rights that exist, and every right of a card except the customers’ logins', () => {
    for (const right of SETTINGS_OPENED_BY) expect(FACTORY_PERMISSIONS.isDeclared(right), right).toBe(true)
    const cards = Object.entries(CARD_RIGHTS).filter(([card]) => card !== 'logins').flatMap(([, rights]) => rights)
    expect(cards.filter((right) => right !== 'companies.manage' && !(SETTINGS_OPENED_BY as readonly string[]).includes(right))).toEqual([])
  })

  it('whoever finds it finds something in it; nobody with a card is without it, but Sales whose logins stand on Customers', () => {
    for (const role of roles) {
      const can = canOf(role)
      const open = pages(role).has('/admin')
      if (open) expect(cardsFor(can).length + settingsFor(can, null).length, role.key).toBeGreaterThan(0)
      else expect(cardsFor(can).filter((card) => card !== 'logins'), role.key).toEqual([])
    }
    expect(roles.filter((role) => pages(role).has('/admin')).map((role) => role.key).sort()).toEqual(['admin', 'buyer', 'finance', 'floor_supervisor', 'maintenance', 'owner', 'planner', 'production_manager', 'quality_inspector', 'read_only', 'warehouse'])
  })
})
