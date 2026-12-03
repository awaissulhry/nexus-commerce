import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { QUIET_LINE_KEYS } from '@nexus/factory-domain/threads/quiet-lines'
import { CATALOGUE, createTranslator } from '../../i18n/messages'
import { officeQuietLineOf, quietLineOf } from './quiet'

/**
 * owr-s1-c6 (finish audit CHAT rows 3, 4 and 11; agreed with S2 12-03): a quiet line says WHAT changed when its args carry it, as the
 * prototype — "changed the promised date: 12 Dec → 19 Dec" (rec.js:429), "added a file: Sizes-race-suits-2027.xlsx" (files.js:85),
 * "added the column “Rider” to the lines" (oplus.js:127), "asked again for the file “X”: why" (files.js:89, the new key). A line written
 * before (no args) reads as before. Row 11: the portal frame's "Show in the chat" (P dl.js:80 chatFind).
 */
const en = createTranslator('en', CATALOGUE.en['record-thread-partner'] ?? {})
const it_ = createTranslator('it', CATALOGUE.it['record-thread-partner'] ?? {})
const office = createTranslator('en', CATALOGUE.en['record-thread-card'] ?? {})
const officeIt = createTranslator('it', CATALOGUE.it['record-thread-card'] ?? {})
const MOVED = { by: 'FACTORY', from: '2026-12-12', to: '2026-12-19' }

describe('owr-s1-c6 row 3: the promised date, the file and the column, in words', () => {
  it('the promised date moved: "changed the promised date: 12 Dec → 19 Dec" (en + it, the side, a name, "You")', () => {
    expect(quietLineOf({ key: 'quiet.promiseSet', args: MOVED, count: 1 }, en, 'en')).toBe('The factory changed the promised date: 12 Dec → 19 Dec')
    expect(quietLineOf({ key: 'quiet.promiseSet', args: MOVED, count: 1 }, it_, 'it')).toBe('La fabbrica ha cambiato la data promessa: 12 dic → 19 dic')
    expect(quietLineOf({ key: 'quiet.promiseSet', args: MOVED, count: 1, who: { name: 'Sam Sales' } }, en, 'en')).toBe('Sam Sales changed the promised date: 12 Dec → 19 Dec')
    expect(officeQuietLineOf({ key: 'quiet.promiseSet', args: MOVED, count: 1, who: 'Otto Owner' }, office, false, 'en')).toBe('Otto Owner changed the promised date: 12 Dec → 19 Dec')
    expect(officeQuietLineOf({ key: 'quiet.promiseSet', args: MOVED, count: 1, who: 'Otto Owner' }, officeIt, false, 'it')).toBe('Otto Owner ha cambiato la data promessa: 12 dic → 19 dic')
  })
  it('the first promised date: "set the promised date: 19 Dec"; an old line (no args): as before; no language: the day as it is', () => {
    expect(quietLineOf({ key: 'quiet.promiseSet', args: { by: 'FACTORY', to: '2026-12-19' }, count: 1 }, en, 'en')).toBe('The factory set the promised date: 19 Dec')
    expect(quietLineOf({ key: 'quiet.promiseSet', args: { by: 'FACTORY' }, count: 1 }, en, 'en')).toBe('The factory set the promised date')
    expect(quietLineOf({ key: 'quiet.promiseSet', args: MOVED, count: 1 }, en)).toBe('The factory changed the promised date: 2026-12-12 → 2026-12-19')
  })
  it('a shared file: "added a file: Sizes-race-suits-2027.xlsx"; no name: "added a file"', () => {
    expect(quietLineOf({ key: 'quiet.fileShared', args: { by: 'CUSTOMER', fileName: 'Sizes-race-suits-2027.xlsx' }, count: 1 }, en, 'en')).toBe('Your team added a file: Sizes-race-suits-2027.xlsx')
    expect(quietLineOf({ key: 'quiet.fileShared', args: { by: 'CUSTOMER', fileName: 'Sizes-race-suits-2027.xlsx' }, count: 1, who: { name: 'Bianca Brand', you: true } }, en, 'en')).toBe('You added a file: Sizes-race-suits-2027.xlsx')
    expect(officeQuietLineOf({ key: 'quiet.fileShared', args: { by: 'FACTORY', fileName: 'Proof-B.pdf' }, count: 1, who: 'Dina Designer' }, office, false, 'en')).toBe('Dina Designer added a file: Proof-B.pdf')
    expect(quietLineOf({ key: 'quiet.fileShared', args: { by: 'FACTORY' }, count: 1 }, it_, 'it')).toBe('La fabbrica ha aggiunto un file')
  })
  it('a column of the customer: "added the column “Rider” to the lines"; no name: the old words', () => {
    expect(quietLineOf({ key: 'quiet.ownColumnAdded', args: { by: 'FACTORY', columnName: 'Rider' }, count: 1 }, en, 'en')).toBe('The factory added the column “Rider” to the lines')
    expect(quietLineOf({ key: 'quiet.ownColumnAdded', args: { by: 'CUSTOMER', columnName: 'Rider' }, count: 1 }, it_, 'it')).toBe('Il vostro team ha aggiunto la colonna “Rider” alle righe')
    expect(officeQuietLineOf({ key: 'quiet.ownColumnAdded', args: { by: 'CUSTOMER', columnName: 'Rider' }, count: 1, who: 'Bianca Brand' }, office, false, 'en')).toBe('Bianca Brand added the column “Rider” to the lines')
    expect(quietLineOf({ key: 'quiet.ownColumnAdded', args: { by: 'FACTORY' }, count: 1 }, en, 'en')).toBe('The factory added one of your columns')
  })
})

