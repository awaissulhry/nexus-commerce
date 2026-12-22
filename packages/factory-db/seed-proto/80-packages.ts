import type { ProtoContext } from './_proto'

/**
 * 80-packages: ONE package a customer asks for (packages.prisma), so the office's page "Ready to ship" shows a card that waits for an answer,
 * and the customer's own page "Packages" shows it once the company's switch is on (the pack leaves the switch off: Carriers & shipping).
 *
 * Seed Racing, two jackets of the base seed's SEED-SO-0002: size 52 lies ready, size 54 is not ready (the card then proposes what to do). To a
 * made-up shop, asked by the brand's person ot.brand. Rows: the package, its two lines, its first step. Found by their ids: a second run
 * writes nothing, and what the Owner answered stays.
 */

const ID = { id: true } as const
const BRAND_EMAIL = 'ot.brand@example.com'
const SHOP = { from: 'TYPED', name: 'Moto Shop (made-up)', lines: 'Harbour Road 12', postcode: '50667', city: 'Seedstadt', country: 'DE', phone: null } as const
const WORD = 'For the fair, please.'

export async function run(ctx: ProtoContext): Promise<void> {
  const partyId = ctx.base('party:P1')
  const salesOrderLineId = ctx.base('production:sales-order:SO-0002:10')
  const packageId = ctx.key('package:seed-racing:1')
  const lines = [
    { key: 'package:seed-racing:1:line:1', seq: 1, size: '52', quantity: 1 },
    { key: 'package:seed-racing:1:line:2', seq: 2, size: '54', quantity: 1 },
  ]
  const at = ctx.ago({ hours: 2 })
  const header = { state: 'ASKED', to: { ...SHOP }, courier: 'FACTORY_PICKS', courierName: null, labelFileId: null, payer: 'FACTORY', wantedOn: null, leavesOn: null, whenNotReady: 'ASK', word: WORD, answerWord: null, refusalCode: null, refusalWords: null }
  await ctx.inTenant(async (client) => {
    const asker = await client.user.findFirst({ where: { email: BRAND_EMAIL }, select: ID })
    await ctx.put(client, 'Package', 'package:seed-racing:1', (id) =>
      client.package.create({
        data: {
          id,
          companyId: ctx.companyA,
          partyId,
          state: 'ASKED',
          madeBy: 'CUSTOMER',
          askedAt: at,
          askedById: asker?.id ?? null,
          toFrom: SHOP.from,
          toName: SHOP.name,
          toLines: SHOP.lines,
          toPostcode: SHOP.postcode,
          toCity: SHOP.city,
          toCountry: SHOP.country,
          courier: 'FACTORY_PICKS',
          payer: 'FACTORY',
          whenNotReady: 'ASK',
          word: WORD,
          createdAt: at,
          updatedAt: at,
        },
        select: ID,
      }),
    )
    for (const line of lines)
      await ctx.put(client, 'PackageLine', line.key, (id) => client.packageLine.create({ data: { id, partyId, packageId, seq: line.seq, place: 'FACTORY', salesOrderLineId, size: line.size, quantity: line.quantity, createdAt: at, updatedAt: at }, select: ID }))
    await ctx.put(client, 'PackageStep', 'package:seed-racing:1:step:1', (id) =>
      client.packageStep.create({
        data: {
          id,
          partyId,
          packageId,
          seq: 1,
          kind: 'ASKED',
          side: 'CUSTOMER',
          toState: 'ASKED',
          byUserId: asker?.id ?? null,
          picture: {
            header,
            lines: lines.map((line) => ({ id: ctx.key(line.key), place: 'FACTORY', warehouseShipmentId: null, salesOrderLineId, size: line.size, quantity: line.quantity, answer: null, keeps: null, instead: null, waitUntil: null, readyOn: null, answeredBy: null, offers: [] })),
          },
          at,
        },
        select: ID,
      }),
    )
  })
}
