import { describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { messagesFor } from '../../../lib/i18n/messages'

/** Whoever gives a person access reads one line for each role: what it says of money is what the role sees. */
describe('the line of a ready-made role says the truth about money', () => {
  const words = messagesFor('en', ['admin']).admin!
  const said = ROLE_TEMPLATES.map((role) => ({ key: role.key, sees: (grain: string) => (role.grains as readonly string[]).includes(grain), none: role.grains.length === 0, line: words[`roles.system.${role.key}.description`] ?? '' }))

  it('"sees prices" only of a role that sees them, and of every one that does', () => {
    expect(said.filter((role) => /sees (selling )?prices|every money figure/.test(role.line) !== role.sees('price')).map((role) => role.key)).toEqual([])
  })

  it('a role that sees no money says so, and none of them speaks in the words of the program', () => {
    expect(said.filter((role) => role.none && !/sees no (money|prices)/.test(role.line)).map((role) => role.key)).toEqual([])
    expect(said.filter((role) => /grain/.test(role.line)).map((role) => role.key)).toEqual([])
  })
})
