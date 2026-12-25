import { describe, expect, it } from 'vitest'
import type { FactoryClient } from '@nexus/factory-db'
import { askedAboutBefore, yesesForBefore } from './picture-before'

const at = (hour: number): Date => new Date(Date.UTC(2026, 11, 22, hour))
const asked = { id: 'ask', kind: 'ARTWORK', recordType: 'SalesOrder', recordId: 'order', createdAt: at(10), status: 'APPROVED' }

interface File { id: string; sha256: string; at: number; seriesId?: string; old?: boolean; line?: string; source?: string }
/** Made-up rows: one order with its picture and the drawings of its lines; `asked`: the content of the question's copies. */
function rows(over: { picture?: { id: string; setAt: number } | null; files?: File[]; asked?: string[]; lines?: string[]; /** Lines' files that are pages cut out of a drawing: which content that drawing has. */ cut?: Record<string, string> }): FactoryClient {
  const files = (over.files ?? []).map((file) => ({ id: file.id, seriesId: file.seriesId ?? null, sha256: file.sha256, status: 'AVAILABLE', createdAt: at(file.at), sourceFileId: file.source ?? null, supersededAt: file.old ? at(file.at + 1) : null, recordType: 'SalesOrderLine', recordId: file.line ?? null, originalName: 'Made-up.png', contentType: 'image/png', sizeBytes: 1, visibility: ['OFFICE'], category: 'ARTWORK' }))
  const picture = { pictureFileId: over.picture?.id ?? null, pictureSetAt: over.picture ? at(over.picture.setAt) : null }
  return {
    salesOrder: { findMany: async () => [{ id: 'order', ...picture }] },
    portalOrderRequest: { findMany: async () => [{ id: 'draft', pictureFileId: 'first', pictureSetAt: at(8), salesOrderId: 'order' }] },
    salesOrderLine: { findMany: async () => (over.lines ?? []).map((id) => ({ id, orderId: 'order', quoteLineId: null, takenOut: id.startsWith('out') })) },
    auditLog: { findMany: async ({ where }: { where: { recordId: { in: string[] } } }) => where.recordId.in.flatMap((id) => (over.cut?.[id] ? [{ recordId: id, after: { cutFrom: 'a drawing before', page: 1, of: 2, sha256: over.cut[id] } }] : [])) },
    storedFile: {
      findMany: async ({ where }: { where: { recordType?: string; category?: string; id?: { in: string[] }; OR?: { id?: { in: string[] }; seriesId?: { in: string[] } }[] } }) => {
        if (where.recordType === 'ApprovalRequest') return (over.asked ?? []).map((sha256, index) => ({ id: `copy-${index}`, recordId: 'ask', sha256, sourceFileId: null }))
        if (where.category === 'ARTWORK') return files.filter((file) => file.recordId !== null && file.supersededAt === null).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        const roots = where.OR?.flatMap((part) => part.id?.in ?? part.seriesId?.in ?? []) ?? []
        return files.filter((file) => (where.id ? where.id.in.includes(file.id) : roots.includes(file.id) || roots.includes(file.seriesId ?? '')))
      },
    },
  } as unknown as FactoryClient
}
const moved = async (over: Parameters<typeof rows>[0], ask: typeof asked = asked) => (await askedAboutBefore(rows(over), [ask])).has('ask')

