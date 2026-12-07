import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { mailReads, MAY_NOT_SORT, SORT_RIGHT } from './model'

/**
 * gh-b-12 (glitch hunt 2026-12-07, wave 3, the page sweep re-check): a Planner who opened Home › Mail to sort by its address saw "You
 * may not sort mail of this company", but the page still read the list first (GET /email/inbound), answered 403. Now it decides from the
 * person's rights before reading: without email.triage the same words at once, and neither the list nor a mail (`?open=`) is read. The
 * web tests run in node (no DOM): the rule is run for real, the container's gate is pinned as source. Made-up rights.
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('gh-b-12 — Mail to sort asks nothing of a person who may not sort', () => {
  it('reads with email.triage, holds without it', () => {
    expect(mailReads(new Set(['email.triage']))).toBe('read')
    expect(mailReads(new Set(['email.triage', 'email.send']))).toBe('read')
    expect(mailReads(new Set(['email.send', 'email.inboxes.manage', 'sales.inquiries.manage']))).toBe('held')
    expect(mailReads(new Set())).toBe('held')
  })

  it('the right is the one the API manifest names for the list and one mail', () => {
    const manifest = src('../../../../../factory-api/src/platform/email-in/manifest.ts')
    expect(manifest).toContain(`'GET /email/inbound': { audiences: ['office'], permission: '${SORT_RIGHT}', scope: 'record' }`)
    expect(manifest).toContain(`'GET /email/inbound/:inboundEmailId': { audiences: ['office'], permission: '${SORT_RIGHT}', scope: 'record' }`)
  })

  it('the list and the open mail hold before they read', () => {
    const page = src('./MailToSort.tsx')
    expect(page).toContain('const reads = mailReads(held)')
    const list = "if (reads === 'held') return setMails({ items: null, cursor: null, problem: MAY_NOT_SORT })"
    expect(page.indexOf(list)).toBeGreaterThan(-1)
    expect(page.indexOf(list)).toBeLessThan(page.indexOf('const page = await listMail(api, wanted, more ? cursor : null)'))
    expect(page.indexOf(list)).toBeLessThan(page.indexOf("if (!more && wanted !== 'all') void loadToSort()"))
    const one = "if (reads === 'held') return setOpen((current) => (current?.id === id ? { id, detail: null, problem: MAY_NOT_SORT } : current))"
    expect(page.indexOf(one)).toBeGreaterThan(-1)
    expect(page.indexOf(one)).toBeLessThan(page.indexOf('const detail = await getMail(api, id)'))
  })

  it('the words are the ones a 403 gave, in English and Italian', () => {
    expect(MAY_NOT_SORT).toBe('mailToSort.problem.forbidden')
    expect(src('./api.ts')).toContain("if (error.kind === 'forbidden') return 'mailToSort.problem.forbidden'")
    expect(CATALOGUE.en.home![MAY_NOT_SORT]).toBe('You may not sort mail of this company.')
    expect(CATALOGUE.it.home![MAY_NOT_SORT]).toBeTruthy()
  })
})
