'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { termOfAddress } from '../../../list-frame/filters/model'

/** N33 — the filter bar's term of an admin list read whole: in the address (`?f=`), beside the page's other terms, so it can be shared. */
export function useBarTerm(name = 'f'): { f: string; onBar: (f: string) => void } {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  return {
    f: termOfAddress(params, name),
    onBar: (f) => {
      const query = new URLSearchParams(params?.toString() ?? '')
      if (f) query.set(name, f)
      else query.delete(name)
      const text = query.toString()
      router.replace(text ? `${pathname}?${text}` : (pathname ?? ''), { scroll: false })
    },
  }
}