describe('what a design’s question was about', () => {
  const first: File = { id: 'first', sha256: 'lion', at: 8 }
  const second: File = { id: 'second', sha256: 'bear', at: 11 }
  it('the same picture, one chosen before the question, or none: nothing moved', async () => {
    expect(await moved({ picture: { id: 'first', setAt: 9 }, files: [first], asked: ['lion'] })).toBe(false)
    expect(await moved({ picture: { id: 'second', setAt: 9 }, files: [{ ...second, at: 9 }], asked: ['lion'] })).toBe(false)
    expect(await moved({ picture: null, asked: ['lion'] })).toBe(false)
    // Chosen again after the question, and it is the one that was asked about — also when it was put there a second time.
    expect(await moved({ picture: { id: 'first', setAt: 12 }, files: [first], asked: ['lion'] })).toBe(false)
    expect(await moved({ picture: { id: 'again', setAt: 12 }, files: [{ id: 'again', sha256: 'lion', at: 12 }], asked: ['lion'] })).toBe(false)
  })
  it('another one since: the answer is for the picture before', async () => {
    expect(await moved({ picture: { id: 'second', setAt: 12 }, files: [second], asked: ['lion'] })).toBe(true)
    // An older file that is chosen only now is another picture as well.
    expect(await moved({ picture: { id: 'second', setAt: 12 }, files: [{ ...second, at: 7 }], asked: ['lion'] })).toBe(true)
  })
  it('a newer version with another content is another picture; a new name on the same one is not, whether it was asked about or not', async () => {
    const version = (sha256: string, came: number): File[] => [{ ...first, old: true }, { id: 'newer', sha256, at: came, seriesId: 'first' }]
    expect(await moved({ picture: { id: 'first', setAt: 8 }, files: version('bear', 12), asked: ['lion'] })).toBe(true)
    expect(await moved({ picture: { id: 'first', setAt: 8 }, files: version('bear', 9), asked: ['lion'] })).toBe(false)
    expect(await moved({ picture: { id: 'first', setAt: 8 }, files: version('lion', 12), asked: ['lion'] })).toBe(false)
    expect(await moved({ picture: { id: 'first', setAt: 8 }, files: version('lion', 12), asked: ['something else'] })).toBe(false)
  })
  it('a new drawing of one line counts too, also on an order without a picture; one that was asked about, or stood there before, does not', async () => {
    const drawing = (sha256: string, came: number): File => ({ id: `drawing-${came}`, sha256, at: came, line: 'l1' })
    expect(await moved({ lines: ['l1'], files: [drawing('bear', 12)], asked: ['lion'] })).toBe(true)
    expect(await moved({ lines: ['l1'], files: [drawing('lion', 12)], asked: ['lion'] })).toBe(false)
    expect(await moved({ lines: ['l1'], files: [drawing('bear', 9)], asked: ['lion'] })).toBe(false)
    expect(await moved({ picture: { id: 'first', setAt: 8 }, lines: ['l1'], files: [first, drawing('bear', 12)], asked: ['lion'] })).toBe(true)
    // A question about that line alone is asked about its own drawing.
    expect(await moved({ lines: ['l1'], files: [drawing('bear', 12)], asked: ['lion'] }, { ...asked, kind: 'PROOF', recordType: 'SalesOrderLine', recordId: 'l1' })).toBe(true)
  })
  it('one drawing for several lines: the copy on the second line, made after the yes, is as old as the first; a copy from another order is new here', async () => {
    const first: File = { id: 'one', sha256: 'bear', at: 8, line: 'l1' }
    expect(await moved({ lines: ['l1', 'l2'], files: [first, { id: 'two', sha256: 'bear', at: 12, line: 'l2', source: 'one' }], asked: ['lion'] })).toBe(false)
    expect(await moved({ lines: ['l1'], files: [{ ...first, line: 'elsewhere' }, { id: 'two', sha256: 'bear', at: 12, line: 'l1', source: 'one' }], asked: ['lion'] })).toBe(true)
  })
  it('a page that was cut out of the drawing they said yes to is that drawing; a page of another drawing is new', async () => {
    const page: File = { id: 'page', sha256: 'page one', at: 12, line: 'l1' }
    expect(await moved({ lines: ['l1'], files: [page], asked: ['lion'], cut: { page: 'lion' } })).toBe(false)
    expect(await moved({ lines: ['l1'], files: [page], asked: ['lion'], cut: { page: 'bear' } })).toBe(true)
    expect(await moved({ lines: ['l1'], files: [page], asked: ['lion'] })).toBe(true)
  })
  it('a line that was taken out of the order shows no drawing', async () => {
    expect(await moved({ lines: ['out'], files: [{ id: 'one', sha256: 'bear', at: 12, line: 'out' }], asked: ['lion'] })).toBe(false)
    // Its drawing was copied to a line that stays: the copy is as old as the drawing.
    expect(await moved({ lines: ['out', 'l2'], files: [{ id: 'one', sha256: 'bear', at: 8, line: 'out' }, { id: 'two', sha256: 'bear', at: 12, line: 'l2', source: 'one' }], asked: ['lion'] })).toBe(false)
  })
  it('asked on a draft that is an order now: what the order shows counts', async () => {
    const draft = { ...asked, recordType: 'PortalOrderRequest', recordId: 'draft' }
    expect(await moved({ picture: { id: 'first', setAt: 8 }, files: [first], asked: ['lion'] }, draft)).toBe(false)
    expect(await moved({ picture: { id: 'second', setAt: 12 }, files: [second], asked: ['lion'] }, draft)).toBe(true)
  })
  it('an open question is held only when something it showed is gone: a fifth design in addition leaves it open, and the yes to it is one for before', async () => {
    const open = { ...asked, status: 'OPEN' }
    const drawing = (id: string, sha256: string, came: number, line: string): File => ({ id, sha256, at: came, line })
    const four = [drawing('one', 'lion', 8, 'l1'), drawing('two', 'bear', 8, 'l2')]
    const five = { lines: ['l1', 'l2', 'l3'], files: [...four, drawing('three', 'wolf', 12, 'l3')], asked: ['lion', 'bear'] }
    expect([await moved(five, open), await moved(five)]).toEqual([false, true])
    // The new one is the order's picture as well: the first ones still stand on their lines.
    expect(await moved({ ...five, picture: { id: 'three', setAt: 12 } }, open)).toBe(false)
    // Another drawing on a line whose drawing was asked about, also while the first one is still the order's picture.
    const other = { lines: ['l1', 'l2'], files: [...four, drawing('new', 'wolf', 12, 'l1')], asked: ['lion', 'bear'] }
    expect([await moved(other, open), await moved({ ...other, picture: { id: 'one', setAt: 8 } }, open)]).toEqual([true, true])
    // On a line whose older drawing was not in the question, a new one takes nothing of it away.
    expect(await moved({ ...other, asked: ['bear'] }, open)).toBe(false)
    // Another picture, a newer version of it; nothing was shown with the question.
    expect(await moved({ picture: { id: 'second', setAt: 12 }, files: [second], asked: ['lion'] }, open)).toBe(true)
    expect(await moved({ picture: { id: 'first', setAt: 8 }, files: [{ ...first, old: true }, { id: 'newer', sha256: 'bear', at: 12, seriesId: 'first' }], asked: ['lion'] }, open)).toBe(true)
    expect(await moved({ picture: { id: 'second', setAt: 12 }, files: [second], asked: [] }, open)).toBe(false)
  })
  it('only a yes can be a yes for before; a question about something else than a design never is', async () => {
    const client = rows({ picture: { id: 'second', setAt: 12 }, files: [second], asked: ['lion'] })
    expect([...(await yesesForBefore(client, [asked]))]).toEqual(['ask'])
    expect([...(await yesesForBefore(client, [{ ...asked, status: 'REFUSED' }]))]).toEqual([])
    expect(await moved({ picture: { id: 'second', setAt: 12 }, files: [second], asked: ['lion'] }, { ...asked, kind: 'COLOUR' })).toBe(false)
  })
})
