/** The file of a group: the server gives it for a POST, so the shared `download` (a GET) does not fit. At most 10,000 buyers (`customer-segments.routes.ts`). */
import { failureWords, seg, UNREACHABLE, url } from '../../channels/_lib/api'
import type { Group } from './groupsModel'

/** "Good buyers.csv"; null when it is saved, else why not. */
export async function downloadGroup(group: Pick<Group, 'id' | 'name'>): Promise<string | null> {
  try {
    const response = await fetch(url(`/customers/segments/${seg(group.id)}/export`), { method: 'POST' })
    if (!response.ok) return failureWords(response.status, await response.json().catch(() => null))
    const href = URL.createObjectURL(await response.blob()), a = document.createElement('a')
    a.href = href; a.download = `${group.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'buyers'}.csv`; a.click()
    window.setTimeout(() => URL.revokeObjectURL(href), 1_000)
    return null
  } catch { return UNREACHABLE }
}
