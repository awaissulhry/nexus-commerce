'use client'

/**
 * Reconciliation: what Amazon and eBay hold, beside what Nexus knows. Three pages in one low band:
 *   Found on the channel   which listings are there, to which product each belongs, and the word of a person on it
 *   Pull from Amazon       the facts Amazon holds, for a product type
 *   Copy to markets        from one market to others, translated
 * New coat of 25 December 2026 (design system, light, dark, phone); every button, filter and column of the page before is here.
 */
import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Tabs, useNarrow, type TabLinkComponent } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { useAuth } from '@/lib/auth/AuthProvider'
import { TabsBand } from '../products/_tabs/TabsBand'
import { TabsPage, WithToasts } from '../products/_tabs/TabsPage'
import { CopyToMarkets } from './CopyToMarkets'
import { Found, POLL_SECONDS } from './Found'
import { PullFromAmazon } from './PullFromAmazon'
import { readAddress, writeAddress, type Address, type View } from './reconModel'
import s from './reconciliation.module.css'

const VIEWS: ReadonlyArray<{ id: View; label: string }> = [{ id: 'found', label: 'Found on the channel' }, { id: 'pull', label: 'Pull from Amazon' }, { id: 'copy', label: 'Copy to markets' }]
/** What the list tells the band: how fresh it is, and how to read it again. */
export interface Fresh { at: number | null; reading: boolean; failed: boolean; again: () => void }

function Reconciliation() {
  const params = useSearchParams(), router = useRouter(), narrow = useNarrow(), { status, has } = useAuth()
  const text = params?.toString() ?? '', at = useMemo(() => readAddress(new URLSearchParams(text)), [text])
  const [fresh, setFresh] = useState<Fresh | null>(null)
  const go = useCallback((next: Partial<Address>) => router.replace(writeAddress({ ...at, page: 1, ...next }), { scroll: false }), [router, at])
  const held = status === 'loading' ? 'Checking your access…' : has('inventory.adjust') ? null : 'You do not have the right to change stock and listings. Ask an owner.'

  const tabs = <Tabs ariaLabel="Reconciliation pages" overflow={narrow ? 'scroll' : undefined} linkAs={Link as unknown as TabLinkComponent} active={at.view} tabs={VIEWS.map(({ id, label }) => ({ id, label, href: writeAddress({ ...at, view: id, page: 1 }) }))} />
  const band = <TabsBand title="Reconciliation" tabs={tabs} status={at.view === 'found' && fresh ? <LiveNote updatedAt={fresh.at} live={false} pollSeconds={POLL_SECONDS} failed={fresh.failed} reading={fresh.reading} onRefresh={fresh.again} /> : undefined} />
  return (
    <TabsPage band={band}>
      {at.view === 'found' ? <Found at={at} go={go} held={held} onFresh={setFresh} /> : (
        <div className={s.form}>{at.view === 'pull' ? <PullFromAmazon held={held} /> : <CopyToMarkets held={held} />}</div>
      )}
    </TabsPage>
  )
}
export default function ReconciliationClient() { return <WithToasts><Reconciliation /></WithToasts> }