describe('owr-s1-c6 row 4: the new key quiet.fileAskedAgain', () => {
  it('"asked again for the file “Size chart”: the old one has no XL" — the side, a name, "You", the office (en + it)', () => {
    const args = { by: 'CUSTOMER', what: 'Size chart', why: 'The old one has no XL.' }
    expect(quietLineOf({ key: 'quiet.fileAskedAgain', args, count: 1 }, en, 'en')).toBe('Your team asked again for the file “Size chart”: The old one has no XL.')
    expect(quietLineOf({ key: 'quiet.fileAskedAgain', args, count: 1, who: { name: 'Bianca Brand', you: true } }, en, 'en')).toBe('You asked again for the file “Size chart”: The old one has no XL.')
    expect(quietLineOf({ key: 'quiet.fileAskedAgain', args, count: 1 }, it_, 'it')).toBe('Il vostro team ha chiesto di nuovo il file “Size chart”: The old one has no XL.')
    expect(officeQuietLineOf({ key: 'quiet.fileAskedAgain', args, count: 1, who: 'Bianca Brand' }, office, false, 'en')).toBe('Bianca Brand asked again for the file “Size chart”: The old one has no XL.')
    expect(officeQuietLineOf({ key: 'quiet.fileAskedAgain', args: { by: 'FACTORY' }, count: 1 }, office, false, 'en')).toBe('The factory asked again for the file')
  })
  it('every key, every door, both languages: no key and no {param} on screen (the new sentences included)', () => {
    const argsFull = { by: 'FACTORY', from: '2026-12-12', to: '2026-12-19', fileName: 'a.pdf', columnName: 'Rider', what: 'Size chart', why: 'No XL.' }
    for (const [portal, desk, lang] of [[en, office, 'en'], [it_, officeIt, 'it']] as const)
      for (const key of QUIET_LINE_KEYS)
        for (const args of [{ by: 'FACTORY' }, argsFull]) {
          const lines = [
            quietLineOf({ key, args, count: 1, whom: { name: 'Dina Designer' } }, portal, lang),
            quietLineOf({ key, args, count: 1, who: { name: 'Sam Sales' }, whom: { name: 'Dina Designer' } }, portal, lang),
            quietLineOf({ key, args, count: 1, who: { name: 'Bianca Brand', you: true }, whom: { name: 'Dina Designer' } }, portal, lang),
            officeQuietLineOf({ key, args, count: 1, who: 'Otto Owner', whom: { name: 'Dina Designer' } }, desk, false, lang),
          ]
          for (const line of lines) {
            expect(line, `${lang} ${key}`).toBeTruthy()
            expect(line, `${lang} ${key}`).not.toMatch(/quiet\.|\{[a-z]+\}/)
          }
        }
  })
})

describe('owr-s1-c6 row 11: the portal frame\'s "Show in the chat" (source pins)', () => {
  it('usePortalChatAt answers the frame\'s chatAt; the shell asks the jump first, then opens the panel at that chat', () => {
    const frame = readFileSync(new URL('../../../portal/shell/frame.tsx', import.meta.url), 'utf8')
    expect(frame).toMatch(/chatAt: \(chat: \{ type: string; id: string; label\?: string \| null \}, messageId: string\) => void/)
    expect(frame).toMatch(/export function usePortalChatAt\(\): PortalFrameValue\['chatAt'\] \{\s*return usePortalFrame\(\)\.chatAt/)
    const shell = readFileSync(new URL('../../../portal/shell/PortalShell.tsx', import.meta.url), 'utf8')
    expect(shell).toMatch(/askJump\(\{ type: target\.type, id: target\.id, messageId \}\)\s*openChatAt\(\{ type: target\.type, id: target\.id, label: target\.label \?\? '' \}\)/)
    expect(shell).toMatch(/refreshTasks: \(\) => void readTasksRef\.current\(\), chatAt \}\), \[me, prefix, kinds, api, access, ask, chatAt\]\)/)
  })
})
