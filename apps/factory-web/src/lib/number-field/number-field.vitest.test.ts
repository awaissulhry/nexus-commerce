import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { catalogueFor } from '../i18n/messages'
import { countsAs, NEVER_WAIT, unread } from './number-field'
import { NUMBER_FIELD_NS } from './words'

const src = fileURLToPath(new URL('../..', import.meta.url))

describe('a number field shows the number that counts', () => {
  it('a text that is no number never counts: the number from before does, and an emptied count of pieces is 0', () => {
    expect(countsAs('', 10, 'zero')).toBe(0)
    expect(countsAs(' ', 10, 'zero')).toBe(0)
    expect(countsAs('12,5', 10, 'zero')).toBe(10)
    expect(countsAs('', 10, 'needed')).toBe(10)
    expect(countsAs('1.250', 1000, 'needed')).toBe(1000)
    expect(countsAs('', 0, 'needed')).toBe(0)
    expect(countsAs('', '', 'needed')).toBeNull()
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

  it('0 on emptying is said only where pieces are counted, never at a setting, where 0 is a rule of its own', () => {
    const says = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx') && /<NumberStepper\s[^>]*?emptied="zero"/.test(readFileSync(join(src, file), 'utf8')))
    expect(says.filter((file) => /settings|limits|reminders|security|admin/i.test(file))).toEqual([])
    expect(says.length).toBeGreaterThan(8)
  })

  it("a window's cross and the message's Undo never wait: the design system still names them so", () => {
    const ui = (file: string): string => readFileSync(join(src, '../../../packages/ui/src', file), 'utf8')
    expect(NEVER_WAIT).toBe('.nds-modal-x, .nds-toast')
    expect(ui('components/Modal.tsx')).toMatch(/className="[^"]*\bnds-modal-x\b|nds-modal-x/)
    expect(ui('components/Toast.tsx')).toContain('nds-toast')
  })

  it('says why in both languages, in one line', () => {
    for (const locale of ['en', 'it'] as const) for (const reader of ['office', 'outside', 'abroad'] as const) expect(String(catalogueFor(locale, NUMBER_FIELD_NS, reader).needed).length).toBeGreaterThan(20)
  })
})
