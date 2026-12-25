'use client'

/**
 * CX.2 — Connect tab. One card per catalogue entry (`/api/cx/channels`), so a
 * channel appears here because the API knows it, never because a constant in
 * this file says so. Unavailable channels are HELD, not disabled: the button
 * stays reachable and says why (check-silent-disabled).
 */

import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { Card, Banner, Listbox } from '@/design-system/components'
import { Button, Tag, Pill, Skeleton } from '@/design-system/primitives'
import { type AccountRow, type AdsConnection, type CatalogueChannel } from './channels-data'
import { getBackendUrl } from '@/lib/backend-url'
import { accountDisplayName } from '@/design-system/lib'
import type { GoogleAccount } from '@/lib/google-ads/contract'
import type { MetaConnection } from '@/lib/meta-ads/contract'
import { GOOGLE_KEY, googleChips, needsChoice } from './google-selection'
import { META_KEY, metaChips, needsMetaChoice } from './meta-selection'

const ORDER = ['AMAZON_SP', 'AMAZON_ADS', 'EBAY', 'SHOPIFY', 'ETSY', GOOGLE_KEY, META_KEY]

/**
 * P4.5g — the catalogue's `refreshTokenLifetimeSec` is what the channel spec DECLARES,
 * not what this grant has. For Amazon Ads it declared 365 days and the card read
 * "Sign-in lasts about 12 months, then you reconnect." — false for a grant given
 * before Amazon's 2026-07-30 rule, which has no expiry at all.
 *
 * So when the connections themselves report an expiry provenance, that wins: the
 * account's own answer beats the catalogue's default.
 */
function lifetimeLine(c: CatalogueChannel, connections: AdsConnection[] = []): string | null {
  const noExpiry = connections.length > 0 && connections.every((i) => i.tokenExpiryStatus === 'no_expiry')
  if (noExpiry) {
    return (
      connections[0].tokenExpiryNote ??
      'It has no last day. A new sign-in would last 365 days.'
    )
  }
  if (c.connectMode === 'self_authorization') return 'Amazon does not say when it ends.'
  if (c.connectMode === 'token_entry') return 'Nexus renews a key of 60 days before it ends. A key without a last day needs nothing.'
  if (c.rotatesRefreshToken) return 'It renews itself.'
  if (c.refreshTokenLifetimeSec) {
    const months = Math.round(c.refreshTokenLifetimeSec / (30 * 86_400))
    return `About ${months} months, then you sign in again.`
  }
  return null
}

export interface ConnectTabProps {
  catalogue: CatalogueChannel[] | null
  catalogueError: string | null
  accounts: AccountRow[]
  ads: { items: AdsConnection[]; adsMode: string } | null
  connecting: string | null
  onStart: (channelKey: string, opts: { intent: 'connect' | 'reconnect'; targetConnectionId?: string; region?: string | null; url?: string }) => void
  /** Google Ads step 1a — the accounts chosen per Google sign-in (C1); null while loading or unavailable. */
  google?: { items: GoogleAccount[] } | null
  /** Opens "Choose Google accounts" for one Google sign-in. */
  onChooseGoogle?: (account: GoogleAccount) => void
  /** Meta ads step 1 — this business's Meta connections (token health, chosen assets); null while loading or unavailable. */
  meta?: { items: MetaConnection[] } | null
  /** Opens "Choose Meta assets" for one Meta connection. */
  onChooseMeta?: (connection: MetaConnection) => void
}

