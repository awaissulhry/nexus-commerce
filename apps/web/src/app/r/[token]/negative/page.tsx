/** The "something is wrong" link of our mail "How was it?". The token is the key. Opening it records nothing; a press does. */
import type { Metadata } from 'next'
import { BUYER } from '../../../_outside/buyerWords'
import { buyerLang } from '../../../_outside/languages'
import { readAcceptLanguage } from '../../../_outside/server'
import { NoAnswerPage } from '../NoAnswerPage'
import { readAnswerPage } from '../readAnswerPage'
import { WentWrong } from './WentWrong'

export const dynamic = 'force-dynamic'
interface Props { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string | string[] }> }
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return { title: BUYER[buyerLang((await searchParams).lang, undefined, await readAcceptLanguage())].unhappy.title, robots: { index: false, follow: false }, referrer: 'no-referrer' }
}

export default async function AnswerPage({ params, searchParams }: Props) {
  const [{ token }, query] = await Promise.all([params, searchParams])
  const { lang, seller, page, down } = await readAnswerPage(decodeURIComponent(token), query.lang)
  return page ? <WentWrong lang={lang} seller={seller} token={decodeURIComponent(token)} page={page} /> : <NoAnswerPage lang={lang} down={down} />
}
