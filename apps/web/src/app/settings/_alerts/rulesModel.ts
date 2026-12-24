/** Settings › Alerts: how a rule reads and what a person types. Pure. */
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
const metricOf = (value: string) => METRICS.find((m) => m.value === value) ?? { value, label: value, unit: '' }
export const numberWords = (metric: string, value: number | null): string => { if (value === null) return 'Not known'; const m = metricOf(metric); return m.share ? `${+(value * 100).toFixed(2)} %` : `${Math.round(value).toLocaleString('en-GB')}${m.unit ? ` ${m.unit}` : ''}` }
/** "Calls that fail: more than 5 %, looked at over 15 minutes, only eBay". */
export const ruleWords = (r: Pick<AlertRule, 'metric' | 'operator' | 'threshold' | 'windowMinutes' | 'channel'>): string =>
  `${metricOf(r.metric).label}: ${OPERATORS.find((o) => o.value === r.operator)?.label ?? r.operator} ${numberWords(r.metric, r.threshold)}, over ${r.windowMinutes} minutes${r.channel ? `, only ${CHANNEL[r.channel] ?? r.channel}` : ''}`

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
  if (f.threshold.trim() === '' || !Number.isFinite(Number(f.threshold))) return 'Type a number'
  if (!Number.isInteger(Number(f.minutes)) || Number(f.minutes) < 1) return 'Type the minutes'
  const mails = f.ways.mail.split(/[,\s]+/).filter(Boolean)
  if (mails.some((m) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m))) return 'One mail address is not complete'
  if ([f.ways.slack, f.ways.webhook].some((u) => u.trim() && !/^https:\/\//.test(u.trim()))) return 'An address starts with https://'
  return null
}
export const bodyOf = (f: RuleForm) => ({ name: f.name.trim(), metric: f.metric, operator: f.operator, threshold: metricOf(f.metric).share ? Number(f.threshold) / 100 : Number(f.threshold), windowMinutes: Number(f.minutes), channel: f.channel || null, notificationChannels: channelsOf(f.ways) })
