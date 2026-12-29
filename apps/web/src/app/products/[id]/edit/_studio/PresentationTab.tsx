'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Banner, Card, EmptyState, Field, Listbox, ProgressBar } from '@/design-system/components'
import { AliasMark, Button, Skeleton, TooltipPortalProvider } from '@/design-system/primitives'
import { useSaveReporter, useStudioProduct, useStudioScope } from './contracts'
import { useChannelSheet, commitChannelRow } from './sheet/channel/useChannelSheet'
import { withRowIdentity } from './sheet/channel/rows'
import type { Theme } from '@/app/products/[id]/edit/_studio/ebay-look/DescriptionStudio/types'
import dynamic from 'next/dynamic'
import styles from '@/app/products/[id]/edit/_studio/ebay-look/Presentation/presentation.module.css'

const EbayDescriptionStudio = dynamic(() => import('@/app/products/[id]/edit/_studio/ebay-look/DescriptionStudio').then(m => m.EbayDescriptionStudio), { loading: () => <ProgressBar indeterminate ariaLabel="Opening the themes" /> })
import { fetchJson } from '@/app/products/[id]/edit/_studio/ebay-look/DescriptionStudio/fetchJson'
import { sayReason, sayWarning } from '@/app/products/[id]/edit/_studio/ebay-look/DescriptionStudio/words'
import Link from '@/lib/workspaces/Link'
import { OrderEditor } from '@/app/products/[id]/edit/_studio/ebay-look/Presentation/OrderEditor'
import { usePresentationNavigationGuard } from '@/app/products/[id]/edit/_studio/ebay-look/Presentation/usePresentationNavigationGuard'
import { PublicationReview } from '@/app/products/[id]/edit/_studio/ebay-look/Presentation/PublicationReview'
import { useSearchParams } from 'next/navigation'
import { getBackendUrl } from '@/lib/backend-url'
import { presentationListing } from '@/app/products/[id]/edit/_studio/ebay-look/Presentation/listing-selection'
import { LISTING_NOT_RECORDED, aliasMarkSpoken, aliasMarkText, aliasName, pageListingSelection } from './listingScope'

/** Product presentation consumes the same cells, write routing and version check as the sheet. */
export function PresentationTab() { return <PresentationPage mode="description" /> }
/** Restored by the Owner on 2026-09-12: use the existing alias-scoped order editor. */
export function VariationOrderTab() { return <PresentationPage mode="order" /> }

function PresentationPage({ mode }: { mode: 'description' | 'order' }) {
  const product = useStudioProduct()
  const { market, accountId, locale } = useStudioScope()
  const listing = useSearchParams().get('listing')
  return market ? <EbayPresentation key={JSON.stringify([product.id, market, accountId, locale, listing, mode])} market={market} mode={mode} /> : null
}

