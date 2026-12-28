/**
 * "Take back" always goes. An old value that is past a limit of the person's own now (a highest bid that was set since) is asked about once: "It was
 * €1.42 before, over your highest bid, €0.70. Put it back all the same?". For one change and for many: the count stands in the question. The server
 * wrote nothing of it until then; the same undo with the yes puts back exactly the value that stood there (`undo-own-limits.ts` of the API).
 *
 * Every way back of the ads pages is sent through here, also the old values that the Ad Manager writes again itself (`askedBack.vitest.test.ts` looks at that).
 */
import { askBackAnyway, readNeedsConfirmation, type OwnLimitLine } from './sendAnyway'
import { plainWords } from './serverWords'

export interface BackAnswer { status: number; body: unknown; /** How many went already, when one answer is about many. */ went?: number }
/** What stands in the body of an undo besides its own: nothing, or the yes. */
export type BackYes = Partial<{ confirmOwnLimits: true }>
const waitsOf = (a: BackAnswer): { limits: OwnLimitLine[]; changes: number; currency: string | null } | null => {
  const limits = readNeedsConfirmation(a.status, a.body), said = (a.body as { needsConfirmation?: { changes?: unknown; currency?: unknown } } | null)?.needsConfirmation
  return limits?.length ? { limits, changes: Math.max(1, Number(said?.changes) || 1), currency: typeof said?.currency === 'string' ? said.currency : null } : null
}

/** Many ways back of one press: all are sent, then one question for the ones that wait for a yes. A no leaves them as they are, with the reason of the server. `inTurn`: one after the other; `step`: after each. */
export async function askedBacks<K, A extends BackAnswer>(keys: readonly K[], send: (key: K, yes: BackYes) => Promise<A>, { inTurn = false, step }: { inTurn?: boolean; step?: () => void } = {}): Promise<Map<K, A>> {
  const out = new Map<K, A>(), round = async (some: readonly K[], yes: BackYes) => { const one = async (k: K) => { out.set(k, await send(k, yes)) }; if (inTurn) for (const k of some) { await one(k); if (!yes.confirmOwnLimits) step?.() } else await Promise.all(some.map(one)) }
  await round(keys, {})
  const waits = [...out].flatMap(([key, a]) => { const w = waitsOf(a); return w ? [{ key, ...w }] : [] })
  if (!waits.length) return out
  const money = new Set(waits.map((w) => w.currency)), went = [...out.values()].reduce((n, a) => n + (a.went ?? (a.status >= 200 && a.status < 300 ? 1 : 0)), 0)
  if (await askBackAnyway(waits.flatMap((w) => w.limits), waits.reduce((n, w) => n + w.changes, 0), money.size === 1 ? [...money][0]! : null, went)) await round(waits.map((w) => w.key), { confirmOwnLimits: true })
  return out
}
/** One way back. */
export const askedBack = async <A extends BackAnswer>(send: (yes: BackYes) => Promise<A>): Promise<A> => (await askedBacks([0], (_, yes) => send(yes))).get(0)!

/** What the question says. One value with one limit is one sentence; else a line for each limit. Pure. */
export function wasBefore(limits: readonly OwnLimitLine[], changes: number, currency: string | null): { says: string; lines: string[] } {
  const words = [...new Set(limits.map((l) => plainWords(l.reason, { currency }) || 'It is past a limit you set'))], one = changes === 1 && words.length === 1 ? /^(.+?) is (over|under) (.+)$/.exec(words[0]!) : null
  return one ? { says: `It was ${one[1]} before, ${one[2]} ${one[3]}.`, lines: [] } : { says: changes === 1 ? 'The value of before goes past a limit you set yourself:' : `${changes} values of before go past limits you set yourself:`, lines: words }
}
