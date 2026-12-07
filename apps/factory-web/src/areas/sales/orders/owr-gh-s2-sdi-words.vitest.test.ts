import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { writeProblem as financeProblem } from '../../finance/_shared/model'
import { writeProblem as orderProblem } from './model'

/**
 * owr-gh-s2-sdi-words (glitch hunt 2026-12-07, research-S2.md I1 I2 I3 I4, all P2): the live server has no SDI connection (the
 * intermediary is not chosen yet). A send is refused with `sdi/NOT_CONNECTED` (sdi/store.ts) — the screens say so, never "the order
 * moved on meanwhile"; a TD02 issued with a payment that cannot be issued names its reason and the way out (untick it).
 */

const conflict = (path: string): ApiError => new ApiError('conflict', 409, 'conflict', 'English words of the API', 'req-1', [{ path, message: 'English words of the API' }])
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-gh-s2-sdi-words: SDI not connected and a TD02 that cannot be issued, in true words', () => {
  it('I1: Finance and the order say SDI is not connected (or paused), and read nothing again', () => {
    for (const problem of [financeProblem, orderProblem]) {
      expect(problem(conflict('sdi/NOT_CONNECTED'))).toEqual({ key: 'problem.write.sdiNotConnected', reload: false })
      expect(problem(conflict('sdi/PAUSED'))).toEqual({ key: 'problem.write.sdiPaused', reload: false })
    }
    // another conflict keeps its words as before
    expect(orderProblem(conflict('state'))).toEqual({ key: 'problem.write.state', reload: true })
  })

  it('I3: the order names why the invoice cannot be issued (numbering, the company, the customer), nothing was written', () => {
    expect(orderProblem(conflict('numbering'))).toEqual({ key: 'problem.write.issue.numbering', reload: false })
    expect(orderProblem(conflict('company/vatNumber'))).toEqual({ key: 'problem.write.issue.company', reload: false })
    expect(orderProblem(conflict('company/regimeFiscale'))).toEqual({ key: 'problem.write.issue.company', reload: false })
    expect(orderProblem(conflict('party/taxIdentity'))).toEqual({ key: 'problem.write.issue.taxIdentity', reload: false })
    // the payment window shows the way out while its TD02 box is ticked
    expect(read('./record/view/Dialogs.tsx')).toContain("{model.dialogProblem?.key.startsWith('problem.write.issue.') && asksInvoice && mayIssue && issue ? <Banner tone=\"info\" title={t('payment.untick')} /> : null}")
  })

  it('I2: with no SDI connection the Finance card says nothing is simulated', () => {
    expect(read('../../finance/settings/view/FinanceSettingsView.tsx')).toContain("t(company.sdi.state === 'NONE' ? 'settings.sdi.intermediaryNone' : 'settings.sdi.intermediary')")
    expect(CATALOGUE.en['finance']!['settings.sdi.intermediaryNone']).toMatch(/nothing is simulated/)
  })

  it('I4: the order gap "not delivered by SDI" says it may be still to send, and where to look', () => {
    expect(CATALOGUE.en['orders']!['settlement.AT_SDI']).toMatch(/still to send/)
    expect(CATALOGUE.it['orders']!['settlement.AT_SDI']).toMatch(/ancora da inviare/)
  })

  it('their words exist in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['problem.write.sdiNotConnected', 'problem.write.sdiPaused', 'settings.sdi.intermediaryNone']) expect(CATALOGUE[locale]['finance']![key], `${locale} finance ${key}`).toEqual(expect.any(String))
      for (const key of ['problem.write.sdiNotConnected', 'problem.write.sdiPaused', 'problem.write.issue.numbering', 'problem.write.issue.company', 'problem.write.issue.taxIdentity', 'payment.untick'])
        expect(CATALOGUE[locale]['orders']![key], `${locale} orders ${key}`).toEqual(expect.any(String))
    }
  })
})
