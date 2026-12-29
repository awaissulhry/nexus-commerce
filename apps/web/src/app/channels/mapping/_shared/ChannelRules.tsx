'use client'

/** Two things about the channel's own rules: read them again (which fields it asks for), and see the message that would go out for one product. */
import { useEffect, useState } from 'react'
import { DownloadCloud, FileCode2 } from 'lucide-react'
import { Banner, Field, Modal, useToast } from '@/design-system/components'
import { Button, Input, Skeleton, Tag } from '@/design-system/primitives'
import { get, seg, send } from '../../_lib/api'
import { channelsHref } from '../../_lib/channelsRoutes'
import Link from '@/lib/workspaces/Link'
import styles from '../mapping.module.css'

interface Preview { payload: Record<string, unknown>; missingRequired: string[] }
const NAME: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }

export function ChannelRules({ channel, market, category, product, onRead }: { channel: string; market: string; category: string | null; product: { productId: string; sku: string } | null; onRead: () => void }) {
  const { toast } = useToast()
  const [asking, setAsking] = useState(false), [type, setType] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<{ open: boolean; data: Preview | null; error: string | null }>({ open: false, data: null, error: null })
  const name = NAME[channel] ?? channel
  useEffect(() => { if (asking) { setType(category ?? ''); setError(null) } }, [asking, category])
  const read = async () => {
    setBusy(true); setError(null)
    const { data, error: no } = await send<{ upserted: number }>('POST', `/pim/mappings/${channel}/${market}/sync-schema`, channel === 'AMAZON' ? { productType: type.trim().toUpperCase() } : {})
    setBusy(false)
    if (!data) { if (asking) setError(no); else toast(no, 'danger'); return }
    setAsking(false); onRead()
    toast(`${data.upserted} fields of ${name} are read again.`, 'success')
  }
  const show = async () => {
    if (!product) return
    setMessage({ open: true, data: null, error: null })
    const { data, error: no } = await get<Preview>(`/pim/mappings/${channel}/${market}/preview/${seg(product.productId)}`)
    setMessage({ open: true, data, error: no })
  }
  return <>
    <Button size="sm" heldReason={product ? null : 'Choose a product to check first'} onClick={() => void show()}><FileCode2 size={13} aria-hidden /> See the message</Button>
    <Button size="sm" heldReason={busy ? `Reading from ${name}…` : null} title={`Asks ${name} again which fields it wants`} onClick={() => (channel === 'AMAZON' ? setAsking(true) : void read())}><DownloadCloud size={13} aria-hidden /> Read {name}’s fields</Button>
    <Modal open={asking} onClose={() => setAsking(false)} size="sm" busy={busy} title={`Read ${name}’s fields again`} subtitle="Amazon has its own fields for each product type."
      footer={<><Button onClick={() => setAsking(false)}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Reading…' : type.trim() ? null : 'Type a product type first'} onClick={() => void read()}>Read</Button></>}>
      <Field label="Product type" error={error ?? undefined} hint="As Amazon writes it, for example OUTERWEAR"><Input autoFocus value={type} onChange={(e) => setType(e.target.value)} /></Field>
    </Modal>
    <Modal open={message.open} onClose={() => setMessage({ open: false, data: null, error: null })} size="lg" title={`What would go to ${name} ${market === 'GLOBAL' ? '' : market}`} subtitle={product ? `${product.sku}. Nothing is sent: this is only a look.` : undefined} footer={<Button onClick={() => setMessage({ open: false, data: null, error: null })}>Close</Button>}>
      {message.error && <Banner tone="danger" title="The message could not be made">{message.error}</Banner>}
      {!message.data && !message.error && <Skeleton height={300} />}
      {message.data && <>
        {message.data.missingRequired.length > 0 && <Banner tone="warning" title={`${message.data.missingRequired.length} must-have fields are empty`}><span className={styles.tags}>{message.data.missingRequired.slice(0, 30).map((f) => <Tag key={f} tone="warning">{f}</Tag>)}</span></Banner>}
        <pre className={styles.message} tabIndex={0}>{JSON.stringify(message.data.payload, null, 2)}</pre>
        <p className={styles.contextSub}>What really went out stands in <Link href={channelsHref('activity')}>Activity</Link>.</p>
      </>}
    </Modal>
  </>
}
