import { describe, expect, it } from 'vitest'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { Reader } from '../../modules/sales/service/store'
import { wallGarmentValues, type AuditValues } from './garment-wall'

/**
 * FR-25 (review of #3384, NIT 1 and 2): the brand wall of the audit values also leaves out a colourway of another customer's private
 * label when the row names no style (the record's style now decides), and the style and colourway nested in a repair's `garment`.
 * The rows name no serial or batch, so the wall reads only the styles and the records' styles (a made-up client below).
 */

const P1 = 'party-p1'
const P3 = 'party-p3'
const OWN_STYLE = 'style-own'
const P1_STYLE = 'style-p1-label'
const P1_COLOURWAY = 'colourway-p1'
const OWN_COLOURWAY = 'colourway-own'

const limitedTo = (partyId: string): Actor =>
  ({ audience: 'office', tenantId: 't', grants: [{ permissions: ['audit.read'], companies: 'all', sites: 'all', parties: [partyId] }] }) as unknown as Actor

/** The styles (P1's label and our own) and the records' styles now; nothing else is read for these rows. */
function clientWith(current: Record<string, Record<string, string | null>>): Reader {
  const styles = [
    { id: P1_STYLE, brandPartyId: P1 },
    { id: OWN_STYLE, brandPartyId: null },
  ]
  const rowsOf = (model: string) => Object.entries(current[model] ?? {}).map(([id, styleId]) => ({ id, styleId }))
  const asked = (rows: { id: string }[], where: { id: { in: string[] } }) => rows.filter((row) => where.id.in.includes(row.id))
  return {
    style: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => styles.filter((style) => where.id.in.includes(style.id) && style.brandPartyId !== null) },
    serviceCase: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => asked(rowsOf('serviceCase'), where) },
    productSafetyReport: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => asked(rowsOf('productSafetyReport'), where) },
    repairOrder: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => asked(rowsOf('repairOrder'), where) },
  } as unknown as Reader
}

const row = (recordType: string, recordId: string, before: Record<string, unknown>, after: Record<string, unknown>): AuditValues => ({ recordType, recordId, before: before as never, after: after as never })

describe('the audit brand wall: a colourway with no style, and the garment a repair row nests', () => {
  it('a row that changes only the colourway of a case of P1’s label: left out for P3, kept for P1', async () => {
    const rows = [row('ServiceCase', 'case-1', { colourwayId: OWN_COLOURWAY, version: 3 }, { colourwayId: P1_COLOURWAY, version: 4 })]
    const client = clientWith({ serviceCase: { 'case-1': P1_STYLE } })
    const [p3] = await wallGarmentValues(client, limitedTo(P3), rows)
    expect(p3).toMatchObject({ before: { version: 3 }, after: { version: 4 } })
    expect(JSON.stringify(p3)).not.toContain('colourway-')
    const [p1] = await wallGarmentValues(client, limitedTo(P1), rows)
    expect(p1).toEqual(rows[0])
  })

  it('a row that changes only the colourway of our own style keeps it for P3', async () => {
    const rows = [row('ProductSafetyReport', 'report-1', { colourwayId: null }, { colourwayId: OWN_COLOURWAY })]
    const [p3] = await wallGarmentValues(clientWith({ productSafetyReport: { 'report-1': OWN_STYLE } }), limitedTo(P3), rows)
    expect(p3).toEqual(rows[0])
  })

  it('a repair row: the style and colourway nested in its garment are left out for P3 while they are P1’s label, the size stays', async () => {
    const rows = [
      row(
        'RepairOrder',
        'repair-1',
        { styleId: OWN_STYLE, colourwayId: OWN_COLOURWAY },
        { styleId: P1_STYLE, colourwayId: P1_COLOURWAY, garment: { serial: 'MADE-UP-1', styleId: P1_STYLE, colourwayId: P1_COLOURWAY, size: '52' } },
      ),
      row('RepairOrder', 'repair-1', { size: '52' }, { size: '54', garment: { serial: 'MADE-UP-1', styleId: OWN_STYLE, colourwayId: OWN_COLOURWAY, size: '54' } }),
    ]
    const [labelled, own] = await wallGarmentValues(clientWith({ repairOrder: { 'repair-1': OWN_STYLE } }), limitedTo(P3), rows)
    expect(labelled).toEqual({ ...rows[0], after: { garment: { serial: 'MADE-UP-1', size: '52' } } })
    expect(JSON.stringify(labelled)).not.toContain('p1')
    expect(own).toEqual(rows[1])
  })
})
