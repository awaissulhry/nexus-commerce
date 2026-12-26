/**
 * Saving a rule: the rule itself, then its mode. Nothing here changes a bid, a budget or a campaign.
 *
 *   0. A mode that goes DOWN is sent first: the new content of a rule on Auto must not work alone while its mode is refused or
 *      its answer is lost. Then nothing else is sent, and the notice says so.
 *   1. POST (new) or PATCH (change) /advertising/automation-rules. A new rule is born off.
 *   2. The mode, only when it is another one and goes up: PATCH /advertising/autonomy/rules/:id, or for a harvest rule its own route,
 *      which also puts the mark the harvest needs to run alone. The server refuses Auto until its checks are passed.
 *
 * When the mode is refused the rule is saved all the same: the notice says so with the server's own sentence, and the next
 * press changes THAT rule (`id`), never makes a second one.
 */
import { refusalFrom, saveFailed } from '../_shared/ruleBuilderSave'
import { LEVEL_OF, MODE_WORD, MODES, modeToSend, type Mode } from './mode'
import type { RuleKind } from './kinds'
import { isLost, LOST_TEXT, lostTitle } from '../../_shared/lostWords'

export type Send = (method: 'POST' | 'PATCH', path: string, body: unknown) => Promise<{ ok: boolean; status: number; body: unknown }>
export type NoticeKind = 'refused' | 'off' | 'mode' | 'noAnswer' | 'modeNoAnswer'
export interface SaveNotice { kind: NoticeKind; title: string; text: string; problems: string[] }
export interface SaveOutcome { id: string | null; /** The mode it has now, when that is known. */ mode: Mode | null; notice: SaveNotice | null; /** The rule was written (also when its mode was refused). */ saved: boolean }

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const refused = (status: number, body: unknown) => { const r = refusalFrom(status, body); return { text: upper(r.sentence), problems: r.problems } }
/** A sentence of the server, when it gave one: a bare code is none. */
const saidBy = (body: unknown): string | null => { const b = (body ?? {}) as { message?: unknown; error?: unknown }; return [b.message, b.error].find((v): v is string => typeof v === 'string' && /\s/.test(v.trim()))?.trim() ?? null }
/** The server broke and gave no reason: that is no "no", the write may stand there. */
const broke = (r: { status: number; body: unknown }) => isLost(r) && !(saidBy(r.body) && saidBy(r.body) !== 'Internal Server Error')
const COUNT = ['no', 'one thing', '2 things', '3 things']

export async function sendMode(send: Send, kind: RuleKind, id: string, mode: Mode, was: Mode | null): Promise<SaveNotice | null> {
  const noAnswer: SaveNotice = { kind: 'modeNoAnswer', title: was ? 'Your changes are saved, but the mode may be the old one' : 'The rule is saved, but it may still be off', text: 'No answer came back when the mode was set. Your list shows the mode the rule has.', problems: [] }
  let r: Awaited<ReturnType<Send>>
  try {
    r = kind === 'keyword-harvesting' ? await send('POST', 'harvest/rules/mode', { ids: [id], mode }) : await send('PATCH', `autonomy/rules/${encodeURIComponent(id)}`, { level: LEVEL_OF[mode] })
  } catch { return noAnswer }
  let body = r.body
  if (kind === 'keyword-harvesting' && r.ok) {
    const first = (body as { results?: Array<{ ok?: boolean; error?: string }> } | null)?.results?.[0]
    if (!first?.ok) body = { error: first?.error ?? 'The mode was not changed.', message: first?.error }
  }
  if (!saveFailed(r.ok, body)) return null
  if (broke(r)) return noAnswer
  const own = saidBy(body), why = own ? ` The server says: ${upper(own)}` : ''
  return was
    ? { kind: 'mode', title: `Your changes are saved, but the mode is still ${MODE_WORD[was]}`, text: own ? upper(own) : 'The mode did not change, and the server gave no reason. Try again.', problems: [] }
    : { kind: 'off', title: 'The rule is saved, but it is still off', text: `The mode did not change. The rule does nothing until you turn it on.${why}`, problems: [] }
}

export async function saveRule(send: Send, o: { kind: RuleKind; id: string | null; body: unknown; mode: Mode; was: Mode | null }): Promise<SaveOutcome> {
  const mode = modeToSend(o.mode, o.was), down = !!o.id && !!o.was && !!mode && MODES.indexOf(mode) < MODES.indexOf(o.was)
  if (down) {
    const no = await sendMode(send, o.kind, o.id!, mode, o.was)
    if (no) return { id: o.id, mode: o.was, saved: false, notice: no.kind === 'modeNoAnswer' ? { ...no, title: 'No answer when the mode was set', text: 'Your other changes were not sent. Open the rule again and look at its mode before you save once more.' } : { ...no, kind: 'refused', title: `Nothing is saved: the rule is still on ${MODE_WORD[o.was!]}`, text: `${no.text} Your other changes were not sent.` } }
  }
  const at = down ? mode : null
  const noAnswer: SaveOutcome = { id: o.id, mode: at, saved: false, notice: { kind: 'noAnswer', title: at ? `The rule is on ${MODE_WORD[at]} now. No answer for your other changes: they may be saved` : lostTitle(), text: LOST_TEXT, problems: [] } }
  let r: Awaited<ReturnType<Send>>
  try { r = await send(o.id ? 'PATCH' : 'POST', o.id ? `automation-rules/${encodeURIComponent(o.id)}` : 'automation-rules', o.body) } catch { return noAnswer }
  if (saveFailed(r.ok, r.body)) {
    if (broke(r)) return noAnswer
    const { text, problems } = refused(r.status, r.body)
    return { id: o.id, mode: at, saved: false, notice: { kind: 'refused', title: at ? `The rule is on ${MODE_WORD[at]} now, but your other changes were not saved` : o.id ? 'Your changes were not saved' : 'The rule was not created', text: problems.length > 1 ? `The server names ${COUNT[problems.length] ?? `${problems.length} things`}:` : text, problems } }
  }
  const made = (r.body as { rule?: { id?: unknown } } | null)?.rule?.id, id = o.id ?? (made == null ? null : String(made))
  if (!id || !mode || down) return { id, mode: o.mode, saved: true, notice: null }
  const notice = await sendMode(send, o.kind, id, mode, o.was)
  return { id, mode: notice ? o.was : mode, saved: true, notice }
}
