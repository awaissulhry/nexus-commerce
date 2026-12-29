import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../i18n/messages'
import { approverName, roleName, roleNames, saysApprover, saysRole } from './role-name'

const keysOf = (locale: 'it' | 'en') => Object.keys(CATALOGUE[locale]!.admin!).flatMap((id) => /^roles\.system\.([^.]+)\.name$/.exec(id)?.[1] ?? [])

describe("a role's name", () => {
  it('is the one of the page of the roles, in both languages, for every role of the app', () => {
    expect(keysOf('en').length).toBeGreaterThan(20)
    for (const locale of ['it', 'en'] as const) for (const key of keysOf(locale)) expect(roleName({ key, name: '?' }, locale), key).toBe(CATALOGUE[locale]!.admin![`roles.system.${key}.name`])
  })
  it('is found by its kept English name where the answer has no key', () => {
    expect([roleName({ name: 'Quality inspector' }, 'it'), roleName({ name: 'production manager' }, 'it'), roleName({ name: 'Quality inspector' }, 'en')]).toEqual(['Ispettore qualità', 'Responsabile di produzione', 'Quality inspector'])
    expect(roleNames('Administrator, Sales', 'it')).toBe('Amministratore, Commerciale')
    expect(roleNames('Sales · Seed night shift', 'it')).toBe('Commerciale · Seed night shift')
  })
  it('that somebody made stays as they wrote it, also when it is called like one of ours', () => {
    expect([roleName({ key: 'custom.42', name: 'Sales' }, 'it'), roleName({ name: 'Seed night shift' }, 'it')]).toEqual(['Sales', 'Seed night shift'])
  })
  it('stands in a sentence of the server too', () => {
    const role = { key: 'quality_inspector', name: 'Quality inspector' }
    expect(saysRole('avvisa chi ha il ruolo Quality inspector subito', role, 'it')).toBe('avvisa chi ha il ruolo Ispettore qualità subito')
    expect(saysRole('avvisa il responsabile', null, 'it')).toBe('avvisa il responsabile')
  })

  it('who decides: a role in the reader’s language, at the end of the sentence; a person has their name', () => {
    const role = { kind: 'ROLE', name: 'Finance' } as const
    expect(saysApprover('Finance invoice over 500 € → Finance', role, 'it')).toBe('Finance invoice over 500 € → Amministrazione contabile')
    expect(saysApprover('Fattura oltre 500 € → Finance', role, 'en')).toBe('Fattura oltre 500 € → Finance')
    expect(approverName(role, 'it')).toBe('Amministrazione contabile')
    // A person can be called like a role.
    expect(approverName({ kind: 'PERSON', name: 'Sales' }, 'it')).toBe('Sales')
    expect(saysApprover('Offerta oltre il 15 % → Sales', { kind: 'PERSON', name: 'Sales' }, 'it')).toBe('Offerta oltre il 15 % → Sales')
    expect(saysRole('nothing of it here', { name: 'Sales' }, 'it')).toBe('nothing of it here')
  })
})
