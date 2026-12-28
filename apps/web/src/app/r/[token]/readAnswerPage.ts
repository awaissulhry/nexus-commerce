import 'server-only'
import { cache } from 'react'
import { sellerOf, type PublicSeller } from '@/lib/public-seller'
import { BUYER } from '../../_outside/buyerWords'
import { buyerLang, type Lang } from '../../_outside/languages'
import { plainToken, readAcceptLanguage, readPublic } from '../../_outside/server'
import type { AnswerPage } from './answers'

export type Read = { token: string; lang: Lang; seller: PublicSeller | null; page: AnswerPage | null; down: boolean }

/** What both pages show, their tab too (one read for both). Reading records nothing: mail programs open links by themselves. */
export const readAnswerPage = cache(async (raw: string, asked: string | undefined): Promise<Read> => {
  const token = plainToken(raw)
  const [answer, accept] = await Promise.all([readPublic<AnswerPage>(`/r/${encodeURIComponent(token)}`), readAcceptLanguage()])
  if ('body' in answer) return { token, lang: buyerLang(asked, answer.body.language, accept), seller: sellerOf(answer.body.seller), page: answer.body, down: false }
  return { token, lang: buyerLang(asked, undefined, accept), seller: null, page: null, down: answer.fail === 'down' }
})

interface Props { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string | string[] }> }
export async function answerPageOf({ params, searchParams }: Props): Promise<Read> {
  const [{ token }, { lang }] = await Promise.all([params, searchParams])
  return readAnswerPage(token, typeof lang === 'string' ? lang : undefined)
}
/** The name in the browser's tab: the language and the news of the page itself. */
export async function answerTab(props: Props, of: 'happy' | 'unhappy') {
  const { lang, page, down } = await answerPageOf(props)
  const w = BUYER[lang]
  return { title: page ? w[of].title : down ? w.down : w.linkOff, robots: { index: false, follow: false }, referrer: 'no-referrer' as const }
}
