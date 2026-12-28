'use client'

/**
 * ISR v2 IN-6 — the window's Files tab (board I16 WindowFiles): every file (kind · name as a link · the link shortened ·
 * who + when; photos taken in Receive too) and "Add a file": kind, name, link → Add link (POST attachments; "added by"
 * is the signed-in person, the server takes it from the session). Upload and remove have no route yet (backend N4 / N5):
 * drawn, held, with the reason. An invoice says what we pay: without that right its row has no link and says why.
 */
import { useState } from 'react'
import { ExternalLink, Link2, Trash2, Upload } from 'lucide-react'
import { Card, EmptyState, Field, useNarrow } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
import { FILE_KINDS, REMOVE_HELD, UPLOAD_HELD, addFileBody, emptyFile, fileRows, type AddFileDraft, type FileKind, type FileRow, type WindowFile } from './filesModel'
import type { WindowSend } from './windowWrite'
import type { WindowShipment } from './windowModel'
import s from './window.module.css'

export interface FilesTabProps {
  shipment: WindowShipment & { attachments?: WindowFile[] }
  held: string | null
  send: WindowSend
  /** The signed-in person: their own files read "You". */
  meId?: string | null
  /** May this person see what we pay suppliers? */
  seesWhatWePay: boolean
}

export function FilesTab({ shipment, held, send, meId, seesWhatWePay }: FilesTabProps) {
  const narrow = useNarrow()
  const rows = fileRows(shipment, Date.now(), meId)
  const [d, setD] = useState<AddFileDraft>(() => emptyFile(seesWhatWePay))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const out = addFileBody(d)
  const err = (field: string) => (tried && !out.ok && out.field === field ? out.error : undefined)

  const add = async () => {
    setTried(true)
    if (!out.ok || busy) return
    setBusy(true)
    const result = await send({
      method: 'POST', path: `/fulfillment/inbound/${encodeURIComponent(shipment.id)}/attachments`, body: out.body,
      done: () => ({ tone: 'success', title: 'File added', desc: `${out.body.filename ?? 'The link'} is on the shipment, added by you.` }),
      failTitle: 'The file was not added',
    })
    setBusy(false)
    if (result === 'saved') { setD({ ...emptyFile(seesWhatWePay), kind: d.kind }); setTried(false) }
  }

  /** The name opens the file. Without an address it is a plain name, and the line under it says why. */
  const opens = (f: FileRow, look: string) => (
    <>
      {f.url ? <a className={look} href={f.url} target="_blank" rel="noreferrer noopener">{f.name} <ExternalLink size={12} aria-hidden /></a> : <b className={s.fileName}>{f.name}</b>}
      <span className="nds-cell-sub">{f.held ?? f.shortUrl}</span>
    </>
  )

  const list = (
    <Card header={`Files · ${rows.length}`} headingLevel={3}>
      {rows.length === 0 ? (
        <EmptyState title="No files yet" description="Invoices, packing lists, customs papers and photos of this shipment show here." />
      ) : narrow ? (
        <div className={s.cardsInCard}>
          {rows.map((f) => (
            <div key={f.id} className={s.lineCardFlat}>
              <div className={s.cardHead}><Tag tone="neutral">{f.kind}</Tag><span className={s.muted}>{f.added}</span></div>
              {opens(f, s.extLink)}
            </div>
          ))}
        </div>
      ) : (
        <GridDensityProvider value="compact">
          <div role="table" aria-label="Files" className={s.table}>
            <div role="row" className={`${s.tr} ${s.fileRow} ${s.th}`}>
              <span role="columnheader">Kind</span>
              <span role="columnheader">File</span>
              <span role="columnheader">Added</span>
              <span role="columnheader"><span className="nds-vh">Remove</span></span>
            </div>
            {rows.map((f) => (
              <div key={f.id} role="row" className={`${s.tr} ${s.fileRow}`}>
                <span role="cell"><Tag tone="neutral">{f.kind}</Tag></span>
                <span role="cell">{opens(f, s.fileLink)}</span>
                <span role="cell">{f.added}</span>
                <span role="cell">
                  <Button size="xs" variant="quiet" className="icon" aria-label={`Remove ${f.name}`} heldReason={REMOVE_HELD}><Trash2 size={14} aria-hidden /></Button>
                </span>
              </div>
            ))}
          </div>
        </GridDensityProvider>
      )}
    </Card>
  )

  const form = (
    <Card header="Add a file" headingLevel={3}>
      <div className={s.stack}>
        <Field label="Kind">
          <Select value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as FileKind })}>
            {FILE_KINDS.map((k) => <option key={k.code} value={k.code}>{k.word}</option>)}
          </Select>
        </Field>
        <Field label="Name" error={err('name')}>
          <Input value={d.name} placeholder="T1 customs 0412" onChange={(e) => setD({ ...d, name: e.target.value })} />
        </Field>
        <Field label="Link" error={err('url')}>
          <Input inputMode="url" value={d.url} onChange={(e) => setD({ ...d, url: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } }} />
        </Field>
        <div className={s.formEnd}>
          <Button variant="primary" size="sm" touch={narrow} onClick={() => void add()} heldReason={held ?? (busy ? 'Working…' : null)}>
            <Link2 size={14} aria-hidden /> Add link
          </Button>
        </div>
        <div className={s.dropHeld} aria-disabled="true">
          <Upload size={14} aria-hidden /> Drop files here · {UPLOAD_HELD}
        </div>
      </div>
    </Card>
  )

  return narrow ? <div className={s.stack}>{list}{form}</div> : <div className={s.filesCols}>{list}{form}</div>
}
