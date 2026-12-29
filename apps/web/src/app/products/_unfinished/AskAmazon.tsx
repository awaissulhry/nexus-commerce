'use client'

/**
 * "Ask Amazon": the request to sell a brand without bar codes (it came from the old listing wizard). Nexus writes the letter,
 * looks at the photos and packs both into one ZIP; the person sends it in Seller Central and writes here what Amazon said.
 * Nothing is sent from here.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, Download, FileText, RefreshCw, TriangleAlert } from 'lucide-react'
import { Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Pill, Select, Skeleton, Textarea } from '@/design-system/primitives'
import { saveFile } from '../../insights/_lib/api'
import { send } from '../_tabs/api'
import type { UnfinishedRow } from './model'
import u from './unfinished.module.css'

interface Ask {
  id: string; brandName: string; marketplace: string; brandRegistrationType: string; trademarkNumber: string | null; trademarkCountry: string | null; trademarkDate: string | null; brandWebsite: string | null; brandLetter: string
  imageValidation: { passed: number; failed: number; needed: number; items: Array<{ issues: string[] }> } | null; status: string; amazonCaseId: string | null; rejectionReason: string | null
}
const STATE: Record<string, { word: string; tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger' }> = {
  DRAFT: { word: 'Not sent yet', tone: 'neutral' }, PACKAGE_READY: { word: 'Ready to send', tone: 'info' }, SUBMITTED: { word: 'Sent, Amazon looks at it', tone: 'warning' }, APPROVED: { word: 'Amazon said yes', tone: 'success' }, REJECTED: { word: 'Amazon said no', tone: 'danger' }, ABANDONED: { word: 'Given up', tone: 'neutral' },
}
const MARKETS = ['IT', 'DE', 'FR', 'ES', 'UK']

export function AskAmazon({ row, held, onClose }: { row: UnfinishedRow; held: string | null; onClose: () => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const
  const [market, setMarket] = useState('IT'), [ask, setAsk] = useState<Ask | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false), [words, setWords] = useState('')
  const take = (a: { data: { application: Ask } | null; error: string | null }) => { if (a.data) { setAsk(a.data.application); setProblem(null) } else setProblem(a.error) }
  const open = useCallback(async (marketplace: string) => {
    setAsk(null); setBusy(true)
    take(await send<{ application: Ask }>('/gtin-exemption', { brandName: row.brand, marketplace, productIds: row.ids, brandRegistrationType: 'TRADEMARK' }))
    setBusy(false)
  }, [row])
  useEffect(() => { void open(market) }, [open, market])
  const change = async (patch: Partial<Ask>) => { if (!ask) return; setBusy(true); take(await send<{ application: Ask }>(`/gtin-exemption/${ask.id}`, patch, 'PATCH')); setBusy(false) }
  const photos = async () => { if (!ask) return; setBusy(true); take(await send<{ application: Ask }>(`/gtin-exemption/${ask.id}/validate-images`)); setBusy(false) }
  const save = (path: string, name: string) => void saveFile(path, name).then((no) => { if (no) setProblem(no) })
  const set = (patch: Partial<Ask>) => setAsk((a) => a && { ...a, ...patch })
  const wait = held ?? (busy ? 'One moment…' : null), checked = ask?.imageValidation, sent = ask && ['SUBMITTED', 'APPROVED', 'REJECTED'].includes(ask.status)
  const fields = ask && { brandRegistrationType: ask.brandRegistrationType, trademarkNumber: ask.trademarkNumber || null, trademarkCountry: ask.trademarkCountry || null, trademarkDate: ask.trademarkDate || null, brandWebsite: ask.brandWebsite || null }
  return (
    <Modal open onClose={onClose} size="xl" sheet={narrow} title={`Ask Amazon to sell ${row.brand ?? 'this brand'} without bar codes`} subtitle="One yes counts for the whole brand in one country. You send the ZIP in Seller Central: Nexus sends nothing."
      footer={<>{ask && <Pill tone={STATE[ask.status]?.tone ?? 'neutral'} dot>{STATE[ask.status]?.word ?? ask.status}</Pill>}<span className="grow" /><Button touch={narrow} onClick={onClose}>Close</Button>
        <Button touch={narrow} variant="primary" heldReason={wait ?? (!ask ? 'Nexus writes the letter now.' : null)} onClick={() => { void change({ ...fields, brandLetter: ask!.brandLetter }).then(() => save(`/gtin-exemption/${ask!.id}/package.zip`, `${ask!.brandName}-${ask!.marketplace}.zip`)) }}><Download size={13} aria-hidden /> Download the ZIP</Button></>}>
      {problem && <p className={u.wrong} role="alert">{problem}</p>}
      <div className={u.ask}>
        <section>
          <Field label="Country"><Select size={size} touch={narrow} value={market} onChange={(e) => setMarket(e.target.value)}>{MARKETS.map((m) => <option key={m} value={m}>Amazon {m}</option>)}</Select></Field>
          {!ask ? (busy ? <Skeleton height={220} /> : null) : <>
            <Field label="Who owns the brand"><Select size={size} touch={narrow} value={ask.brandRegistrationType} onChange={(e) => set({ brandRegistrationType: e.target.value })}><option value="TRADEMARK">We have a trade mark</option><option value="BRAND_STAND_IN">We may sell this brand</option><option value="WEBSITE_ONLY">Only a website</option></Select></Field>
            {ask.brandRegistrationType === 'TRADEMARK' && <Field label="Number and country of the trade mark"><Input size={size} touch={narrow} aria-label="Number of the trade mark" value={ask.trademarkNumber ?? ''} onChange={(e) => set({ trademarkNumber: e.target.value })} /></Field>}
            {ask.brandRegistrationType === 'TRADEMARK' && <Input size={size} touch={narrow} aria-label="Country of the trade mark" placeholder="Country" value={ask.trademarkCountry ?? ''} onChange={(e) => set({ trademarkCountry: e.target.value })} />}
            <Field label="Website of the brand"><Input size={size} touch={narrow} value={ask.brandWebsite ?? ''} placeholder="https://" onChange={(e) => set({ brandWebsite: e.target.value })} /></Field>
            <h3>Photos</h3>
            <p>Amazon wants at least {checked?.needed ?? 2} photos that show the product and the packing from all sides, without a bar code.</p>
            {checked && <p>{checked.passed} good, {checked.failed} not good.</p>}
            {checked && checked.failed > 0 && <ul>{[...new Set(checked.items.flatMap((i) => i.issues))].slice(0, 5).map((i) => <li key={i}>{i}</li>)}</ul>}
            <span><Button size={size} touch={narrow} heldReason={wait} onClick={() => void photos()}>{checked ? <RefreshCw size={13} aria-hidden /> : <Check size={13} aria-hidden />} Look at the photos</Button></span>
          </>}
        </section>
        <section>
          {ask && <>
            <h3>The letter</h3>
            <Textarea aria-label="The letter to Amazon" rows={13} honourRows value={ask.brandLetter} onChange={(e) => set({ brandLetter: e.target.value })} />
            <span><Button size={size} touch={narrow} heldReason={wait} onClick={() => void change({ ...fields, brandLetter: ask.brandLetter })}>Save the letter</Button> <Button size={size} touch={narrow} variant="quiet" heldReason={wait} onClick={() => save(`/gtin-exemption/${ask.id}/brand-letter.pdf`, `${ask.brandName}-letter.pdf`)}><FileText size={13} aria-hidden /> Only the letter (PDF)</Button></span>
            <h3>What did Amazon say?</h3>
            {sent && ask.amazonCaseId && <p>Case {ask.amazonCaseId}</p>}
            {ask.status === 'REJECTED' && ask.rejectionReason && <p className={u.wrong}><TriangleAlert size={12} aria-hidden /> {ask.rejectionReason}</p>}
            <Input size={size} touch={narrow} aria-label="Case number, or why Amazon said no" placeholder={ask.status === 'SUBMITTED' ? 'Why no? (only for a no)' : 'Case number of Amazon'} value={words} onChange={(e) => setWords(e.target.value)} />
            <span>{ask.status !== 'SUBMITTED' ? <Button size={size} touch={narrow} heldReason={wait} onClick={() => void change({ status: 'SUBMITTED', amazonCaseId: words.trim() || null }).then(() => setWords(''))}>I sent it</Button>
              : <><Button size={size} touch={narrow} heldReason={wait} onClick={() => void change({ status: 'APPROVED' })}>Amazon said yes</Button> <Button size={size} touch={narrow} heldReason={wait} onClick={() => void change({ status: 'REJECTED', rejectionReason: words.trim() || null }).then(() => setWords(''))}>Amazon said no</Button></>}</span>
          </>}
        </section>
      </div>
    </Modal>
  )
}
