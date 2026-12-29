'use client'

/** The filters of a list in the address, and a search box that asks the server when the typing rests. */
import { useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'

export function useSheetQuery() {
  const params = useSearchParams(), router = useRouter(), pathname = usePathname()
  const get = (key: string) => params.get(key) ?? ''
  const go = useCallback((next: Record<string, string>, keepPage = false) => {
    const q = new URLSearchParams(params.toString())
    if (!keepPage) q.delete('page')
    q.delete('find')
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v); else q.delete(k)
    router.replace(q.size ? `${pathname}?${q}` : pathname, { scroll: false })
  }, [params, pathname, router])
  const asked = get('q')
  const [words, setWords] = useState(asked)
  useEffect(() => { setWords(asked) }, [asked])
  useEffect(() => { if (words.trim() === asked) return; const timer = window.setTimeout(() => go({ q: words.trim() }), 300); return () => window.clearTimeout(timer) }, [words, asked, go])
  const page = Math.max(1, Math.trunc(Number(get('page'))) || 1), size = [25, 50, 100, 200].includes(Number(get('size'))) ? Number(get('size')) : 25
  return { get, go, words, setWords, page, size, onPage: (offset: number) => go({ page: String(Math.floor(offset / size) + 1) }, true), onSize: (n: number) => go({ size: n === 25 ? '' : String(n) }) }
}
