'use client'

/**
 * CX.2 — Connect tab. One card per catalogue entry (`/api/cx/channels`), so a
 * channel appears here because the API knows it, never because a constant in
 * this file says so. Unavailable channels are HELD, not disabled: the button
 * stays reachable and says why (check-silent-disabled).
 */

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
      'This sign-in has no expiry date. Reconnecting would start a 365-day clock.'
    )
  }
  if (c.connectMode === 'self_authorization') return 'Amazon does not report an expiry for this private authorization.'
  if (c.connectMode === 'token_entry') return 'Nexus renews a 60-day token before it expires; a token that does not expire needs nothing.'
  if (c.rotatesRefreshToken) return 'Sign-in renews itself on every refresh.'
  if (c.refreshTokenLifetimeSec) {
    const months = Math.round(c.refreshTokenLifetimeSec / (30 * 86_400))
    return `Sign-in lasts about ${months} months, then you reconnect.`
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
      <Banner tone="danger" title="The connector catalogue could not be loaded">
        {catalogueError}. The Connect buttons need it — reload the page or check the API.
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
          return (
            <Card
              key={c.key}
              header={c.displayName}
              description={
                envAccount
                  ? isSelfAuthorizedAmazon
                    ? 'An existing private Seller Central authorization is ready to be verified and moved into Nexus’s encrypted account store.'
                    : 'An Amazon account still uses environment credentials. Sign in with Seller Central to replace them with a revocable account grant.'
                  : isSelfAuthorizedAmazon && have.length > 0
                    ? 'This private Seller Central application is authorized for the connected company account.'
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
                <div>
                  <dt>Signs in with</dt>
                  <dd>{isSelfAuthorizedAmazon ? 'Private app authorization' : byToken ? 'Your own Meta app and a system-user token' : c.authMode.replace(/_/g, ' ')}</dd>
                </div>
                <div>
                  <dt>Permissions</dt>
                  <dd>
                    {c.permissionModel === 'application_roles' ? (
                      'Every role approved for this app by Amazon'
                    ) : byToken ? (
                      `${c.requiredScopes.join(', ')} required, ticked in Meta when the token is generated`
                    ) : c.requiredScopes.length > 0 ? (
                      <>
                        {c.requiredScopes.length} requested
                        {c.reviewGatedScopes.length > 0 ? c.key === 'SHOPIFY' ? ` + up to ${c.reviewGatedScopes.length} approval-only` : ` · ${c.reviewGatedScopes.length} need channel review` : ''}
                      </>
                    ) : (
                      // SP-API grants roles at app registration, not OAuth scopes:
                      // "0 requested" read as a defect rather than as "not scope-based".
                      'Set by the app’s roles at the channel, not by scopes'
                    )}
                  </dd>
                </div>
                {lifetimeLine(c, adsItems) && (
                  <div>
                    <dt>Renewal</dt>
                    <dd>{lifetimeLine(c, adsItems)}</dd>
                  </div>
                )}
                {c.apiVersion && (
                  <div>
                    <dt>API version</dt>
                    <dd>{c.apiVersion}</dd>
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
                  {busy
                    ? 'Opening sign-in…'
                    : metaTarget
                      ? 'Replace credentials'
                    : envAccount
                      ? isSelfAuthorizedAmazon
                        ? 'Import Seller Central authorization'
                        : 'Sign in with Amazon Seller Central'
                    : have.length > 0 && !held
                      ? `Connect another ${c.displayName} account`
                      : `Connect ${c.displayName}`}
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
                    ? 'Amazon registered this as a private app for personal use. Additional seller accounts must be self-authorized in the Solution Provider Portal.'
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
