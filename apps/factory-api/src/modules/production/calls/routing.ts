import type { Prisma } from '@nexus/factory-db'
import { askCodesBy, FLOOR_ASK_CODES, type AskTo } from '@nexus/factory-domain/production/baskets/signals'

/**
 * owr-s5-15 (lead 14's yes, look W-19 (2); design P help window: the five needs under BOTH Designer and Team leader) — the help calls a
 * person answers as an ask: the asks that NAME them (HelpCall.askTo, the one the worker picked in the Ask window: the window's five) and
 * the asks that name nobody whose code goes to them (every call sent before the column; the locked basket's ask, always the team
 * leader's). The Prisma filter S5's readers route by: the Design desk's openDesignerAsks (./asks.ts) and the team leader's Team card
 * (../baskets/team.ts). factory-domain production/baskets/signals `askTo(code, chosen)` says the same of one call.
 */
export function asksRoutedTo(to: AskTo): Prisma.HelpCallWhereInput {
  return { OR: [{ askTo: to, type: { code: { in: [...FLOOR_ASK_CODES] } } }, { askTo: null, type: { code: { in: [...askCodesBy(to)] } } }] }
}
