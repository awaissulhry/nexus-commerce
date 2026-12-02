import type { ProtoContext } from './_proto'

/**
 * The data pack's ONE tiny example (BUILD-BRIEF § 4 step 1; REMOVED before the end): how a pack file writes one row — read the Owner's
 * rows by `ctx.base`, write only `ctx.key` rows through `ctx.put` (it finds the row first and creates it only when missing — never an
 * upsert), times from `ctx.ago`. A made-up project.
 */
export async function run(ctx: ProtoContext): Promise<void> {
  await ctx.inTenant((client) =>
    ctx.put(client, 'Project', 'project:example', (id) =>
      client.project.create({
        data: {
          id,
          companyId: ctx.companyA,
          number: 'PROTO-EX-1',
          name: 'Made-up example of the data pack',
          goal: 'Made-up test data: shows how a pack file writes one row. Removed before the end.',
          leadId: ctx.base('actor'),
          targetDate: ctx.ago({ days: -30 }),
          createdAt: ctx.ago({ days: 2 }),
          updatedAt: ctx.ago({ days: 2 }),
          createdById: ctx.base('actor'),
        },
        select: { id: true },
      }),
    ),
  )
}
