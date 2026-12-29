import { seed as seedCore } from '../../seed/_core'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * Notes written at the door (…_door_notes_guards): rows of the table for the tests. No CLI seed writes them. The generated isolation test
 * writes them with this fixture in each tenant. Per tenant of seed/_core.ts, at its first site:
 *
 *   DoorNote   two: the first WAITING, the plain one a generated copy may repeat; the second taken back by who wrote it
 *
 * Written as the app does, in the office scope: a note starts WAITING and ends afterwards. Idempotent: each row is inserted once. Every name
 * is made up.
 */

const AT = new Date('2026-12-22T08:00:00.000Z')
const ENDED = new Date('2026-12-22T08:10:00.000Z')

export interface DoorNotesFixture {
  readonly ids: { readonly waiting: string; readonly takenBack: string }
}

export async function seedDoorNotes(context: SeedContext): Promise<DoorNotesFixture> {
  const { db, namespace } = context
  const core = await seedCore(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const ids = { waiting: `00000000${base('door-notes:waiting').slice(8)}`, takenBack: `ffffffff${base('door-notes:taken-back').slice(8)}` }
  await db.withScope({ audience: 'office', tenantId: core.tenantId, actorId: core.actorId }, async (client) => {
    if (await client.doorNote.findUnique({ where: { id: ids.waiting }, select: { id: true } })) return
    await client.$transaction(async (tx) => {
      const written = {
        companyId: base('company:A'),
        siteId: base('site:A1'),
        supplierName: 'Made-up Tannery',
        lines: [{ name: 'Black lining (test)', quantity: '12' }],
        writtenAt: AT,
        writtenById: core.actorId,
        createdAt: AT,
        updatedAt: AT,
      }
      await tx.doorNote.create({ data: { id: ids.waiting, ...written, paper: 'TEST-1' }, select: { id: true } })
      await tx.doorNote.create({ data: { id: ids.takenBack, ...written }, select: { id: true } })
      await tx.doorNote.update({
        where: { id: ids.takenBack },
        data: { status: 'TAKEN_BACK', endedAt: ENDED, endedById: core.actorId, endedWord: 'Written twice (test).', version: { increment: 1 }, updatedAt: ENDED },
        select: { id: true },
      })
    })
  })
  return { ids }
}
