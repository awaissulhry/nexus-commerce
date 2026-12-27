/** The two presses of the pages behind our mail "How was it?", and what both pages read. */
import { getBackendUrl } from '@/lib/backend-url'
import type { PageGoods } from '../../_outside/Goods'
import type { Lang } from '../../_outside/languages'
import type { Reason, Wish } from '../../_outside/buyerWords'

/** `GET /api/r/<token>`: the same for the happy and the unhappy page, also the link to a public review. */
export interface AnswerPage {
  language: string
  seller?: unknown
  goods: PageGoods[]
  reviewUrl: string | null
  channelAsks: 'AMAZON' | 'EBAY' | null
  photos: number
  test: boolean
}
export const CHANNEL: Record<'AMAZON' | 'EBAY', string> = { AMAZON: 'Amazon', EBAY: 'eBay' }
const url = (token: string, what: 'positive' | 'negative') => `${getBackendUrl()}/api/r/${encodeURIComponent(token)}/${what}`

/** Only a press says "all is well": opening the page records nothing. It may travel while the page is already leaving. */
export const sayHappy = (token: string): Promise<boolean> => fetch(url(token, 'positive'), { method: 'POST', keepalive: true }).then((r) => r.ok).catch(() => false)

export interface Unhappy { reason: Reason; wish: Wish | null; words: string; language: Lang; photos: readonly File[]; pressId: string }
/** One press, one answer: the same `pressId` twice is the same message. */
export async function sayUnhappy(token: string, answer: Unhappy): Promise<'ok' | 'big' | 'failed'> {
  const fields = { reason: answer.reason, ...(answer.wish ? { wish: answer.wish } : {}), feedback: answer.words, language: answer.language, pressId: answer.pressId }
  let body: BodyInit = JSON.stringify(fields)
  let headers: HeadersInit | undefined = { 'Content-Type': 'application/json' }
  if (answer.photos.length) {
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) form.append(name, value)
    for (const photo of answer.photos) form.append('photos', photo, photo.name)
    body = form; headers = undefined
  }
  try {
    const done = await fetch(url(token, 'negative'), { method: 'POST', headers, body })
    return done.ok ? 'ok' : done.status === 413 ? 'big' : 'failed'
  } catch { return 'failed' }
}
