/** The makers of campaigns: `/marketing/ads/create/<maker>`, with `?market=`, `?draft=` and what a maker reads itself. */
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { MakerAt } from '../makers'
import { isMakerPath, TITLES } from '../titles'

export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ maker: string }> }
export async function generateMetadata({ params }: Props): Promise<Metadata> { const { maker } = await params; return { title: `${isMakerPath(maker) ? TITLES[maker] : 'New campaign'} | Ads` } }
export default async function Page({ params }: Props) {
  const { maker } = await params
  if (!isMakerPath(maker)) notFound()
  return <MakerAt maker={maker} />
}
