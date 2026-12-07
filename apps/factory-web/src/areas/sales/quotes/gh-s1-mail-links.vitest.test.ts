import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { writeProblem } from './problems'

/**
 * gh-s1-mail-links (glitch hunt 12-07, T1; rows S1-D1, S1-C1, S1-D3): a live server with mail off (own-server, no SES identity).
 * The quote's Send, Send a new link and the deposit page answer the link ONCE instead of a 400 that rolled the act back; the
 * windows say it and show it with Copy (lib/link-once); a send that still meets "No sending address" says so, with what to do.
 */
const src = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('gh-s1-mail-links: no sending address', () => {
  it('the refusal is said as such, never "check what you typed"', () => {
    expect(writeProblem(new ApiError('invalid', 400, 'validation_failed', 'No sending address for this company.', null, [{ path: 'body/identityId' }]))).toEqual({ key: 'problem.write.noMail', reload: false })
    expect(writeProblem(new ApiError('invalid', 400, 'validation_failed', 'x', null, [{ path: 'body/subject' }])).key).toBe('problem.write.invalid')
  })

  it('every new word is there in en and it', () => {
    const keys: [string, string][] = [
      ['link-once', 'said'],
      ['link-once', 'copy'],
      ['link-once', 'copied'],
      ['link-once', 'copyFailed'],
      ['send', 'noMail.title'],
      ['send', 'noMail.body'],
      ['send', 'result.noMailTitle'],
      ['sales', 'notice.linkNoMail'],
      ['sales', 'problem.write.noMail'],
      ['sales-orders-depth', 'problem.write.noMail'],
      ['orders', 'link.madeNoMail'],
      ['sales-quotes-depth', 'pay.noMail'],
      ['before-order', 'acts.done.linkNoMail'],
    ]
    for (const locale of ['en', 'it'] as const) for (const [ns, key] of keys) expect(CATALOGUE[locale][ns]?.[key], `${locale} ${ns} ${key}`).toBeTruthy()
    expect(CATALOGUE.en['before-order']!['acts.done.linkNoMail']).toContain('{url}')
    expect(CATALOGUE.it['before-order']!['acts.done.linkNoMail']).toContain('{url}')
  })

  it('each answer that can carry the link draws it once, with Copy (the shared LinkOnce)', () => {
    expect(src('../../_shared/document-send/view/DocumentSendView.tsx')).toContain('<LinkOnce url={result.linkOnce} />')
    expect(src('./record/view/QuoteRecordView.tsx')).toContain('<LinkOnce url={model.notice.linkOnce} />')
    expect(src('../orders/record/view/Dialogs.tsx')).toContain('<LinkOnce url={sent.linkOnce.url} />')
    expect(src('./record/terms-depth/view/DepositPayLink.tsx')).toContain('<LinkOnce url={model.sent.linkOnce} />')
  })
})
