import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

/**
 * "Yes" and nothing more. The answer to a question of ours (a design, a sample, a price …) enters the conversation as a message of the person who gave
 * it (../approvals-out/settle.ts). A yes without a word and without a mark on the picture asks nothing: nobody waits for us because of it. A yes with
 * words ("yes, but the sleeve …"), a yes with changes and a no do wait, as any word of theirs. What they asked BEFORE such a yes still waits.
 *
 * ONE rule for all who say who waits: "Customer replies" with its number and the other sides' lists (./waiting-list.ts), what is new in the chat lists
 * to a colleague who began now (./first-day.ts), and the line on top of a conversation (./owner.ts). The message itself does not name its question: the
 * history of the settled answer does. The answer enters at once; one that entered later than a week after it was given waits as a word (the safe side);
 * the minute is for two clocks that do not agree.
 *
 * `m` and `t`: the aliases of the message and of its thread.
 */
export const bareYesSql = (m: string, t: string): string =>
  `(${m}."direction" = 'INBOUND' AND ${m}."channel" = 'PORTAL' AND ${m}."authorId" IS NULL AND EXISTS (
      SELECT 1 FROM "ApprovalRequest" q
        JOIN "AuditLog" a ON a."tenantId" = q."tenantId" AND a."recordType" = 'ApprovalRequest' AND a."recordId" = q."id" AND a."action" = 'approvalsOut.settle'
       WHERE q."tenantId" = ${m}."tenantId" AND q."partyId" = ${t}."partyId" AND q."status" = 'APPROVED' AND q."markupFileId" IS NULL AND btrim(COALESCE(q."answer", '')) = ''
         AND q."answeredAt" <= ${m}."at" + interval '1 minute' AND q."answeredAt" > ${m}."at" - interval '7 days' AND a."after" ->> 'messageId' = ${m}."id"::text))`

/** The same rule on the answer itself, where it is at hand. */
export const isBareYes = (answer: { readonly status: string; readonly answer: string | null; readonly markupFileId: string | null }): boolean => answer.status === 'APPROVED' && (answer.answer ?? '').trim() === '' && answer.markupFileId === null

/** The newest shared message of a conversation that is no such yes and no quiet line (that one is no answer of ours, as in the lists); `yesAfter`: they said yes after it. Null: nothing shared, or a yes alone. */
export async function lastWordOf(client: FactoryClient | CommandTx, threadId: string): Promise<{ readonly direction: 'INBOUND' | 'OUTBOUND'; readonly at: Date; readonly yesAfter: boolean } | null> {
  const [row] = await (client as CommandTx).$queryRawUnsafe<{ direction: 'INBOUND' | 'OUTBOUND'; at: Date; yesAfter: boolean }[]>(
    `SELECT m."direction"::text AS "direction", m."at",
            EXISTS (SELECT 1 FROM "Message" y WHERE y."tenantId" = m."tenantId" AND y."threadId" = m."threadId" AND y."direction" = 'INBOUND' AND (y."at", y."id") > (m."at", m."id")) AS "yesAfter"
       FROM "Message" m JOIN "Thread" t ON t."tenantId" = m."tenantId" AND t."id" = m."threadId"
      WHERE m."threadId" = $1::uuid AND m."direction" IN ('INBOUND', 'OUTBOUND') AND m."eventKey" IS NULL AND NOT ${bareYesSql('m', 't')}
      ORDER BY m."at" DESC, m."id" DESC
      LIMIT 1`,
    threadId,
  )
  return row ?? null
}
