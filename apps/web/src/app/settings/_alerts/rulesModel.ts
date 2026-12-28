/** Settings › Alerts: how a rule reads and what a person types. Pure. */
import { amountError, typedAmount } from '@/lib/typed-money'

export interface AlertRule {
  id: string; name: string; description: string | null; metric: string; operator: string; threshold: number; windowMinutes: number; channel: string | null; notificationChannels: string[]; enabled: boolean
  lastEvaluatedAt: string | null; lastValue: number | null; lastFired: boolean
}
export interface AlertEvent { id: string; ruleId: string; rule: AlertRule; value: number; status: 'TRIGGERED' | 'ACKNOWLEDGED' | 'RESOLVED'; triggeredAt: string; acknowledgedAt: string | null; resolvedAt: string | null; resolvedBy: string | null; notifications: Array<{ channel: string; ok: boolean; error?: string }> | null }

/** What is measured, in plain words. `unit` follows the number; a share is stored as 0.05 and typed as 5. */
export const METRICS: ReadonlyArray<{ value: string; label: string; unit: string; share?: true }> = [
  { value: 'errorRate', label: 'Calls that fail', unit: '%', share: true }, { value: 'latencyP95', label: 'Slow calls (5 of 100 are slower)', unit: 'ms' }, { value: 'queueDepth', label: 'Changes that wait to go out', unit: '' },
  { value: 'activeErrorGroups', label: 'Different errors to solve', unit: '' }, { value: 'staleCrons', label: 'Jobs that hang', unit: '' }, { value: 'overdueCrons', label: 'Jobs that did not start', unit: '' },
  { value: 'reviewOverdueUndelivered', label: 'Review requests that did not go out', unit: '' },
]
export const OPERATORS = [{ value: 'gt', label: 'more than' }, { value: 'gte', label: 'at least' }, { value: 'lt', label: 'less than' }, { value: 'lte', label: 'at most' }] as const
export const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
const HEALTH = 'platformHealth:'
/** A daily health check of Nexus: "platformHealth:orderSync" is the check "Order sync". Its number is 0 (right), 1 (look) or 2 (wrong). */
const healthOf = (value: string): string | null => {
  if (!value.startsWith(HEALTH)) return null
  const plain = value.slice(HEALTH.length).replace(/[-_]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}
export const metricOf = (value: string): (typeof METRICS)[number] => METRICS.find((m) => m.value === value) ?? { value, label: healthOf(value) ? `Health check “${healthOf(value)}”` : value, unit: '' }
export const numberWords = (metric: string, value: number | null): string => { if (value === null) return 'Not known'; if (healthOf(metric)) return value >= 2 ? 'wrong' : value >= 1 ? 'needs a look' : 'right'; const m = metricOf(metric); return m.share ? `${+(value * 100).toFixed(2)} %` : `${Math.round(value).toLocaleString('en-GB')}${m.unit ? ` ${m.unit}` : ''}` }
/** "Calls that fail: more than 5 %, looked at over 15 minutes, only eBay". */
export const ruleWords = (r: Pick<AlertRule, 'metric' | 'operator' | 'threshold' | 'windowMinutes' | 'channel'>): string =>
  healthOf(r.metric) ? `${metricOf(r.metric).label} is not right. Nexus looks once a day` : `${metricOf(r.metric).label}: ${OPERATORS.find((o) => o.value === r.operator)?.label ?? r.operator} ${numberWords(r.metric, r.threshold)}, over ${r.windowMinutes} minutes${r.channel ? `, only ${CHANNEL[r.channel] ?? r.channel}` : ''}`

/** Where a rule sends its message. The server's log always gets it. */
export interface Ways { mail: string; slack: string; webhook: string }
export function waysOf(channels: readonly string[]): Ways {
  const all = (prefix: string) => channels.filter((c) => c.startsWith(prefix)).map((c) => c.slice(prefix.length)).join(', ')
  return { mail: all('email:'), slack: all('slack:'), webhook: all('webhook:') }
}
export function channelsOf(w: Ways): string[] {
  const list = (prefix: string, text: string) => text.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean).map((x) => `${prefix}${x}`)
  return ['log', ...list('email:', w.mail), ...list('slack:', w.slack), ...list('webhook:', w.webhook)]
}
export const waysWords = (channels: readonly string[]): string => { const w = waysOf(channels); const parts = [w.mail && `mail to ${w.mail}`, w.slack && 'Slack', w.webhook && 'a webhook'].filter(Boolean); return parts.length ? parts.join(', ') : 'nobody gets a message: it only stands here' }

export interface RuleForm { name: string; metric: string; operator: string; threshold: string; minutes: string; channel: string; ways: Ways }
export const NEW_RULE: RuleForm = { name: '', metric: 'errorRate', operator: 'gt', threshold: '5', minutes: '15', channel: '', ways: { mail: '', slack: '', webhook: '' } }
export const formOf = (r: AlertRule): RuleForm => ({ name: r.name, metric: r.metric, operator: r.operator, threshold: String(metricOf(r.metric).share ? +(r.threshold * 100).toFixed(4) : r.threshold), minutes: String(r.windowMinutes), channel: r.channel ?? '', ways: waysOf(r.notificationChannels) })
export function whyHeld(f: RuleForm): string | null {
  if (!f.name.trim()) return 'Give the rule a name'
  if (f.threshold.trim() === '') return 'Type a number'
  const odd = amountError(f.threshold, 'Type a number')
  if (odd) return odd
  if (!Number.isInteger(Number(f.minutes)) || Number(f.minutes) < 1) return 'Type the minutes'
  const mails = f.ways.mail.split(/[,\s]+/).filter(Boolean)
  if (mails.some((m) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m))) return 'One mail address is not complete'
  // "#name" is an older rule: it goes to the Slack address of the server.
  if (f.ways.slack.trim() && !/^(https:\/\/hooks\.slack\.com\/|#)/.test(f.ways.slack.trim())) return 'A Slack address starts with https://hooks.slack.com/'
  if (f.ways.webhook.trim() && !/^https:\/\//.test(f.ways.webhook.trim())) return 'An address starts with https://'
  return null
}
/** A stored rule that nobody changed is not sent again. */
export const sameRule = (r: AlertRule, f: RuleForm): boolean => JSON.stringify(bodyOf(formOf(r))) === JSON.stringify(bodyOf(f))
/** Only what this person changed goes to the server: what somebody else changed meanwhile in the same rule stays. What is measured never changes. */
export function changesOf(r: AlertRule, f: RuleForm): Partial<ReturnType<typeof bodyOf>> {
  const was = bodyOf(formOf(r)), now = bodyOf(f)
  return Object.fromEntries((['name', 'threshold', 'windowMinutes', 'channel', 'notificationChannels'] as const).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k])).map((k) => [k, now[k]]))
}
export const bodyOf = (f: RuleForm) => ({ name: f.name.trim(), metric: f.metric, operator: f.operator, threshold: (typedAmount(f.threshold) ?? 0) / (metricOf(f.metric).share ? 100 : 1), windowMinutes: Number(f.minutes), channel: f.channel || null, notificationChannels: channelsOf(f.ways) })
