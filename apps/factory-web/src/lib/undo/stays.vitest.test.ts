import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { staysOpen } from './stays'

const SRC = join(__dirname, '..', '..')

/** Every key of every English catalogue, a counted one by its bare name. */
function wordKeys(): Set<string> {
  const keys = new Set<string>()
  const walk = (at: Record<string, unknown>, path: string) => {
    for (const [name, value] of Object.entries(at)) {
      const key = path === '' ? name : `${path}.${name}`
      if (typeof value === 'object' && value !== null) walk(value as Record<string, unknown>, key)
      else keys.add(key.replace(/_(one|other|zero|many)$/, ''))
    }
  }
  const folder = join(SRC, '..', 'messages', 'en')
  for (const file of readdirSync(folder)) if (file.endsWith('.json')) walk(JSON.parse(readFileSync(join(folder, file), 'utf8')) as Record<string, unknown>, '')
  return keys
}

/** The lists of the pages: `const STAYS = [...]` in every file that uses this rule. */
const lists = (readdirSync(join(SRC, 'areas'), { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
  .flatMap((file) => {
    const list = /const STAYS = \[([^\]]*)\]/.exec(readFileSync(join(SRC, 'areas', file), 'utf8'))
    return list ? [{ file, keys: [...list[1]!.matchAll(/'([^']+)'/g)].map((key) => key[1]!) }] : []
  })

describe('the pages’ lists of what stays', () => {
  it('name only words that exist: a renamed one never falls out of its list without a sound', () => {
    const known = wordKeys()
    expect(lists.length).toBeGreaterThan(15)
    const lost = lists.flatMap(({ file, keys }) => keys.filter((key) => (key.endsWith('.') ? ![...known].some((word) => word.startsWith(key)) : !known.has(key))).map((key) => `${file}: ${key}`))
    expect(lost).toEqual([])
  })
})

describe('a done-word that stays until it is closed', () => {
  const keys = ['notice.linkHanded', 'notice.chased']
  it('is one of the page’s own words that ask something, or tell of what cannot be taken back', () => {
    expect(staysOpen(keys, { key: 'notice.linkHanded' })).toBe(true)
    expect(staysOpen(keys, { key: 'notice.saved' })).toBe(false)
  })
  it('is known with the name of its catalogue, and among several words', () => {
    expect(staysOpen(keys, { key: 'purchasing-orders-depth:notice.chased' })).toBe(true)
    expect(staysOpen(keys, [{ key: 'notice.saved' }, { key: 'notice.chased' }])).toBe(true)
  })
  it('can be a whole family of words', () => {
    expect(staysOpen(['bank.'], { key: 'bank.done.proposed' })).toBe(true)
    expect(staysOpen(['bank.'], { key: 'banking' })).toBe(false)
  })
  it('is never one without a key', () => {
    expect(staysOpen(keys, null)).toBe(false)
    expect(staysOpen(keys, 'Saved.')).toBe(false)
  })
})
