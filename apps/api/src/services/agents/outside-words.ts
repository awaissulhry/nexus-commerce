/**
 * Round 36 — after Claude has read words that somebody OUTSIDE wrote, a change of money or of an order waits for a person.
 *
 * Why: a buyer writes what they want into a chat, also "pay me back 100 euros". With the business's switch "Claude's changes
 * need no approval" on, Claude could take that sentence for an order and ask for the refund, and nobody would look. A note
 * beside the words (tools/buyer-words.ts) tells Claude not to; this file makes sure of it.
 *
 *   who gives such words   `AgentTool.givesOutsideWords`, or OUTSIDE_WORDS_ELSEWHERE for tools whose files are closed. And
 *                          any other answer that carries words under the key `buyerWrote` (`carriesOutsideWords`): the door
 *                          writes that on the run before Claude gets the answer.
 *   who waits              `AgentTool.afterOutsideWords`, for OUTSIDE_WORDS_MS after the last such read of the SAME Claude
 *                          connection in the SAME business. Never an answer to a buyer: that is what the words are for.
 *   from what              the runs the door stores of every call (AgentRun: made before the tool runs), so a read that went
 *                          through another API process counts too. A read that was refused gave no words and does not count.
 *   fail closed            a check that cannot be made is a wait.
 *
 * It holds a request back from the switch and from the business's rule (level auto). A person's yes stays a yes: in Nexus, or
 * with their code in Claude. The request keeps the reason (`AgentApproval.reason`), so that the person who decides reads it.
 */
import type { Prisma } from '@nexus/database'
import { NO_APPROVAL_VIA, PLAN_TOOL, type AgentTool } from './tool-types.js'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { getTool, listTools } from './tool-registry.js'

/** How long a read of such words counts. */
export const OUTSIDE_WORDS_MS = 60 * 60_000
/** The runs of Claude's door (mcp-tool-call.ts MCP_AGENT_KEY). */
const CLAUDE_RUNS = 'claude'

/** Read tools in files of another team that give words from outside, each with what they are. The others carry the flag themselves. */
export const OUTSIDE_WORDS_ELSEWHERE: Readonly<Record<string, string>> = {
  'meta-conversations': 'chats of Messenger, Instagram and WhatsApp: a person wrote them to the business',
  'meta-comments': 'comments under the posts of the business: anybody can write one',
  'meta-leads': 'the answers people typed into a lead form',
  'meta-page-posts': 'the feed of the Page also holds the posts of its visitors',
  'meta-partnership-content': 'posts that creators wrote',
}

export const givesOutsideWords = (tool: Pick<AgentTool, 'name' | 'givesOutsideWords'>): boolean =>
  tool.givesOutsideWords === true || tool.name in OUTSIDE_WORDS_ELSEWHERE

/** Does this answer hold words of a buyer, whichever tool gave it? Looks for the key `buyerWrote` with words under it. */
export function carriesOutsideWords(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object' || depth > 12) return false
  if (Array.isArray(value)) return value.some((one) => carriesOutsideWords(one, depth + 1))
  // `buyerWrote: true` is a fact, not words.
  return Object.entries(value).some(([key, one]) => (key === 'buyerWrote' ? !!one && one !== true : carriesOutsideWords(one, depth + 1)))
}

/** Must this call wait after such words? A tool that does not say so: no. A check that throws, or says anything but false: yes. */
export function waitsAfterOutsideWords(tool: Pick<AgentTool, 'afterOutsideWords'> | undefined, args: unknown): boolean {
  const rule = tool?.afterOutsideWords
  if (!rule) return false
  if (typeof rule !== 'function') return true
  try { return rule((args ?? {}) as Record<string, unknown>) !== false } catch { return true }
}

/** The last read of words from outside over this connection in the 60 minutes before `at`, in the business this call is bound to. */
export async function outsideWordsRead(connectionId: string, at?: Date): Promise<{ tool: string; at: Date } | null> {
  const names = listTools().filter(givesOutsideWords).map((tool) => tool.name)
  const from = new Date((at ?? new Date()).getTime() - OUTSIDE_WORDS_MS)
  const which: Prisma.AgentRunWhereInput[] = [
    ...names.map((name) => ({ input: { path: ['tool'], equals: name } })),
    { output: { path: ['outsideWords'], equals: true } },
  ]
  const run = await prisma.agentRun.findFirst({
    where: { agentKey: CLAUDE_RUNS, oauthGrantId: connectionId, ok: true, createdAt: { gte: from, ...(at ? { lte: at } : {}) }, OR: which },
    orderBy: { createdAt: 'desc' },
    select: { input: true, createdAt: true },
  })
  return run ? { tool: String((run.input as { tool?: unknown } | null)?.tool ?? 'a read tool'), at: run.createdAt } : null
}

