import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { emptiedAs, unread } from './number-field'

const src = fileURLToPath(new URL('../..', import.meta.url))

describe('a number field shows the number that counts', () => {
  it('an emptied field is 0 where 0 is allowed, and nothing new where a number is needed', () => {
    expect(emptiedAs(0)).toBe(0)
    expect(emptiedAs(0, 40)).toBe(0)
    expect(emptiedAs(undefined, 40)).toBe(0)
    expect(emptiedAs(-5, 5)).toBe(0)
    expect(emptiedAs()).toBe(0)
    expect(emptiedAs(1)).toBeNull()
    expect(emptiedAs(0.5, 24)).toBeNull()
    expect(emptiedAs(-10, -1)).toBeNull()
  })

  it('knows the texts that the field does not take', () => {
    for (const text of ['', ' ', '12,5', '12.', 'ten', '1.250,50', '-']) expect(unread(text), text).toBe(true)
    for (const text of ['0', '12', ' 12 ', '-3']) expect(unread(text), text).toBe(false)
    for (const text of ['12,5', '12.5', '12,', '0.25', '12']) expect(unread(text, 0.5), text).toBe(false)
    for (const text of ['', ',5', '1.250,50']) expect(unread(text, 0.5), text).toBe(true)
  })

  it("reads as the design system's field reads: a change there asks for a change here", () => {
    const field = readFileSync(join(src, '../../../packages/ui/src/primitives/NumberStepper.tsx'), 'utf8')
    expect(field).toContain(String.raw`(whole ? /^-?\d+$/ : /^-?\d+(\.\d*)?$/).test(t)`)
    expect(field).toContain('else setTyped(null)')
  })

  it('no page takes the field of the design system itself', () => {
    const own = join('lib', 'number-field', 'NumberField.tsx')
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx') && file !== own)
    const direct = files.filter((file) => /import \{[^}]*\bNumberStepper\b[^}]*\} from '@nexus\/ui/.test(readFileSync(join(src, file), 'utf8')))
    expect(direct).toEqual([])
    expect(files.filter((file) => /<NumberStepper\b/.test(readFileSync(join(src, file), 'utf8'))).length).toBeGreaterThan(40)
  })
})
