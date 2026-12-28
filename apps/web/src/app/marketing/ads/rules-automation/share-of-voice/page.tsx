/** Share of voice is a part of the page Rank & share: every old address opens what it opened, there. */
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'
import { makerHref } from '../_maker/kinds'
import { fromShareOfVoice } from '../keyword-tracker/address'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) { const one = Array.isArray(v) ? v[0] : v; if (one !== undefined) q.set(k, one) }
  // An old link that makes or changes a rule of this page goes on to the rule maker.
  const to = q.get('ruleId') || q.get('builder') === 'new' ? makerHref('sov', { ruleId: q.get('ruleId'), market: q.get('market') }) : `/marketing/ads/rules-automation/keyword-tracker?${fromShareOfVoice(q.toString())}`
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), to))
}
