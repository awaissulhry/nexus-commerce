'use client'

/** Field mapping › "Rules for Google and Meta": the IF / THEN rules of the product file. List, switch, change, make, delete with Undo. */
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useUndo } from '../../../marketing/content/_parts/useUndo'
import { send, useRead } from '../../_lib/api'
import { bodyOf, changesNothing, DOES, EMPTY, formOf, IF_FIELDS, OPS, problemOf, ruleWords, TARGETS, type FeedForm, type FeedRule } from './feedRules'
import s from './feedRules.module.css'

const RULES = '/feed-transform/rules'
type Option = { value: string; label: string }
/** A rule from before may name something this list does not have: it stays to be chosen. */
const withOwn = (list: Option[], own: string): Option[] => (list.some((one) => one.value === own) ? list : [...list, { value: own, label: own }])

export function FeedRules({ onClose }: { onClose: () => void }) {
  const { has } = useAuth()
  const held = has('listings.edit') ? null : 'You do not have the right for this. Ask the owner.'
  const read = useRead<{ rules: FeedRule[] }>(RULES)
  const { done, failed } = useUndo()
  const [form, setForm] = useState<{ id: string | null; values: FeedForm; /** As it was when the window opened. */ was: FeedForm } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rules = read.data?.rules

  const act = async (method: 'PATCH' | 'DELETE', id: string, body: unknown, words: string, back: () => Promise<{ error: string | null }>) => {
    setBusy(true)
    const { error: no } = await send(method, `${RULES}/${id}`, body)
    setBusy(false); void read.reload()
    if (no) failed(no)
    else done(words, async () => { const undone = await back(); void read.reload(); return undone.error })
  }
  const flip = (rule: FeedRule) => act('PATCH', rule.id, { enabled: !rule.enabled }, `“${rule.name}” is ${rule.enabled ? 'off' : 'on'}.`, () => send('PATCH', `${RULES}/${rule.id}`, { enabled: rule.enabled }))
  const remove = ({ id, name, description, channel, marketplace, field, priority, enabled, condition, action }: FeedRule) =>
    act('DELETE', id, undefined, `“${name}” is deleted.`, () => send('POST', RULES, { name, description: description ?? undefined, channel, marketplace, field, priority, enabled, condition, action }))
  const save = async () => {
    if (!form) return
    const body = bodyOf(form.values)
    setBusy(true); setError(null)
    const { error: no } = form.id ? await send('PATCH', `${RULES}/${form.id}`, body) : await send('POST', RULES, { ...body, channel: 'ALL', marketplace: null, enabled: true })
    setBusy(false); void read.reload()
    if (no) { setError(no); return }
    setForm(null)
    done(`“${body.name}” is saved. The next file has it.`)
  }
  const edit = (id: string | null, values: FeedForm) => { setError(null); setForm({ id, values, was: values }) }

  if (form) {
    const { values } = form
    const set = (change: Partial<FeedForm>) => setForm({ ...form, values: { ...values, ...change } })
    return (
      <Modal open onClose={() => setForm(null)} size="md" busy={busy} title={form.id ? 'Change this rule' : 'New rule'} subtitle="It changes the product file for Google and Meta, nothing on Amazon, eBay or Shopify."
        footer={<><Button onClick={() => setForm(null)}>Back</Button><Button variant="primary" heldReason={held ?? (busy ? 'One moment…' : problemOf(values) ?? (form.id && JSON.stringify(bodyOf(values)) === JSON.stringify(bodyOf(form.was)) ? 'Nothing is changed yet.' : null))} onClick={() => void save()}>Save</Button></>}>
        <div className={s.form}>
          {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
          <Field label="Name"><Input value={values.name} autoFocus onChange={(e) => set({ name: e.target.value })} /></Field>
          <Checkbox checked={values.when} onChange={(e) => set({ when: e.target.checked })} label="Only for some products" />
          {values.when && (
            <div className={s.three}>
              <Field label="If the"><Listbox width="100%" ariaLabel="Field of the product" value={values.ifField} options={withOwn(IF_FIELDS, values.ifField)} onChange={(ifField) => set({ ifField })} /></Field>
              <Field label="Comparison"><Listbox width="100%" ariaLabel="Comparison" value={values.op} options={OPS} onChange={(op) => set({ op })} /></Field>
              {values.op !== 'exists' && <Field label={values.op === 'in' ? 'One of (with commas)' : 'This'}><Input value={values.ifValue} onChange={(e) => set({ ifValue: e.target.value })} /></Field>}
            </div>
          )}
          <div className={s.three}>
            <Field label="Then change the"><Listbox width="100%" ariaLabel="Field of the file" value={values.field} options={withOwn(TARGETS, values.field)} onChange={(field) => set({ field })} /></Field>
            <Field label="How"><Listbox width="100%" ariaLabel="How" value={values.does} options={DOES} onChange={(does) => set({ does })} /></Field>
            <Field label="Order" hint="The first that fits wins"><Input value={values.order} inputMode="numeric" onChange={(e) => set({ order: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></Field>
          </div>
          <Field label="Text" hint={values.does === 'template' ? 'Our fields in brackets: {name} {brand} {productType} {sku} {ean}' : values.does === 'set' ? undefined : 'Spaces count, too'}><Input value={values.text} onChange={(e) => set({ text: e.target.value })} /></Field>
        </div>
      </Modal>
    )
  }
  return (
    <Modal open onClose={onClose} size="lg" title="Rules for Google and Meta" subtitle="If … then … for the title and the description in the product file. They change nothing on Amazon, eBay or Shopify."
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={held} onClick={() => edit(null, EMPTY)}><Plus size={14} aria-hidden /> New rule</Button></>}>
      {!rules ? (read.error ? <Banner tone="danger" title="The rules could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner> : <Skeleton height={140} />)
        : rules.length === 0 ? <EmptyState title="No rule yet" description="The file has the title and the description of the product as they are." />
          : (
            <ul className={s.list}>
              {rules.map((rule) => {
                const no = changesNothing(rule)
                return (
                  <li key={rule.id}>
                    <Toggle size="sm" checked={rule.enabled} disabled={!!held || busy} onChange={() => void flip(rule)} aria-label={`Rule ${rule.name}`} />
                    <span className={s.words}><b>{rule.name}</b><span>{ruleWords(rule)}</span>{no && <span className={s.no}><Tag>Changes nothing</Tag> {no}</span>}</span>
                    <Button size="sm" variant="quiet" heldReason={held} aria-label={`Change ${rule.name}`} title="Change" onClick={() => edit(rule.id, formOf(rule))}><Pencil size={13} aria-hidden /></Button>
                    <Button size="sm" variant="quiet" heldReason={held ?? (busy ? 'One moment…' : null)} aria-label={`Delete ${rule.name}`} title="Delete" onClick={() => void remove(rule)}><Trash2 size={13} aria-hidden /></Button>
                  </li>
                )
              })}
            </ul>
          )}
    </Modal>
  )
}
