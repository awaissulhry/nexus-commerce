'use client'
import { useEffect, useRef } from 'react'

import { DensityProvider } from '@/design-system/lib/density'
import { Checkbox } from '@/design-system/primitives/Checkbox'
import { PasswordInput } from '@/design-system/primitives/PasswordInput'
import { Radio } from '@/design-system/primitives/Radio'
import { RadioCard } from '@/design-system/primitives/RadioCard'

import s from './controls.module.css'

/** A Checkbox whose `indeterminate` is set on the element (it has no attribute). */
function Mixed({ label }: { label: string }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = true }, [])
  return <Checkbox ref={ref} label={label} />
}

function Tier({ name, caption }: { name: string; caption: string }) {
  return (
    <div className={s.tier}>
      <p className={s.caption}>{caption}</p>
      <div className={s.narrow}>
        <Checkbox defaultChecked label="Ho letto e accetto le condizioni del portale clienti e l’informativa sulla privacy" />
        <Checkbox label="Send me an e-mail when the factory confirms the order and again when it ships" />
        <Mixed label="Some sizes chosen (mixed)" />
        <Checkbox aria-invalid label="Tick to accept the terms before you go on (invalid)" />
        <Checkbox disabled defaultChecked label="Locked by the brand (ticked, switched off)" />
        <Checkbox disabled label="Not available (unticked, switched off)" />
      </div>
      <div className={s.row}>
        <Checkbox tone="success" defaultChecked label="Passed" />
        <Checkbox tone="warning" defaultChecked label="Check" />
        <Checkbox tone="danger" defaultChecked label="Push to Amazon now" />
      </div>
      <div className={s.narrow} role="radiogroup" aria-label={`Delivery (${caption})`}>
        <Radio name={`${name}-ship`} defaultChecked label="Spedizione standard, consegna in 3–5 giorni lavorativi" />
        <Radio name={`${name}-ship`} label="Express" />
        <Radio name={`${name}-ship`} disabled label="Ritiro in fabbrica (non disponibile)" />
      </div>
      <div className={s.narrow}>
        <RadioCard name={`${name}-card`} defaultChecked selected title="Automatic" description="Amazon targets the searches it finds relevant for the product, and you lower what does not sell" />
        <RadioCard name={`${name}-card`} title="Manual" description="You choose keywords and products" />
      </div>
      <div className={s.narrow}>
        <PasswordInput aria-label={`Password (${caption})`} name={`${name}-password`} autoComplete="current-password" defaultValue="factory-2026" />
        <PasswordInput size="sm" aria-label={`Password small (${caption})`} labels={{ show: 'Mostra password' }} />
        <PasswordInput disabled aria-label={`Password switched off (${caption})`} />
      </div>
    </div>
  )
}

/**
 * ds-controls PR-A (2026-12-19). Verify light and dark at 1440 and 390 px: the box is the same shape unticked and
 * ticked (only the fill and the tick change on a click); a label that wraps keeps its box on the FIRST line, never
 * narrower than tall; 9 px between box and words; comfortable draws an 18 px box beside 16 px words; Tab shows the DS
 * ring on the box; the invalid box has the danger edge; switched-off boxes are grey; the eye button sits inside the
 * field, Tab reaches it after the text, and pressing it shows the password and crosses the eye out. On a phone (390 px)
 * the comfortable fields type at 16 px.
 */
export function TickBoxesExample() {
  return (
    <section id="tick-boxes-example">
      <h3>Tick boxes, radios and password</h3>
      <p className={s.note}>One DS-drawn box in every state, on the first line of a long label, sized by the page density; the password field with its show/hide button.</p>
      <div className={s.pair}>
        <Tier name="standard" caption="Standard (console)" />
        <DensityProvider value="comfortable">
          <Tier name="comfortable" caption="Comfortable (portal, links)" />
        </DensityProvider>
      </div>
    </section>
  )
}
