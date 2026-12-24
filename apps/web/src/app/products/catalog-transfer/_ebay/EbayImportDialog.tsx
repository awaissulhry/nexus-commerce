'use client'

/**
 * The look before "Import from eBay" (Products › Import & export). A product's name, brand, barcode, weight and box are shared by all
 * its channels, so each one that eBay has differently is named here with both values and stays as it is unless it is ticked.
 */
import { useEffect, useState } from 'react'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox } from '@/design-system/primitives'
import { importLines, nothingToImport, overwriteKey, readEbayImport, runEbayImport, type EbayImportPreview, type EbayImportResult } from './ebayImport'
import styles from './ebayImport.module.css'

/** eBay's reader names the login by its number inside Nexus; a person reads what to do. */
const messageOf = (error: unknown) => { const said = error instanceof Error ? error.message : String(error); return /^Connection \S+ has no credentials/.test(said) ? 'Nexus is not signed in to eBay. Sign in again under Channels.' : said }

export function EbayImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (result: EbayImportResult) => void }) {
  const [look, setLook] = useState<EbayImportPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let on = true
    readEbayImport().then((answer) => { if (on) setLook(answer) }, (e) => { if (on) setError(`Nexus could not read your eBay store. ${messageOf(e)}`) })
    return () => { on = false }
  }, [])

  const chosen = look?.overwrites.filter((o) => ticked.has(overwriteKey(o))) ?? []
  const all = !!look && look.overwrites.length > 0 && chosen.length === look.overwrites.length
  const toggle = (key: string, on: boolean) => setTicked((now) => { const next = new Set(now); if (on) next.add(key); else next.delete(key); return next })
  const run = async () => {
    setBusy(true); setError(null)
    try { onDone(await runEbayImport(chosen)) } catch (e) { setError(`The import did not finish: ${messageOf(e)}`); setBusy(false) }
  }
  const held = !look ? (error ? 'Nothing was read' : 'Reading eBay…') : busy ? 'Importing…' : nothingToImport(look) && chosen.length === 0 ? 'Nothing to import' : null

  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="lg" title="Import from eBay" subtitle="Nothing has changed yet. Look first."
      footer={<>
        <Button data-autofocus disabled={busy} onClick={onClose}>Cancel</Button>
        <span className="grow" />
        <Button variant="primary" heldReason={held} onClick={() => void run()}>{chosen.length ? `Import and write over ${chosen.length.toLocaleString('en-GB')}` : 'Import'}</Button>
      </>}>
      <div className={styles.body} aria-busy={busy || (!look && !error)}>
        {error && <Banner tone="danger">{error}</Banner>}
        {!look && !error && <p role="status">Reading eBay…</p>}
        {look && importLines(look).map((line) => <p key={line}>{line}</p>)}
        {look && look.overwrites.length === 0 && <p>eBay has no value that differs from Nexus.</p>}
        {look && look.overwrites.length > 0 && <>
          <Banner tone="warning" title={`${look.overwrites.length.toLocaleString('en-GB')} ${look.overwrites.length === 1 ? 'fact is' : 'facts are'} different on eBay`}>
            They stay as they are in Nexus. Tick one to take eBay&apos;s value. It then counts for every channel, and there is no Undo.
          </Banner>
          <Checkbox label="Take all of eBay's values" checked={all} disabled={busy} onChange={(e) => setTicked(new Set(e.target.checked ? look.overwrites.map(overwriteKey) : []))} />
          <ul className={styles.list}>
            {look.overwrites.map((o) => (
              <li key={overwriteKey(o)}>
                <Checkbox checked={ticked.has(overwriteKey(o))} disabled={busy} onChange={(e) => toggle(overwriteKey(o), e.target.checked)}
                  label={<><b>{o.sku}</b> {o.label}: “{o.from}” becomes “{o.to}”</>} />
              </li>
            ))}
          </ul>
        </>}
      </div>
    </Modal>
  )
}
