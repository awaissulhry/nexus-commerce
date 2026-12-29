import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { railPerson } from './railPerson'

describe('the person in the rail\'s bottom row', () => {
  it('is the signed-in person: name, e-mail, first letter', () => {
    expect(railPerson({ displayName: ' Sam Test ', email: 'sam@example.com' })).toEqual({ name: 'Sam Test', detail: 'sam@example.com', letter: 'S' })
    expect(railPerson({ displayName: 'élodie', email: '' })).toEqual({ name: 'élodie', detail: 'Your account', letter: 'É' })
  })
  it('with no name, the e-mail; with nobody signed in, no row', () => {
    expect(railPerson({ displayName: '', email: 'sam@example.com' })).toEqual({ name: 'sam@example.com', detail: 'Your account', letter: 'S' })
    expect(railPerson(null)).toBeNull()
    expect(railPerson({ displayName: ' ', email: null })).toBeNull()
  })
  it('🔴 the rail holds no fixed name, no fixed business box, and the row is a link to the person\'s own page', () => {
    const rail = readFileSync(join(__dirname, 'AppNavRail.tsx'), 'utf8')
    expect(rail).not.toMatch(/className="h10-ws"/)
    expect(rail).not.toMatch(/<span className="(nm|sub)">\s*[A-Za-z]/)
    expect(rail).toMatch(/<Link href="\/settings\/profile" className="h10-user"/)
  })
})