export function ConnectTab({ catalogue, catalogueError, accounts, ads, connecting, onStart, google, onChooseGoogle, meta, onChooseMeta }: ConnectTabProps) {
  const [region, setRegion] = useState<Record<string, string>>({})
  const [reasonShown, setReasonShown] = useState<string | null>(null)

  if (catalogueError) {
    return (
      <Banner tone="danger" title="The list of channels could not be read">
        {catalogueError}. Read the page again.
      </Banner>
    )
  }
  if (!catalogue) {
    return (
      <div style={{ display: 'grid', gap: 'var(--nds-space-12)', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))' }}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={168} />
        ))}
      </div>
    )
  }

  // CX.3a — Amazon Ads is a catalogue channel like the rest now; its profiles render
  // inside its own card rather than in a second card that disagreed with the first.
  const sorted = [...catalogue].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key))
  const connectedFor = (channelType: string) => accounts.filter((a) => a.channel === channelType)

  return (
    // One column as wide as the page, never as wide as the widest card's content: a clipped chip or e-mail keeps its
    // full width as its min-content, and an `auto` column grew to it (the cards ran past a phone's edge, 390 px).
    <div style={{ display: 'grid', gap: 'var(--nds-space-12)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div style={{ display: 'grid', gap: 'var(--nds-space-12)', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))' }}>
        {sorted.map((c) => {
          const isAds = c.key === 'AMAZON_ADS'
          const googleItems = c.key === GOOGLE_KEY ? (google?.items ?? []) : []
          const googleToChoose = googleItems.find(needsChoice)
          // Meta: no popup — the button opens "Connect Meta" (or "Replace credentials" for the connection it has).
          const byToken = c.connectMode === 'token_entry'
          const metaItems = c.key === META_KEY ? (meta?.items ?? []) : []
          const metaToChoose = metaItems.find(needsMetaChoice)
          const metaTarget = byToken ? metaItems[0] : undefined
          const isSelfAuthorizedAmazon = c.key === 'AMAZON_SP' && c.connectMode === 'self_authorization'
          const adsItems = isAds ? (ads?.items ?? []) : []
          const have = connectedFor(c.channelType)
          const envAccount = c.key === 'AMAZON_SP' ? have.find((account) => account.managedBy === 'env') : undefined
          const chosenRegion = region[c.key] ?? c.defaultRegion ?? c.regions[0]?.key ?? null
          const held = !c.available || (isSelfAuthorizedAmazon && !envAccount)
          const busy = connecting === c.key
          const names = have.map((a) => a.label).join(', ')
          const verb = metaTarget ? 'Replace credentials'
            : envAccount ? isSelfAuthorizedAmazon ? 'Take over the Amazon key' : 'Sign in with Amazon Seller Central'
              : have.length > 0 && !held ? `Connect another ${c.displayName} account` : `Connect ${c.displayName}`
          return (
            <Card
              key={c.key}
              header={c.displayName}
              description={
                envAccount
                  ? isSelfAuthorizedAmazon
                    ? 'Your private app at Amazon is ready. Take it over here, then Nexus keeps the key safe.'
                    : 'An Amazon account still uses an old key. Sign in at Seller Central once, then the old key is not needed any more.'
                  : isSelfAuthorizedAmazon && have.length > 0
                    ? 'Your private app at Amazon works for the connected account.'
                  : have.length > 0
                  ? (
                    <>
                      {`${have.length} account${have.length === 1 ? '' : 's'} connected`}
                      <span className="nds-connect-ident" title={names}>{names}</span>
                    </>
                  )
                  : 'No account connected yet.'
              }
              headerAction={
                have.length > 0 ? (
                  <Pill tone="success" dot size="sm">
                    {have.length} connected
                  </Pill>
                ) : held ? (
                  <Pill tone="neutral" size="sm">
                    Not yet
                  </Pill>
                ) : (
                  <Pill tone="info" size="sm">
                    Ready
                  </Pill>
                )
              }
            >
              <dl className="nds-connect-facts">
                {/* The window says it above for all the others: the channel opens its own window. */}
                {(isSelfAuthorizedAmazon || byToken) && <div>
                  <dt>How</dt>
                  <dd>{isSelfAuthorizedAmazon ? 'With your own private app at Amazon' : 'With your own app at Meta and its key'}</dd>
                </div>}
                <div>
                  <dt>What it may do</dt>
                  <dd>
                    {c.permissionModel === 'application_roles' ? (
                      'What Amazon allowed for this app'
                    ) : byToken ? (
                      `You tick in Meta, when you make the key: ${c.requiredScopes.join(', ')}`
                    ) : c.requiredScopes.length > 0 ? (
                      <>
                        Nexus asks for {c.requiredScopes.length} rights
                        {c.reviewGatedScopes.length > 0 ? c.key === 'SHOPIFY' ? `, and for ${c.reviewGatedScopes.length} more that Shopify must allow first` : `. ${c.reviewGatedScopes.length} of them the channel must allow first` : ''}
                      </>
                    ) : (
                      // SP-API grants roles at app registration, not OAuth scopes:
                      // "0 requested" read as a defect rather than as "not scope-based".
                      'What the channel allowed for this app'
                    )}
                  </dd>
                </div>
                {lifetimeLine(c, adsItems) && (
                  <div>
                    <dt>How long</dt>
                    <dd>{lifetimeLine(c, adsItems)}</dd>
                  </div>
                )}
              </dl>

              {isAds && adsItems.length > 0 && (
                <div className="nds-connect-chips">
                  {adsItems.map((i) => (
                    <Tag key={i.id} tone={i.tokenExpiryStatus === 'expired' ? 'danger' : i.mode === 'live' || i.mode === 'production' ? 'success' : 'neutral'}>
                      {accountDisplayName({ channel: 'AMAZON_ADS', label: i.accountLabel ?? '' })} · {i.marketplace} · {i.mode}
                    </Tag>
                  ))}
                </div>
              )}

              {googleItems.length > 0 && (
                <div className="nds-connect-chips">
                  {googleItems.flatMap((item) => googleChips(item).map((chip) => (
                    <Tag key={`${item.connectionId}:${chip.text}`} tone={chip.tone} title={chip.text} truncate>{chip.text}</Tag>
                  )))}
                </div>
              )}

              {metaItems.length > 0 && (
                <div className="nds-connect-chips">
                  {metaItems.flatMap((item) => metaChips(item).map((chip) => (
                    <Tag key={`${item.connectionId}:${chip.text}`} tone={chip.tone} title={chip.text} truncate>{chip.text}</Tag>
                  )))}
                </div>
              )}

              {c.regions.length > 1 && (
                <div className="nds-connect-region">
                  <span id={`region-${c.key}`}>Region</span>
                  <Listbox
                    size="sm"
                    ariaLabel={`${c.displayName} region`}
                    options={c.regions.map((r) => ({ value: r.key, label: r.label }))}
                    value={chosenRegion ?? undefined}
                    onChange={(v) => setRegion((s) => ({ ...s, [c.key]: v }))}
                    width={220}
                  />
                </div>
              )}

              <div className="nds-connect-actions">
                <Button
                  variant="primary"
                  size="sm"
                  aria-disabled={held || busy || undefined}
                  aria-describedby={held && reasonShown === c.key ? `held-${c.key}` : undefined}
                  onClick={() => {
                    if (busy) return
                    if (held) {
                      setReasonShown((s) => (s === c.key ? null : c.key))
                      return
                    }
                    onStart(c.key, {
                      intent: envAccount || metaTarget ? 'reconnect' : 'connect',
                      targetConnectionId: envAccount?.id ?? metaTarget?.connectionId,
                      region: chosenRegion,
                      // Amazon Ads signs in through its own live route until the Ads
                      // console's allowed return URL is re-pointed at the shared
                      // callback — that is a setting only the Owner can change.
                      url: isAds ? `${getBackendUrl()}/api/amazon-ads/auth/connect` : undefined,
                    })
                  }}
                >
                  <SteadyWords now={busy ? 'Opening sign-in…' : verb} all={['Opening sign-in…', verb]} />
                </Button>
                {googleToChoose && onChooseGoogle && (
                  <Button variant="secondary" size="sm" onClick={() => onChooseGoogle(googleToChoose)}>Choose accounts</Button>
                )}
                {metaToChoose && onChooseMeta && (
                  <Button variant="secondary" size="sm" onClick={() => onChooseMeta(metaToChoose)}>Choose assets</Button>
                )}
                {have.length > 0 && (
                  <Button asChild variant="secondary" size="sm">
                    <Link href={`/channels?type=${c.channelType.toLowerCase()}&part=connection`}>Details</Link>
                  </Button>
                )}
              </div>
              {held && reasonShown === c.key && (
                <p id={`held-${c.key}`} className="nds-connect-reason" role="status">
                  {isSelfAuthorizedAmazon
                    ? 'This is your own private app at Amazon. Another seller account must be allowed in the Solution Provider Portal of Amazon.'
                    : 'This channel cannot be connected yet.'}
                </p>
              )}
            </Card>
          )
        })}

      </div>

      <Card header="About channel connections">
        <ul className="nds-connect-about">
          <li>Public channel connections open the channel’s own sign-in in a popup; Nexus never sees your password. Amazon private apps import the company authorization created in the Solution Provider Portal.</li>
          <li>Meta connects with your business’s own Meta app and a system-user token, typed in here once. Meta checks the token before Nexus saves it, encrypted; the secret and the token are never shown again.</li>
          <li>OAuth permissions are recorded at consent. Amazon Seller access follows the roles Amazon approved on the Nexus SP-API application, so Seller Central grants every eligible app role in one sign-in.</li>
          <li>Every connected account is checked with a real call every 15 minutes (heartbeat). Access tokens are refreshed before they expire; you are told 30, 7 and 1 days before a sign-in itself runs out.</li>
          <li>Disconnect removes the stored credentials, revokes at the channel when its API supports that, and keeps the account’s history in the ledger.</li>
        </ul>
      </Card>
    </div>
  )
}