function EbayPresentation({ market, mode }: { market: string; mode: 'description' | 'order' }) {
  const product = useStudioProduct()
  const { registerScopeChangeGuard, accountId, accounts, locale, setListing, setTab, destination } = useStudioScope()
  const instanceId = useId()
  const search = useSearchParams()
  const selectedListing = search.get('listing')
  const reporter = useSaveReporter()
  const sheet = useChannelSheet({ productId: product.id, channel: 'EBAY', marketplace: market, accountId })
  const [editorOpen, setEditorOpen] = useState(false)
  const editorOpener = useRef<HTMLButtonElement>(null)
  const [editorPending, setEditorPending] = useState(false)
  const [orderPending, setOrderPending] = useState(false)
  const [publicationOpen, setPublicationOpen] = useState(false)
  const [publicationPending, setPublicationPending] = useState(false)
  const [themes, setThemes] = useState<Theme[]>([])
  const [preview, setPreview] = useState<{ html: string; warnings: string[]; stale: boolean; reasons: string[] } | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  usePresentationNavigationGuard(busy, async () => false)
  useEffect(() => registerScopeChangeGuard(() => {
    if (editorPending || orderPending || publicationPending || busy) { setError('Save your changes or throw them away before you go to another account, market or listing.'); return false }
    return true
  }), [editorPending, orderPending, publicationPending, busy, registerScopeChangeGuard])
  const rows = useMemo(() => sheet.data ? withRowIdentity(sheet.data.rows, sheet.data.aliases) : [], [sheet.data])
  /* The listing the studio resolved `listing=` to ('' = the main listing) names the listing's band row — also when it is a
     variation's own record of it (a variation's page stays on the variation, review 2026-10-05). While it resolves, an
     alias id or a band's record id still names its row (`presentationListing`). */
  const resolvedAlias = selectedListing && destination.status === 'ready' ? destination.data.aliasKey ?? '' : undefined
  const row = presentationListing(rows, sheet.data?.family.id, resolvedAlias === undefined ? selectedListing : resolvedAlias || null)
  const aliasKey = row?.aliasId ?? ''
  const destinationAccount = sheet.data?.scope.connectionId ?? accountId
  /* One id kind (aliases, Owner 2026-10-05): an alias is chosen by its ALIAS ID, as the studio bar's listing picker and
     the sheet's bands choose it; the main listing by THIS page's product's own record (`pageListingSelection`), so a
     variation's page stays on the variation. An old link that carries a listing record id still resolves. */
  const selectListing = (alias: string) => {
    if (busy || editorPending || orderPending || publicationPending) return
    const next = pageListingSelection(alias || null, rows, product.id)
    if (next) setListing(next)
  }
  const cell = row?.values.descriptionThemeId
  const selection = cell?.inherited ? '__inherit' : typeof cell?.value === 'string' && cell.value ? cell.value : '__inherit'
  useEffect(() => {
    if (mode !== 'description') return
    const controller = new AbortController()
    void fetchJson<{ themes: Theme[] }>(`${getBackendUrl()}/api/ebay/description-themes`, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return
      if (result.ok) setThemes(result.data.themes); else setError(result.error)
    })
    return () => controller.abort()
  }, [refresh, mode])
  // Another listing has another description: its picture is never shown for this one.
  const previewOf = row?.listing ? `${row.id}:${aliasKey}:${destinationAccount}` : ''
  useEffect(() => { setPreview(null) }, [previewOf])
  useEffect(() => {
    if (mode !== 'description' || !row?.listing || !destinationAccount) return
    const controller = new AbortController()
    setPreviewing(true)
    const params = new URLSearchParams({ productId: row.id, marketplace: market, accountId: destinationAccount, aliasKey })
    void fetchJson<{ html: string; warnings: string[]; stale: boolean; reasons: string[] }>(`${getBackendUrl()}/api/ebay/presentation-description?${params}`, {
      signal: controller.signal,
    }).then(result => {
      if (controller.signal.aborted) return
      setPreviewing(false)
      if (result.ok) setPreview(result.data); else { setPreview(null); setError(result.error) }
    })
    return () => controller.abort()
  }, [row, market, destinationAccount, aliasKey, refresh, mode])
  const assign = async (theme: string) => {
    if (!row?.listing || !cell?.editable || !destinationAccount || busy) return
    const subject = JSON.stringify(['presentation', product.id, market, accountId ?? null, locale, aliasKey, row.rowId])
    const writeId = `${subject}:${instanceId}:${Date.now()}`
    setBusy(true); setError(null); reporter.pending(writeId, subject)
    try {
      const result = await commitChannelRow({ rowId: row.rowId, row, expectedVersion: row.version,
        cells: [{ colId: 'descriptionThemeId', value: theme === '__inherit' ? null : theme, intent: theme === '__inherit' ? 'reset' : 'set' }] }, { channel: 'EBAY', marketplace: market, accountId: destinationAccount })
      if (!result.ok) throw new Error(result.reason ?? 'The theme was not saved. Try again.')
      reporter.resolved(writeId, true, undefined, subject); sheet.reload()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(message); reporter.resolved(writeId, false, message, subject)
    } finally { setBusy(false) }
  }
  if (editorOpen) return <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
    <div style={{ flex: 1, minHeight: 0 }}><EbayDescriptionStudio open embedded lockMarketplace marketplace={market} accountId={destinationAccount} aliasKey={aliasKey} allowPublish={false} onPendingChange={setEditorPending}
      sampleProductId={row?.id ?? product.id} sampleProductSku={sheet.data?.family.sku ?? product.sku} onClose={() => {
        setEditorOpen(false); setRefresh(n => n + 1); sheet.reload()
        requestAnimationFrame(() => editorOpener.current?.focus({ preventScroll: true }))
      }} /></div>
  </div>
  const selectedAlias = sheet.data?.aliases.find(a => (a.id ?? '') === aliasKey)
  /* A lone listing needs no mark (AliasMark, Owner 2026-09-05): ★ ①② are drawn only when this account and market hold
     two or more listings, so a family without aliases reads as it always did (review 2026-10-05, N2). */
  const multiListing = (sheet.data?.aliases.length ?? 0) > 1
  const accountLabel = accounts.find(a => a.id === destinationAccount)?.label ?? destinationAccount
  const pending = busy || editorPending || orderPending || publicationPending
  const pendingReason = busy ? 'Saving. Wait a moment.' : pending ? 'Save your changes or throw them away first.' : null
  // The value of the field, not the flag beside it: an empty choice follows the rule or the standard theme.
  const own = selection !== '__inherit'
  const chosen = themes.find(t => t.id === selection)
  const itemId = row?.listing?.externalListingId
  return <TooltipPortalProvider><div className={styles.page} data-scrolls-with-head="" aria-busy={sheet.loading || undefined}>
    <header className={styles.head}>
      <h2 className={styles.title}>{mode === 'description' ? 'Description themes' : 'Variation order'}</h2>
      <p>{mode === 'description' ? 'How the description of this eBay listing looks to buyers.' : 'The order in which buyers see the options of this eBay listing.'}</p>
    </header>
    {(error || sheet.error) && <Banner tone="danger" title="That did not work" action={<Button size="sm" heldReason={pendingReason} onClick={() => { setError(null); setRefresh(n => n + 1); sheet.reload() }}>Try again</Button>}>{error || sheet.error}</Banner>}
    {sheet.loading && !sheet.data && <Card padded><div className={styles.stack} role="status" aria-label="Reading the eBay listing"><Skeleton height={16} width="30%" /><Skeleton height={34} width="45%" /></div></Card>}
    {sheet.data && <Card padded>
      <div className={styles.destination}>
        {/* The studio's own names and marks (aliases, Owner 2026-10-05): ★ Main listing · ① ALT1 · ② ALT2… — marks only
            beside two or more listings. A listing this page's product holds no record of cannot be chosen (review
            2026-10-05, N3): it would open another product's record. */}
        <Field label="Listing"><Listbox ariaLabel="Listing" value={row ? aliasKey : undefined} disabled={pending || sheet.loading} onChange={selectListing}
          options={sheet.data.aliases.map(a => {
            const position = a.id ? a.position : 0
            const label = aliasName(position, a.id ? a.label : null)
            if (!multiListing) return { value: a.id ?? '', label }
            // A mark that only repeats the name ("Main listing") is hidden from screen readers: the listing is read once.
            const mark = <AliasMark position={position} />
            const recorded = !!pageListingSelection(a.id, rows, product.id)
            return { value: a.id ?? '', label, leading: aliasMarkSpoken(position, label) ? mark : <span aria-hidden="true">{mark}</span>,
              ...(recorded ? {} : { disabled: true, title: LISTING_NOT_RECORDED }) }
          })} /></Field>
        <dl className={styles.facts}>
          <div><dt>Account</dt><dd>{accountLabel}</dd></div>
          <div><dt>Market</dt><dd>{market}</dd></div>
          <div><dt>eBay item</dt><dd>{itemId ? itemId : row?.listing ? 'Not on eBay yet' : 'No listing here yet'}</dd></div>
        </dl>
      </div>
    </Card>}
    {sheet.data && !row && <EmptyState title="This listing is not here" description="This product has no such listing on this market and account. Choose another one above." />}
    {row?.listing && mode === 'order' && (product.isParent || product.parentId
      ? <OrderEditor open embedded productId={row.id} marketplace={market} accountId={destinationAccount} aliasKey={aliasKey}
          onClose={() => setTab('sheet')} onPendingChange={setOrderPending} onSaved={() => void sheet.refresh(() => true)} />
      : <Card><EmptyState title="This product has no variants" description="There is no order to choose." action={<Button onClick={() => setTab('sheet')}>Open Information</Button>} /></Card>)}
    {row?.listing && mode === 'description' && <div className={styles.descriptionLayout}>
      <div className={styles.stack}>
        <Card header="Theme" headingLevel={3}>
          <div className={styles.stack}>
            <Field label="Theme of this listing">
              <Listbox ariaLabel="Theme of this listing" value={selection} disabled={busy || sheet.loading || !cell?.editable}
                options={[{ value: '__inherit', label: 'The rule or the standard theme' }, { value: 'none', label: 'No theme, only the text' }, ...themes.filter(t => t.active || t.id === selection).map(t => ({ value: t.id, label: `${t.name}${t.isDefault ? ' (standard)' : ''}${t.active ? '' : ' (switched off)'}`, disabled: !t.active }))]}
                onChange={theme => void assign(theme)} />
            </Field>
            <p role="status">{busy ? 'Saving…' : own ? (selection === 'none' ? 'This listing shows only its text.' : `This listing has its own theme${chosen ? `: ${chosen.name}, version ${chosen.version}` : ''}.`) : 'This listing has no theme of its own.'} {!busy && 'A choice is saved at once. eBay gets it when you send it.'}</p>
            {!cell?.editable && <p>The theme of this listing cannot be changed here.</p>}
            {cell?.mapped?.supplyingRule && <p>It comes from the rule {cell.mapped.supplyingRule.name}.{' '}
              <Button asChild inline variant="link"><Link href={cell.mapped.supplyingRule.href}>Open the rule</Link></Button>
            </p>}
          </div>
        </Card>
        <Card header="Text" headingLevel={3}>
          <div className={styles.stack}>
            <p>The text itself is in Information, column Description.</p>
            <div><Button heldReason={pendingReason} onClick={() => setTab('sheet')}>Edit the text</Button></div>
          </div>
        </Card>
        <Card header="All themes" headingLevel={3}>
          <div className={styles.stack}>
            <p>Make a theme, or change one. A change is for every listing that uses the theme.</p>
            <div><Button ref={editorOpener} heldReason={pendingReason} onClick={() => setEditorOpen(true)}>Manage shared themes</Button></div>
          </div>
        </Card>
      </div>
      <Card header="What buyers see" headingLevel={3} headerAction={<Button size="sm" heldReason={previewing ? 'The preview is being drawn.' : pendingReason} onClick={() => setRefresh(n => n + 1)}>Draw again</Button>}>
        <div className={styles.stack}>
          <div className={styles.previewLine}>
            <span role="status">{previewing ? 'Drawing the preview…' : preview ? (preview.stale ? preview.reasons.map(sayReason).join(' ') : 'eBay has this description.') : ''}</span>
            <Button variant="primary" size="sm" heldReason={previewing ? 'The preview is being drawn.' : !preview ? 'There is no preview to send.' : pendingReason} onClick={() => setPublicationOpen(true)}>Review and send to eBay…</Button>
          </div>
          {multiListing && selectedAlias && <p className={styles.muted}>{aliasMarkText(selectedAlias.id ? selectedAlias.position : 0, selectedAlias.id ? selectedAlias.label : null)}</p>}
          {preview?.warnings.map(warning => <Banner key={warning} tone="warning">{sayWarning(warning)}</Banner>)}
          {/* The last picture stays while the next one is drawn: the page does not jump. */}
          {preview ? <iframe title="What buyers see on eBay" sandbox="" srcDoc={preview.html} className={styles.preview} data-old={previewing || undefined} />
            : previewing ? <div className={styles.preview} aria-hidden="true" /> : <EmptyState title="There is no preview" description="Solve the message above, then press Draw again." />}
        </div>
      </Card>
    </div>}
    {publicationOpen && row?.listing && <PublicationReview productId={row.id} marketplace={market} accountId={destinationAccount} accountLabel={accountLabel} aliasKey={aliasKey} operation="description" onClose={() => { setPublicationOpen(false); setRefresh(n => n + 1) }} onPendingChange={setPublicationPending} />}
  </div></TooltipPortalProvider>
}
