/**
 * Messages › Settings — what the page says and saves, without React. The server decides what an account can do and which
 * steps are open (`SourceView`); here it becomes one state per row, and the choices of the four cards on the right.
 */
import { DEFAULT_GOAL_HOURS } from '@nexus/shared/message-clock'
import type { MessageChannel, MessageSettingsView, SourceView, Tone } from '@nexus/shared/messages'
import { rowTime } from '../../_lib/timeWords'

// ── The accounts ────────────────────────────────────────────────────

export interface RowState { words: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'locked' }
export const openSteps = (source: SourceView): number => (source.steps ?? []).filter((step) => !step.done).length

/** One state per account, the worst first: refused, steps still open, silent, works. */
export function stateOf(source: SourceView): RowState {
  const { tone, words } = source.health
  if (!source.isOn) return { words: 'Switched off', tone: 'neutral' }
  if (tone === 'danger') return { words, tone: 'danger' }
  const open = openSteps(source)
  // A shop without WhatsApp needs nobody.
  if (source.action?.kind === 'SETUP') return { words, tone: source.kind === 'WHATSAPP_API' ? 'neutral' : 'warning' }
  if (open > 0) return { words: `${open} ${open === 1 ? 'step' : 'steps'} open`, tone: 'warning' }
  if (tone === 'success') return { words: 'Works', tone: 'success' }
  if (tone === 'locked') return { words: 'Read only', tone: 'locked' }
  return { words, tone: tone === 'warning' ? 'warning' : 'neutral' }
}

/** "5 of 7 accounts work. 2 need you." */
export function summaryOf(sources: readonly SourceView[]): string {
  const states = sources.map(stateOf)
  const works = states.filter((state) => state.tone === 'success' || state.tone === 'locked').length
  const need = states.filter((state) => state.tone === 'warning' || state.tone === 'danger').length
  return `${works} of ${sources.length} ${sources.length === 1 ? 'account works' : 'accounts work'}.${need ? ` ${need} ${need === 1 ? 'needs' : 'need'} you.` : ''}`
}

/** The steps stand open under a row while one is to do, something is wrong, or a test waits. */
export const showsSteps = (source: SourceView): boolean => source.isOn && (openSteps(source) > 0 || !!source.why || waits(source))
export const waits = (source: SourceView): boolean => !!source.testAskedAt && !source.testOkAt && !!source.address

/** "Last mail 09:05": when, on the shop's clock. The server's words stay when there is no time to show. */
export function readLine(source: SourceView, now: Date): string {
  const read = source.read
  if (!read || read.live) return read?.detail ?? ''
  const at = source.address ? source.lastInAt : ['EBAY_API', 'INSTAGRAM_API', 'MESSENGER_API'].includes(source.kind) && read.words !== 'Not yet' ? source.lastReadAt : null
  return at ? `${source.address ? 'Last mail' : 'Last read'} ${rowTime(at, now)}` : read.detail
}

/** Which accounts "Test all" asks: those with a Test that may be pressed. */
export const testable = (sources: readonly SourceView[]): SourceView[] => sources.filter((source) => source.action?.kind === 'TEST' && !source.action.held)

// ── Reply time ──────────────────────────────────────────────────────

export interface GoalRow { channel: MessageChannel; rule: string; /** The channel's own limit: a goal can only be shorter. */ limit: number | null }
export const GOAL_ROWS: readonly GoalRow[] = [
  { channel: 'AMAZON', rule: '24 h, weekend too', limit: 24 },
  { channel: 'EBAY', rule: 'No fixed rule', limit: null },
  { channel: 'ETSY', rule: '24 h, for Star Seller', limit: 24 },
  { channel: 'SHOPIFY', rule: 'Our own goal', limit: null },
  { channel: 'INSTAGRAM', rule: 'Free for 24 h', limit: 24 },
  { channel: 'MESSENGER', rule: 'Free for 24 h', limit: 24 },
  { channel: 'WHATSAPP', rule: 'Our own goal', limit: null },
]
export const goalOf = (settings: Pick<MessageSettingsView, 'goals'>, channel: MessageChannel): number => settings.goals[channel] ?? DEFAULT_GOAL_HOURS
export function goalChoices(row: GoalRow, now: number): { value: string; label: string }[] {
  const hours = [...new Set([4, 12, 20, 24, ...(row.limit === null ? [48] : []), now])].sort((a, b) => a - b)
  return hours.map((h) => ({ value: String(h), label: `${h} h` }))
}

// ── Who answers ─────────────────────────────────────────────────────

type Owners = MessageSettingsView['owners']
type OwnerTopic = Owners[number]['topic']
/** Topics one person answers together. "All other chats" stands first and always. */
export const OWNER_GROUPS = [
  { id: 'all', words: 'All other chats', topics: ['ALL'] },
  { id: 'problem', words: 'Problems and returns', topics: ['PROBLEM', 'RETURN'] },
  { id: 'invoice', words: 'Invoices', topics: ['INVOICE'] },
  { id: 'size', words: 'Sizes', topics: ['SIZE'] },
  { id: 'delivery', words: 'Delivery and address', topics: ['DELIVERY', 'ADDRESS'] },
  { id: 'cancel', words: 'Wants to cancel', topics: ['CANCEL'] },
  { id: 'question', words: 'Questions', topics: ['QUESTION'] },
] as const satisfies readonly { id: string; words: string; topics: readonly string[] }[]
export type OwnerGroup = (typeof OWNER_GROUPS)[number]

export const ownerOf = (owners: Owners, group: OwnerGroup): string | null => owners.find((owner) => (group.topics as readonly string[]).includes(owner.topic))?.userId ?? null
/** The same owners with this group given to somebody; null = to nobody. */
export function withOwner(owners: Owners, group: OwnerGroup, userId: string | null): Owners {
  const topics = group.topics as readonly string[]
  return [...owners.filter((owner) => !topics.includes(owner.topic)), ...(userId ? topics.map((topic) => ({ topic: topic as OwnerTopic, userId })) : [])]
}
export const shownGroups = (owners: Owners, added: ReadonlySet<string>): OwnerGroup[] => OWNER_GROUPS.filter((group) => group.id === 'all' || added.has(group.id) || ownerOf(owners, group) !== null)

export const KEEP_MONTHS = [6, 12, 24, 36] as const
export const keepChoices = (now: number) => [...new Set([...KEEP_MONTHS, now])].sort((a, b) => a - b).map((months) => ({ value: String(months), label: `${months} months` }))

/** A sentence for a screen reader and for the toast after a test. */
export const testWords = (source: SourceView): { words: string; tone: Tone } =>
  source.address ? { words: `${source.label}: Nexus waits for the next mail. It says so here when it comes.`, tone: 'info' } : { words: `${source.label}: it answers. Nothing was written there.`, tone: 'success' }
