/** An old address that another page took over: the old link opens the same thing there, with everything it asked for. */
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'

export type OldQuery = Promise<Record<string, string | string[] | undefined>>
/** The new address: its own part first, then what the old link asked. Pure (`movedTo.vitest.test.ts`). */
export function movedHref(to: string, asked: Record<string, string | string[] | undefined>): string {
  const [path, own = ''] = to.split('?'), query = new URLSearchParams(own)
  for (const [k, v] of Object.entries(asked)) if (v !== undefined && !query.has(k)) query.set(k, Array.isArray(v) ? v.join(',') : v)
  const text = query.toString()
  return text ? `${path}?${text}` : path!
}
/** The business comes on the request (`/w/<id>/…`), so the redirect keeps it. */
export async function movedTo(to: string, asked: OldQuery): Promise<never> {
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), movedHref(to, await asked)))
}
