'use client'

/**
 * How the lists of rules and the maker find each other.
 *
 *   OpenMaker      an old address of a list (`?builder=new`, `?ruleId=<id>`) goes on to the maker. It takes the place of
 *                  the old address in the history, so Back goes to the page before it.
 *   useSavedRule   after a save the maker opens the rule in its list (`?rule=<id>&saved=made`): the list says so once.
 */
import { useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { RULE_KINDS } from '@nexus/shared/ads-rule-maker'
import { Banner } from '@/design-system/components'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { makerHref } from './kinds'

/** The maker's address for a stored type name; null for a type that has a page of its own (a schedule, an hourly plan). */
export const makerFor = (slug: string, q: Parameters<typeof makerHref>[1] = {}): string | null => { const kind = RULE_KINDS.find((k) => k === slug); return kind ? makerHref(kind, q) : null }

export function OpenMaker({ slug, ruleId, initialMarket }: { slug: string; ruleId?: string | null; initialMarket?: string }) {
  const router = useRouter(), href = makerFor(slug, { ruleId, market: initialMarket })
  useEffect(() => { if (href) router.replace(href) }, [href, router])
  return null
}

export type SavedKind = 'created' | 'updated'
/** Calls `on` once with the rule that was just saved, and takes the word out of the address: a refresh says nothing. */
export function useSavedRule(on: (id: string, kind: SavedKind) => void): void {
  const params = useSearchParams(), router = useRouter(), path = usePathname(), call = useRef(on)
  call.current = on
  const id = params.get('rule'), saved = params.get('saved')
  useEffect(() => {
    if (!saved) return
    const rest = new URLSearchParams(window.location.search)
    rest.delete('saved')
    router.replace(`${path}${rest.size ? `?${rest}` : ''}`, { scroll: false })
    if (id) call.current(id, saved === 'made' ? 'created' : 'updated')
  }, [saved, id, path, router])
}

/** For a list that has no page of its own for a rule: one line over it. */
export function SavedLine({ saved, name, onClose }: { saved: SavedKind; name: string | null; onClose: () => void }) {
  return <Banner tone="success" title={saved === 'created' ? 'The rule is made' : 'Your changes are saved'} onDismiss={onClose}>{name ? `“${name}” is in this list. ` : ''}Nothing changed at Amazon because of this.</Banner>
}
