import { describe, expect, it } from 'vitest'
import { ANSWER_RULES } from './answers'
import type { PartnerRuleContext } from './types'

/**
 * owr-s3-asks (N14 item 4): "The file you asked for is here" only while the file that answered is still there for that customer (a file
 * may be REMOVED from its order since s3-files, N11). The database reads are stand-ins; the real ones: asks-that-break.pg.
 */
const ID = { ask: '01900000-0000-7000-8000-000000000001', file: '01900000-0000-7000-8000-000000000002', order: '01900000-0000-7000-8000-000000000003', party: '01900000-0000-7000-8000-000000000004', company: '01900000-0000-7000-8000-000000000005' }
const rule = ANSWER_RULES.find((entry) => entry.name === 'portalNews.fileAskAnswered')!

async function told(ask: object, file: object | null): Promise<{ readonly keys: string[]; readonly fileWhere: unknown }> {
  let fileWhere: unknown = null
  const tx = {
    customerFileAsk: { findUnique: async () => ({ id: ID.ask, recordType: 'SalesOrder', recordId: ID.order, partyId: ID.party, answeredAt: new Date(), answeredFileId: ID.file, withdrawnAt: null, ...ask }) },
    storedFile: { findFirst: async (query: { where: unknown }) => { fileWhere = query.where; return file } },
    salesOrder: { findUnique: async () => ({ id: ID.order, companyId: ID.company, partyId: ID.party, customerSeq: 12 }) },
  }
  const drafts = await rule.drafts({ tx } as unknown as PartnerRuleContext, { askId: ID.ask, recordType: 'SalesOrder', recordId: ID.order, partyId: ID.party })
  return { keys: drafts.map((draft) => draft.messageKey), fileWhere }
}

describe('portalNews.fileAskAnswered', () => {
  it('tells the customer while its file is there, reading only a file it may open', async () => {
    const answer = await told({}, { id: ID.file })
    expect(answer.keys).toEqual(['portal.file.sent'])
    expect(answer.fileWhere).toEqual({ id: ID.file, partyId: ID.party, status: 'AVAILABLE', visibility: { has: 'PARTNER' } })
  })
  it('says nothing for a file removed (or no longer shared) since, or an ask taken back', async () => {
    expect((await told({}, null)).keys).toEqual([])
    expect((await told({ withdrawnAt: new Date() }, { id: ID.file })).keys).toEqual([])
    expect((await told({ answeredAt: null, answeredFileId: null }, { id: ID.file })).keys).toEqual([])
  })
})