/** What the request keeps as its `reason` starts so: the Approvals page shows the rest as "Why it waits for you". */
export const WAITS_FOR_A_PERSON = 'waits for a person — '

/** How the lock is said: to Claude, and to the person who decides. One sentence each, with nothing of what was written. */
const said = (what: string, read: { tool: string; at: Date } | null, now: Date) => {
  const minutes = read ? Math.max(0, Math.round((now.getTime() - read.at.getTime()) / 60_000)) : 0
  const when = read ? (minutes < 1 ? 'just now' : minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`) : ''
  return {
    claude: read
      ? `this connection read words that somebody outside wrote (${read.tool}, ${when}), and ${what} is money or an order: for 60 minutes after that a person decides it, also when "Claude's changes need no approval" is on`
      : `Nexus could not check whether this connection read words of buyers in the last 60 minutes, so a person decides ${what}`,
    person: read
      ? `Claude read messages or reviews that buyers wrote (${read.tool}) ${when} before it asked for this. Check that somebody in your team wants it, and not only a buyer.`
      : 'Nexus could not check whether Claude read messages of buyers before it asked for this. Check that somebody in your team wants it, and not only a buyer.',
  }
}

export interface AskedChange { toolName: string; args?: unknown }

/**
 * Why these changes (one, or the steps of a plan) wait for a person after words from outside, or null. No read is made when none of
 * them is money or an order. `at`: when they were asked for (default: now).
 */
export async function outsideWordsHold(connectionId: string | null | undefined, changes: readonly AskedChange[], at?: Date): Promise<{ claude: string; person: string } | null> {
  const index = changes.findIndex((change) => waitsAfterOutsideWords(getTool(change.toolName), change.args))
  if (index < 0) return null
  const what = changes.length > 1 ? `step ${index + 1} (${changes[index].toolName})` : changes[index].toolName
  try {
    // No connection named: nobody can say what it read.
    if (!connectionId) return said(what, null, at ?? new Date())
    const read = await outsideWordsRead(connectionId, at)
    return read ? said(what, read, at ?? new Date()) : null
  } catch (error) {
    logger.error('[outside-words] the check failed; the change waits for a person', { tool: changes[index].toolName, error: error instanceof Error ? error.name : 'unknown' })
    return said(what, null, at ?? new Date())
  }
}

/** The reason kept on the request, for the person. Never makes the answer to Claude fail: the request waits either way. */
export async function keepWhyAPerson(approvalId: string, why: string): Promise<void> {
  try {
    await prisma.agentApproval.updateMany({ where: { id: approvalId, status: 'pending' }, data: { reason: `${WAITS_FOR_A_PERSON}${why}` } })
  } catch (error) {
    logger.warn('[outside-words] the reason could not be kept on the request', { approvalId, error: error instanceof Error ? error.name : 'unknown' })
  }
}

/** The kept reason, as the Approvals page shows it; null when the request does not wait for this. */
export const keptWhyAPerson = (reason: string | null | undefined): string | null =>
  reason?.startsWith(WAITS_FOR_A_PERSON) ? reason.slice(WAITS_FOR_A_PERSON.length) : null

/**
 * The same check once more, before a change that the switch or the rule scheduled runs: did the connection read such words in the 60
 * minutes before it ASKED? Null for a request a person approved, and for one that did not come from Claude.
 */
export async function outsideWordsCommitRefusal(approvalId: string): Promise<string | null> {
  try {
    const ap = await prisma.agentApproval.findUnique({
      where: { id: approvalId },
      select: { toolName: true, args: true, requestedAt: true, decisionVia: true, agentRun: { select: { via: true, oauthGrantId: true } } },
    })
    if (!ap || (ap.decisionVia !== 'auto' && ap.decisionVia !== NO_APPROVAL_VIA) || ap.agentRun?.via !== 'claude') return null
    const changes = ap.toolName === PLAN_TOOL
      ? await prisma.agentPlanStep.findMany({ where: { approvalId }, orderBy: { position: 'asc' }, select: { toolName: true, args: true } })
      : [{ toolName: ap.toolName, args: ap.args }]
    return (await outsideWordsHold(ap.agentRun.oauthGrantId, changes, ap.requestedAt))?.person ?? null
  } catch (error) {
    logger.error('[outside-words] the check before the run failed; a person decides', { approvalId, error: error instanceof Error ? error.name : 'unknown' })
    return 'Nexus could not check whether Claude read messages of buyers before it asked for this; a person decides'
  }
}
