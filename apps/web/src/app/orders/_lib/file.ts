/** Reads a file of Orders and saves it. A plain link would not say which business it is for. */
import { getBackendUrl } from '@/lib/backend-url'
import { failureWords, UNREACHABLE } from '../../messages/_lib/api'

export async function saveOrdersFile(path: string, name: string): Promise<{ problem: string | null; rows: number | null; /** More orders than one file holds. */ cut: boolean }> {
  try {
    const response = await fetch(`${getBackendUrl()}/api${path}`, { cache: 'no-store' })
    if (!response.ok) return { problem: failureWords(response.status, await response.json().catch(() => null)), rows: null, cut: false }
    const own = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1]
    const href = URL.createObjectURL(await response.blob())
    const link = document.createElement('a')
    link.href = href
    link.download = own ?? name
    link.click()
    setTimeout(() => URL.revokeObjectURL(href), 10_000)
    const rows = Number(response.headers.get('x-orders-rows') ?? NaN)
    return { problem: null, rows: Number.isFinite(rows) ? rows : null, cut: response.headers.get('x-orders-cut') === '1' }
  } catch { return { problem: UNREACHABLE, rows: null, cut: false } }
}
