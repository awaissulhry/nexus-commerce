import { describe, expect, it } from 'vitest'
import { answerOf, DEMO_TEMPLATES } from './doc-templates/fixtures'
import { docRowsUnder, rowsOf } from './doc-templates/model'
import { SERIES } from './fixtures'
import { EVENTS, MAIL_TEMPLATES, mailAnswerOf } from './mail-templates/fixtures'
import { mailRowsOf, mailRowsUnder } from './mail-templates/model'
import { REPLIES, repliesAnswer } from './mail-templates/replies/fixtures'
import { newDraft, NO_FILTER, replyRowsOf } from './mail-templates/replies/model'
import { seriesRows } from './model'
import { designScreen as requiredScreen } from './required/fixtures'
import { ofCompany, requiredQuery, rowsOf as rulesOf } from './required/model'

/** N33: the five lists of Admin › Documents & numbering, each read whole: its filter bar tests the rows in the page. */

describe('N33: Documents & numbering', () => {
  it('numbers: document, state, year (or none), fiscal, last issued', () => {
    const rows = (f: string) => seriesRows(SERIES, 'all', [], f)
    const one = SERIES[0]!
    expect(rows(`kind:${one.kind}`).map((row) => row.kind).every((kind) => kind === one.kind)).toBe(true)
    expect(rows('fiscal:yes').length + rows('fiscal:no').length).toBe(SERIES.length)
    expect(rows('year:NONE').every((row) => row.year === null)).toBe(true)
    expect(rows('lastIssued:none').every((row) => row.lastIssuedDate === null)).toBe(true)
    expect(rows('state:CLOSED').every((row) => row.status === 'CLOSED')).toBe(true)
  })

  it('document and mail templates: what is in use, a draft open, the language', () => {
    const documents = rowsOf(answerOf(DEMO_TEMPLATES))
    expect(docRowsUnder(documents, '')).toHaveLength(documents.length)
    expect(docRowsUnder(documents, 'inUse:FIXED;draft:yes').every((row) => row.active === null && row.draft !== null)).toBe(true)
    expect(docRowsUnder(documents, 'kind:QUOTE;language:it').map((row) => row.id)).toEqual(['QUOTE:it'])
    const mails = mailRowsOf({ list: mailAnswerOf(MAIL_TEMPLATES), events: EVENTS })
    expect(mailRowsUnder(mails, 'inUse:COMPANY').map((row) => row.slot.inUse)).not.toContain('CODE')
    expect(mailRowsUnder(mails, 'mail:shipping.tracking_link;language:en').map((row) => row.id)).toEqual(['shipping.tracking_link:en'])
    expect(mailRowsUnder(mails, 'draft:yes').every((row) => row.companyDraft !== null || row.allDraft !== null)).toBe(true)
  })

  it('saved replies: whose and for what; a new reply starts with the one language and record the bar picks', () => {
    const rows = replyRowsOf(repliesAnswer(), { f: 'whose:OWN', q: '' })
    expect(rows).toHaveLength(REPLIES.filter((reply) => !reply.shared).length)
    expect(newDraft({ f: 'language:de;recordType:ANY', q: '' })).toMatchObject({ language: 'de', record: 'ANY' })
    expect(newDraft({ ...NO_FILTER, f: 'language:de,fr' })).toMatchObject({ language: 'it', record: 'Inquiry' })
  })

  it('required documents: under the company and "Show switched off"; the dialog keeps the bar', () => {
    const model = { ...requiredScreen.cases[0]!.model, companyId: null, showOff: true }
    const rule = ofCompany(model)[0]!
    const rows = rulesOf({ ...model, f: `document:${rule.category};level:${rule.level}` })
    expect(rows.map((row) => row.id)).toContain(rule.id)
    expect(rows.every((row) => row.category === rule.category && row.level === rule.level)).toBe(true)
    expect(requiredQuery({ companyId: null, showOff: false, dialog: true, f: 'level:BLOCK' })).toBe('view=required&f=level%3ABLOCK&rule=new')
  })
})
