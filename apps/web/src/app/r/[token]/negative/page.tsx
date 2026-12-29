/** The "something is wrong" link of our mail "How was it?". The token is the key. Opening it records nothing; a press does. */
import type { Metadata } from 'next'
import { NoAnswerPage } from '../NoAnswerPage'
import { answerPageOf, answerTab } from '../readAnswerPage'
import { WentWrong } from './WentWrong'

export const dynamic = 'force-dynamic'
type Props = Parameters<typeof answerPageOf>[0]
export const generateMetadata = (props: Props): Promise<Metadata> => answerTab(props, 'unhappy')

export default async function AnswerPage(props: Props) {
  const { token, lang, seller, page, down } = await answerPageOf(props)
  return page ? <WentWrong lang={lang} seller={seller} token={token} page={page} /> : <NoAnswerPage lang={lang} down={down} />
}
