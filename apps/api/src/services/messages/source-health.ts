/**
 * Messages — is each channel alive? Pure. Red: an answer was refused and none went out since, the sign-in ended, or the last
 * read broke. Amber: silent for longer than the account normally is, or not every account of a channel is live. Etsy has a
 * lock: read only. The words always say WHEN the last message came, never "all right" alone: a mail forward that stops is
 * silent, and silence is the thing to see.
 */
import { channelName, type HealthView, type SourceKind, type Tone } from '@nexus/shared/messages'
import { durationWords } from '@nexus/shared/message-clock'

export interface HealthSource {
  id: string
  kind: SourceKind
  label: string
  isOn: boolean
  lastInAt: Date | null
  lastReadAt: Date | null
  lastReadError: string | null
  lastFailureAt: Date | null
  silentAfterHours: number
  connectionStatus: string | null
}
export const SOURCE_CHANNEL: Record<SourceKind, string> = { AMAZON_MAIL: 'AMAZON', ETSY_MAIL: 'ETSY', SHOP_MAIL: 'SHOPIFY', EBAY_API: 'EBAY', META_API: 'INSTAGRAM' }
const isMail = (kind: SourceKind) => kind.endsWith('_MAIL')

export function healthOf(source: HealthSource, now: Date): HealthView {
  const say = (tone: HealthView['tone'], words: string): HealthView => ({ id: source.id, name: source.label, tone, words, steps: [] })
  const ago = (at: Date) => `${durationWords(now.getTime() - at.getTime())} ago`
  if (!source.isOn) return say('neutral', 'Switched off')
  if (source.lastFailureAt) return say('danger', `Answer refused ${ago(source.lastFailureAt)}`)
  if (source.connectionStatus === 'needs_reauth' || source.connectionStatus === 'revoked') return say('danger', 'The sign-in ended')
  if (source.lastReadError) return say('danger', 'The last read broke')
  const what = isMail(source.kind) ? 'last mail' : 'last read'
  const at = isMail(source.kind) ? source.lastInAt : source.lastReadAt
  if (!at) return say(source.kind === 'ETSY_MAIL' ? 'locked' : 'neutral', isMail(source.kind) ? 'No mail yet' : 'Not read yet')
  if (now.getTime() - at.getTime() > source.silentAfterHours * 3_600_000) return say('warning', `Silent: ${what} ${ago(at)}`)
  return say(source.kind === 'ETSY_MAIL' ? 'locked' : 'success', source.kind === 'ETSY_MAIL' ? `Read only, ${what} ${ago(at)}` : `${what} ${ago(at)}`)
}

const WORST: (HealthView['tone'])[] = ['danger', 'warning', 'neutral', 'locked', 'info', 'success']
/** One line per channel for the page's band: the worst account of the channel speaks; "1 of 2 live" when some are not. */
export function bandHealth(sources: readonly HealthSource[], now: Date): HealthView[] {
  const byChannel = new Map<string, HealthView[]>()
  for (const source of sources) byChannel.set(SOURCE_CHANNEL[source.kind], [...(byChannel.get(SOURCE_CHANNEL[source.kind]) ?? []), healthOf(source, now)])
  return [...byChannel].map(([channel, all]) => {
    const worst = [...all].sort((a, b) => WORST.indexOf(a.tone) - WORST.indexOf(b.tone))[0]
    const good = all.filter((h) => h.tone === 'success' || h.tone === 'locked').length
    const partly = good > 0 && good < all.length && worst.tone !== 'danger'
    return { ...worst, id: channel, name: channelName(channel), ...(partly ? { tone: 'warning' as Tone, words: `${good} of ${all.length} live` } : {}) }
  })
}
