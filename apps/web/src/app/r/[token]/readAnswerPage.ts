import 'server-only'
import { sellerOf, type PublicSeller } from '@/lib/public-seller'
import { buyerLang, type Lang } from '../../_outside/languages'
import { readAcceptLanguage, readPublic } from '../../_outside/server'
import type { AnswerPage } from './answers'

export type Read = { lang: Lang; seller: PublicSeller | null; page: AnswerPage | null; down: boolean }

/** What both pages show. Reading records nothing: mail programs open links by themselves. */
export async function readAnswerPage(token: string, asked: unknown): Promise<Read> {
  const [answer, accept] = await Promise.all([readPublic<AnswerPage>(`/r/${encodeURIComponent(token)}`), readAcceptLanguage()])
  if ('body' in answer) return { lang: buyerLang(asked, answer.body.language, accept), seller: sellerOf(answer.body.seller), page: answer.body, down: false }
  return { lang: buyerLang(asked, undefined, accept), seller: null, page: null, down: answer.fail === 'down' }
}
