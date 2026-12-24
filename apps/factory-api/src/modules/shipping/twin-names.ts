import type { CommandTx } from '../../core/command'

/**
 * Two customers with one short name, where the office packs and lets goods leave: each is said with its number behind the name, the number the
 * packing table shows ("Seed Racing (SEED-2)"), also when only one of them stands on the list. For the office only: a brand never reads that
 * another one has its name. Answers only those that share a name: everybody else keeps the name it has. One in the archive gets no new goods: it
 * is nobody's twin, unless it is asked about itself.
 */
const shortNameOf = (party: { readonly tradeName: string | null; readonly legalName: string }): string => party.tradeName?.trim() || party.legalName.trim()
const sameAs = (name: string): string => name.toLowerCase()

export async function twinNamesOf(db: Pick<CommandTx, 'party'>, partyIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(partyIds)]
  if (ids.length === 0) return new Map()
  const asked = await db.party.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, legalName: true, tradeName: true } })
  const names = [...new Set(asked.map(shortNameOf))]
  const others = await db.party.findMany({
    where: {
      roles: { hasSome: ['CUSTOMER', 'BRAND'] },
      AND: [{ OR: [{ status: { not: 'ARCHIVED' } }, { id: { in: ids } }] }, { OR: names.flatMap((name) => [{ tradeName: { equals: name, mode: 'insensitive' as const } }, { legalName: { equals: name, mode: 'insensitive' as const } }]) }],
    },
    select: { id: true, legalName: true, tradeName: true },
  })
  return new Map(
    asked
      .filter((party) => others.some((other) => other.id !== party.id && sameAs(shortNameOf(other)) === sameAs(shortNameOf(party))))
      .map((party) => [party.id, `${shortNameOf(party)} (${party.code})`]),
  )
}
