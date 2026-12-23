import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../../i18n/messages'
import { fileExtTagOf, footMarks } from './model'

/**
 * owr-s1-c3 (finish audit CHAT rows 6, 7 and the walk's W4; prototype chat.js:58, :62, :63): an office note's yellow tag "Office note"
 * with its lock; in the chat panel a shared message's foot is the time and its ticks (no globe, no mail); a file's tag is its extension
 * in capitals ("XLSX · 48 KB").
 */
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s1-c3 row 7: the chat panel\'s foot', () => {
  it('in the panel: a shared message has no globe and no mail; a note keeps its lock, a floor note its tablet', () => {
    expect(footMarks({ kind: 'ours', channel: 'PORTAL', forFloor: false } as never, { inPanel: true })).toEqual([])
    expect(footMarks({ kind: 'theirs', channel: 'EMAIL', forFloor: false } as never, { inPanel: true })).toEqual([])
    expect(footMarks({ kind: 'note', channel: 'APP', forFloor: false } as never, { inPanel: true }).map((mark) => mark.icon)).toEqual(['lock'])
    expect(footMarks({ kind: 'floor', channel: 'APP', forFloor: false } as never, { inPanel: true }).map((mark) => mark.icon)).toEqual(['tablet'])
  })
  it('outside the panel (the record page): as before — the globe and the mail stay', () => {
    expect(footMarks({ kind: 'ours', channel: 'PORTAL', forFloor: false } as never).map((mark) => mark.icon)).toEqual(['globe'])
    expect(footMarks({ kind: 'ours', channel: 'EMAIL', forFloor: false } as never).map((mark) => mark.icon)).toEqual(['mail'])
  })
  it('the card passes where it is, and whether its label said the reader already', () => {
    expect(source('./view/MessageCard.tsx')).toMatch(/footMarks\(message, \{ inPanel, labelled: /)
    expect(footMarks({ kind: 'note', channel: 'APP', forFloor: false } as never, { inPanel: true, labelled: true })).toEqual([])
  })
})

describe('owr-s1-c3 W4: a file\'s tag is its extension', () => {
  it('"XLSX", "PDF", "DOCX"; a photo and a voice note keep their kind word; no extension: the kind word', () => {
    expect(fileExtTagOf({ name: 'Sizes-race-suits-2027.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })).toEqual({ ext: 'XLSX' })
    expect(fileExtTagOf({ name: 'Leather-samples-2027.pdf', contentType: 'application/pdf' })).toEqual({ ext: 'PDF' })
    expect(fileExtTagOf({ name: 'notes.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toEqual({ ext: 'DOCX' })
    expect(fileExtTagOf({ name: 'Suit-3-design.jpg', contentType: 'image/jpeg' })).toEqual({ key: 'file.kind.photo' })
    expect(fileExtTagOf({ name: 'Voice.webm', contentType: 'audio/webm' })).toEqual({ key: 'file.kind.audio' })
    expect(fileExtTagOf({ name: 'README', contentType: 'text/plain' })).toEqual({ key: 'file.kind.file' })
  })
})

describe('owr-s1-c3 row 6: an office note\'s tag', () => {
  it('"Office only" / "Solo ufficio" with the lock, on a note that is not for the floor; the yellow tone by its DS token', () => {
    expect(createTranslator('en', CATALOGUE.en['record-thread-card'] ?? {})('mark.noteTag')).toBe('Office only')
    expect(createTranslator('it', CATALOGUE.it['record-thread-card'] ?? {})('mark.noteTag')).toBe('Solo ufficio')
    const card = source('./view/MessageCard.tsx')
    expect(card).toMatch(/message\.kind === 'note' && !message\.floor && !message\.forFloor && !message\.room && labelled \? \(\s*<span className="fw-rt-waud is-yellow">\s*<Lock size=\{11\} aria-hidden \/>\s*\{t\('mark\.noteTag'\)\}/)
    expect(source('./card.css')).toMatch(/\.fw-rt-waud\.is-yellow \{\s*color: var\(--nds-grid-tone-yellow-fg\);\s*\}/)
  })
})
