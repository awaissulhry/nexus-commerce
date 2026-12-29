'use client'

/**
 * ISR v2 FW-5 — Settings › Notifications › low-stock alerts (board design/fba-v3/X15AlertSettings; phone X18; the digest
 * example X16). One business at a time: the settings, people and webhook are this business's only.
 *
 *   Cards   Business (read only) · Who hears what (5 levels × In-app / E-mail / Webhook + Where + Who) · Rules ·
 *           Quiet hours · Daily digest · Webhook (pick one from Settings › Webhooks, masked secret, Send a test, deliveries)
 *   Save    one PUT with only the changed fields and an Idempotency-Key (lib/command-key); held with its reason while
 *           nothing changed, a value is wrong, or the person may not change settings (X17: Owner and admins only)
 *   Repeat  once per level change (born), each day while Out, each week on Monday: one message with all SKUs that stay
 *   Who     roles and single people of the business, in one list
 *   E-mail  the mails that did not arrive: refused at once, or bounced (when the mail service reports it)
 *
 * The pure rules and words are in supplyAlertsModel.ts (Node tests).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Send } from 'lucide-react'
import { Banner, Card, Field, Modal, MultiSelect, SummaryTable, useToast } from '@/design-system/components'
import { Button, Input, Pill, Select, Skeleton, TagInput, Toggle } from '@/design-system/primitives'
import { SupplyLevelPill } from '@/design-system/viz/supply'
import { FEATURES, SYSTEM_ROLES } from '@nexus/shared/permissions'
import { useProfileScope } from '@/app/_shared/ProfileScope'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, sendCommand, useCommandKey } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { browserWorkspaceId } from '@/lib/workspaces/paths'
import { DigestExampleModal } from './DigestExampleModal'
import s from './supplyAlerts.module.css'
import {
  ALERT_LEVELS, ALERT_WHERE, DAY_WORDS, LEVEL_WORDS, REPEATS, REPEAT_WORDS, WEEK_DAYS, WHERE_WORDS,
  answerWords, bounceWords, brandsWords, cancelHeldReason, daysWords, deliveriesOf, eventWords, footerWords,
  formFromSettings, formProblems, isDirty, isSettingsView, lastTestWords, mailWords, maskWebhookUrl, putBody, repeatHint, roleOptions,
  saveHeldReason, secretWords, sentWords, serverWords, splitWho, testHeldReason, timeZoneChoices, webhookListens, webhooksOf,
  whoOptions, whoValue, whoWords,
  type AlertLevel, type AlertLevelRule, type AlertWhere, type DeliveryView, type Repeat, type SupplyAlertForm,
  type SupplyAlertSettingsView, type WebhookChoice,
} from './supplyAlertsModel'

/** The keyed routes live next to their sendCommand calls (command-key.vitest: a keyed route is named only where it is sent). */
const SUPPLY_ALERTS_PATH = '/api/settings/notifications/supply-alerts'
const deliveriesPath = (q: { channel?: string; kind?: string; status?: string; limit: number }) =>
  `${SUPPLY_ALERTS_PATH}/deliveries?${new URLSearchParams({ ...(q.channel ? { channel: q.channel } : {}), ...(q.kind ? { kind: q.kind } : {}), ...(q.status ? { status: q.status } : {}), limit: String(q.limit) }).toString()}`

const WEBHOOKS_HREF = '/settings/webhooks'

const SYSTEM_ROLE_NAMES: Record<string, string> = Object.fromEntries(Object.entries(SYSTEM_ROLES).map(([key, def]) => [key, def.name]))

async function readJson(path: string): Promise<{ ok: boolean; status: number; body: unknown }> {
  const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) }
}

function allTimeZones(): string[] | null {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  try { return intl.supportedValuesOf?.('timeZone') ?? null } catch { return null }
}

export function SupplyAlertsSection() {
  const { toast } = useToast()
  const { user, isOwner, has } = useAuth()
  const { activeProfile } = useProfileScope()
  const business = activeProfile?.name ?? 'this business'
  const canEdit = isOwner || has(FEATURES.settingsNotificationsEdit)
  const saveKey = useCommandKey()
  const testKey = useCommandKey()

  const [view, setView] = useState<SupplyAlertSettingsView | null>(null)
  const [form, setForm] = useState<SupplyAlertForm | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [deliveries, setDeliveries] = useState<DeliveryView[] | null>(null)
  const [lostMails, setLostMails] = useState<DeliveryView[] | null>(null)
  const [lastTest, setLastTest] = useState<DeliveryView | null>(null)
  const [webhooks, setWebhooks] = useState<WebhookChoice[] | null>(null)
  const [roleNames, setRoleNames] = useState<Record<string, string>>(SYSTEM_ROLE_NAMES)
  const [exampleOpen, setExampleOpen] = useState(false)
  /** Phone (X18): the level whose Where and Who sheet is open. */
  const [sheetLevel, setSheetLevel] = useState<AlertLevel | null>(null)

  const loadLog = useCallback(async () => {
    const [log, test, lost] = await Promise.all([
      readJson(deliveriesPath({ channel: 'WEBHOOK', limit: 10 })).catch(() => null),
      readJson(deliveriesPath({ kind: 'TEST', limit: 1 })).catch(() => null),
      readJson(deliveriesPath({ channel: 'EMAIL', status: 'FAILED,BOUNCED', limit: 5 })).catch(() => null),
    ])
    setLostMails(lost?.ok ? deliveriesOf(lost.body) : [])
    setDeliveries(log?.ok ? deliveriesOf(log.body) : [])
    setLastTest(test?.ok ? deliveriesOf(test.body)[0] ?? null : null)
  }, [])

  const load = useCallback(async () => {
    setReadError(null)
    try {
      const r = await readJson(SUPPLY_ALERTS_PATH)
      if (!r.ok || !isSettingsView(r.body)) { setReadError(serverWords(r.body, r.status)); return }
      setView(r.body)
      setForm(formFromSettings(r.body.settings))
    } catch {
      setReadError('Nexus did not answer. Try again.')
      return
    }
    void loadLog()
    readJson('/api/settings/webhooks').then((w) => setWebhooks(w.ok ? webhooksOf(w.body) : null)).catch(() => setWebhooks(null))
    // Custom role names (a role a member holds here); only an owner or a team manager can read them, else the built-in names.
    const ws = browserWorkspaceId()
    if (ws) {
      readJson(`/api/workspaces/${ws}/members`).then((m) => {
        const roles = m.ok && m.body && typeof m.body === 'object' ? (m.body as { roles?: Array<{ key: string; name: string }> }).roles : undefined
        if (Array.isArray(roles)) setRoleNames((prev) => ({ ...prev, ...Object.fromEntries(roles.map((x) => [x.key, x.name])) }))
      }).catch(() => undefined)
    }
  }, [loadLog])

  useEffect(() => { void load() }, [load])

  const problems = useMemo(() => (form ? formProblems(form) : {}), [form])
  const dirty = !!(view && form && isDirty(view.settings, form))
  const saveHeld = saveHeldReason({ canEdit, saving, dirty, problems })
  const cancelHeld = cancelHeldReason({ saving, dirty })

  const setLevel = (level: AlertLevel, patch: Partial<AlertLevelRule>) =>
    setForm((f) => (f ? { ...f, levels: { ...f.levels, [level]: { ...f.levels[level], ...patch } } } : f))
  const patch = (p: Partial<SupplyAlertForm>) => setForm((f) => (f ? { ...f, ...p } : f))

  const save = useCallback(async () => {
    if (!view || !form || saveHeld) return
    setSaving(true)
    setSaveError(null)
    try {
      const res = await sendCommand(saveKey, `${getBackendUrl()}${SUPPLY_ALERTS_PATH}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(putBody(view.settings, form)), cache: 'no-store',
      })
      if (res.conflict) { setSaveError(commandConflictMessage(res.conflict, 'save')); return }
      if (!res.response.ok || !isSettingsView(res.body)) { setSaveError(serverWords(res.body, res.response.status)); return }
      setView(res.body)
      setForm(formFromSettings(res.body.settings))
      toast(`Saved. Low-stock alerts for ${business} use these settings now.`, 'success')
    } catch {
      setSaveError('Nexus did not answer. Press Save again: the same save never runs twice.')
    } finally {
      setSaving(false)
    }
  }, [view, form, saveHeld, saveKey, toast, business])

  const savedWebhookId = view?.settings.webhookId ?? null
  const testHeld = testHeldReason({ canEdit, savedWebhookId, formWebhookId: form?.webhookId ?? null, sending })

  const sendTest = useCallback(async () => {
    if (testHeld) return
    setSending(true)
    try {
      const res = await sendCommand<{ delivery?: { status: string; answerStatus: number | null; error: string | null } }>(
        testKey, `${getBackendUrl()}${SUPPLY_ALERTS_PATH}/test`, { method: 'POST', cache: 'no-store' })
      if (res.conflict) toast(commandConflictMessage(res.conflict, 'test'), 'danger')
      else if (!res.response.ok) toast(serverWords(res.body, res.response.status), 'danger')
      else if (res.body?.delivery?.status === 'SENT') toast(`Test sent: the webhook answered ${res.body.delivery.answerStatus ?? 'OK'}.`, 'success')
      else toast(`The test did not go through${res.body?.delivery?.answerStatus ? ` (${res.body.delivery.answerStatus})` : ''}${res.body?.delivery?.error ? `: ${res.body.delivery.error}` : '.'}`, 'danger')
    } catch {
      toast('Nexus did not answer. Press Send a test again: the same test never goes twice.', 'danger')
    } finally {
      setSending(false)
      void loadLog()
    }
  }, [testHeld, testKey, toast, loadLog])

  if (readError) {
    return (
      <section className={s.section} aria-label="Low-stock alerts">
        <Banner tone="danger" title="Low-stock alert settings could not be read" action={<Button onClick={() => { void load() }}>Try again</Button>}>{readError}</Banner>
      </section>
    )
  }
  if (!view || !form) {
    return (
      <section className={s.section} aria-label="Low-stock alerts" aria-busy="true">
        <Skeleton height={64} />
        <Skeleton height={280} />
      </section>
    )
  }

  const tz = view.settings.timeZone
  const now = new Date()
  const roles = roleOptions(roleNames, [...ALERT_LEVELS.flatMap((l) => form.levels[l].roles), ...form.digestRoles])
  const people = view.people ?? []
  const whoOf = (stored: readonly string[]) => whoOptions(roles, people, stored)
  const levelProblems = ALERT_LEVELS.map((l) => problems[l]).filter(Boolean)

  // The webhooks that can carry the alerts; the picked one is kept even when the list cannot be read.
  const choices: WebhookChoice[] = (webhooks ?? []).filter((w) => webhookListens(w) || w.id === form.webhookId)
  const current = view.webhook && !choices.some((w) => w.id === view.webhook!.id) ? [{ ...view.webhook, events: [] }] : []
  const allChoices = [...current, ...choices]
  const picked = allChoices.find((w) => w.id === form.webhookId) ?? null
  const testPill = lastTestWords(lastTest, tz, now)

  return (
    <section className={s.section} aria-label="Low-stock alerts">
      <div className={s.business}>
        <Field label="Business" className={s.businessField}>
          <Input readOnly value={business} />
        </Field>
        <p className={s.muted}>
          Every business has its own settings, people and webhook. {business}&apos;s alerts never mention another business&apos;s SKU.
        </p>
      </div>

      <Card
        header="Who hears what"
        headingLevel={2}
        description="Per level: in-app, e-mail, webhook; where it counts (own, Amazon or either) and which people."
      >
        <div className={s.desktopOnly}>
        <SummaryTable
          label="Who hears what"
          density="roomy"
          columns={['When a SKU becomes', 'Means', 'In-app', 'E-mail', 'Webhook', 'Where', 'Who']}
          widths={['14%', '22%', '8%', '8%', '12%', '18%', '18%']}
          align={['left', 'left', 'left', 'left', 'left', 'left', 'left']}
          rows={ALERT_LEVELS.map((level) => {
            const r = form.levels[level]
            const w = LEVEL_WORDS[level]
            return {
              id: level,
              cells: [
                level === 'BACK_TO_OK' ? <span key="n" className={s.levelName}>{w.label}</span> : <SupplyLevelPill key="n" level={level} />,
                w.means,
                <Toggle key="a" checked={r.inApp} aria-label={`${w.label}: in-app`} onChange={(v) => setLevel(level, { inApp: v })} />,
                <Toggle key="e" checked={r.email} aria-label={`${w.label}: e-mail`} onChange={(v) => setLevel(level, { email: v })} />,
                <Toggle key="h" checked={r.webhook} aria-label={`${w.label}: webhook`} onChange={(v) => setLevel(level, { webhook: v })} />,
                <Select key="w" size="sm" aria-label={`${w.label}: where it counts`} value={r.where} onChange={(e) => setLevel(level, { where: e.target.value as AlertWhere })}>
                  {ALERT_WHERE.map((x) => <option key={x} value={x}>{WHERE_WORDS[x]}</option>)}
                </Select>,
                <MultiSelect
                  key="p"
                  size="sm"
                  className={s.levelPicker}
                  ariaLabel={`${w.label}: who hears it`}
                  options={whoOf(r.userIds)}
                  value={whoValue(r.roles, r.userIds)}
                  placeholder="Nobody"
                  formatLabel={(v) => { const x = splitWho(v); return whoWords(x.roles, x.userIds, roleNames, people) }}
                  onChange={(v) => setLevel(level, splitWho(v))}
                />,
              ],
            }
          })}
        />
        </div>
        <div className={s.phoneOnly}>
          {ALERT_LEVELS.map((level) => {
            const r = form.levels[level]
            const w = LEVEL_WORDS[level]
            return (
              <div key={level} className={s.phoneLevel}>
                <Button variant="ghost" inline className={s.phoneLevelHead} aria-label={`${w.label}: where and who`} onClick={() => setSheetLevel(level)}>
                  {level === 'BACK_TO_OK' ? <span className={s.levelName}>{w.label}</span> : <SupplyLevelPill level={level} />}
                  <span className={s.muted}>{w.phoneMeans}</span>
                </Button>
                <div className={s.phoneSwitches}>
                  <span className={s.switchLinePlain}><Toggle checked={r.inApp} aria-label={`${w.label}: in-app`} onChange={(v) => setLevel(level, { inApp: v })} /> In-app</span>
                  <span className={s.switchLinePlain}><Toggle checked={r.email} aria-label={`${w.label}: e-mail`} onChange={(v) => setLevel(level, { email: v })} /> E-mail</span>
                  <span className={s.switchLinePlain}><Toggle checked={r.webhook} aria-label={`${w.label}: webhook`} onChange={(v) => setLevel(level, { webhook: v })} /> Webhook</span>
                </div>
              </div>
            )
          })}
          <p className={s.muted}>Where and who per level: open a level.</p>
        </div>
        {levelProblems.length > 0 && <Banner tone="warning">{levelProblems.join(' ')}</Banner>}
      </Card>

      <Card header="Rules" headingLevel={2} description="Fewer, better alerts.">
        <div className={s.rowTop}>
          <Field label="Repeat" hint={repeatHint(form.repeat, form.digestAt)} className={s.fieldRepeat}>
            <Select value={form.repeat} onChange={(e) => patch({ repeat: e.target.value as Repeat })}>
              {REPEATS.map((r) => <option key={r} value={r}>{REPEAT_WORDS[r]}</option>)}
            </Select>
          </Field>
          <Field label="Only SKUs that sold in" hint="Dead SKUs never alert" error={problems.soldWithinDays} className={s.fieldSold}>
            <Input inputMode="numeric" suffix="days" value={form.soldWithinDays} onChange={(e) => patch({ soldWithinDays: e.target.value })} />
          </Field>
          <Field label="Brands" hint={form.brands.length ? brandsWords(settingsBrands(form.brands)) : 'Type a brand, then Enter'} className={s.fieldBrands}>
            <TagInput aria-label="Brands" value={form.brands} placeholder="All brands" onChange={(v) => patch({ brands: v })} />
          </Field>
        </div>
      </Card>

      <Card header="Quiet hours" headingLevel={2} description="Per business, in its time zone.">
        <div className={s.stack}>
          <div className={s.row}>
            <span className={s.switchLine}>
              <Toggle checked={form.quietHoursOn} aria-label="Quiet hours" onChange={(v) => patch({ quietHoursOn: v })} /> Quiet hours
            </span>
            <Field label="From" error={problems.quietFrom} className={s.fieldNarrow}>
              <Input type="time" value={form.quietFrom} onChange={(e) => patch({ quietFrom: e.target.value })} />
            </Field>
            <Field label="To" error={problems.quietTo} className={s.fieldNarrow}>
              <Input type="time" value={form.quietTo} onChange={(e) => patch({ quietTo: e.target.value })} />
            </Field>
            <Field label="Time zone" error={problems.timeZone} className={s.field}>
              <Select value={form.timeZone} onChange={(e) => patch({ timeZone: e.target.value })}>
                {timeZoneChoices(form.timeZone, allTimeZones()).map((z) => <option key={z} value={z}>{z}</option>)}
              </Select>
            </Field>
          </div>
          <p className={s.muted}>In-app entries still arrive. E-mail and webhook wait until the end of quiet hours, then go as one message.</p>
          <span className={s.switchLinePlain}>
            <Toggle checked={form.outIgnoresQuiet} aria-label="Out ignores quiet hours (in-app + e-mail)" onChange={(v) => patch({ outIgnoresQuiet: v })} />
            Out ignores quiet hours (in-app + e-mail)
          </span>
        </div>
      </Card>

      <Card header="Daily digest" headingLevel={2} description="Instead of many e-mails.">
        <div className={s.stack}>
          <div className={s.row}>
            <span className={s.switchLine}>
              <Toggle checked={form.digestOn} aria-label="Daily digest" onChange={(v) => patch({ digestOn: v })} /> Daily digest
            </span>
            <Field label="At" error={problems.digestAt} className={s.fieldNarrow}>
              <Input type="time" value={form.digestAt} onChange={(e) => patch({ digestAt: e.target.value })} />
            </Field>
            <Field label="Days" error={problems.digestDays} className={s.field}>
              <MultiSelect
                ariaLabel="Days"
                options={WEEK_DAYS.map((d) => ({ value: d, label: DAY_WORDS[d] }))}
                value={form.digestDays}
                placeholder="No days"
                formatLabel={daysWords}
                onChange={(v) => patch({ digestDays: v })}
              />
            </Field>
            <Field label="To · roles and people" className={s.field}>
              <MultiSelect
                ariaLabel="Roles and people who get the digest"
                options={whoOf(form.digestUserIds)}
                value={whoValue(form.digestRoles, form.digestUserIds)}
                placeholder="Nobody"
                formatLabel={(v) => { const x = splitWho(v); return whoWords(x.roles, x.userIds, roleNames, people) }}
                onChange={(v) => { const x = splitWho(v); patch({ digestRoles: x.roles, digestUserIds: x.userIds }) }}
              />
            </Field>
            <Field
              label="To · e-mail addresses"
              error={problems.digestTo}
              className={s.fieldWide}
            >
              <TagInput aria-label="E-mail addresses that get the digest" value={form.digestEmails} placeholder="Add…" onChange={(v) => patch({ digestEmails: v })} />
            </Field>
          </div>
          <div className={s.row}>
            <p className={s.muted}>
              One e-mail: every SKU at risk, grouped by the page that acts, with links. Sent only when something is at risk.{' '}
              <Button variant="link" inline onClick={() => setExampleOpen(true)}>See an example</Button>
            </p>
          </div>
        </div>
      </Card>

      <Card header="Webhook" headingLevel={2} description="Slack, Teams or your own system. One POST per level change, per digest and per repeat.">
        <div className={s.stack}>
          <div className={s.row}>
            <Field
              label="Webhook URL"
              hint={picked && !picked.isActive ? 'This webhook is switched off in Settings › Webhooks.' : 'Pick a webhook made in Settings › Webhooks.'}
              className={s.fieldWide}
            >
              <Select value={form.webhookId ?? ''} onChange={(e) => patch({ webhookId: e.target.value || null })}>
                <option value="">No webhook</option>
                {allChoices.map((w) => <option key={w.id} value={w.id}>{`${maskWebhookUrl(w.url)} (${w.label})`}</option>)}
              </Select>
            </Field>
            <Field label="Signing secret" hint="HMAC-SHA256 in X-Nexus-Signature" className={s.field}>
              <Input readOnly value={picked ? secretWords(picked.secretPrefix) : '—'} />
            </Field>
            <Button heldReason={testHeld} onClick={() => { void sendTest() }}><Send size={14} aria-hidden /> Send a test</Button>
            {testPill && <Pill tone={testPill.tone} dot>{testPill.text}</Pill>}
          </div>
          <p className={s.muted}>
            The secret is shown in full only once, when the webhook is made. <Link href={WEBHOOKS_HREF}>Add or change a webhook in Settings › Webhooks</Link>
          </p>
          {webhooks !== null && choices.length === 0 && !view.webhook && (
            <Banner tone="info">No webhook listens to Supply status yet. Make one, or tick &quot;Supply status&quot; on one, in Settings › Webhooks.</Banner>
          )}
          <div className={s.desktopOnly}>
          {deliveries === null
            ? <Skeleton height={96} />
            : deliveries.length === 0
              ? <p className={s.muted}>Nothing sent to a webhook yet.</p>
              : (
                <SummaryTable
                  label="Last webhook deliveries"
                  stackOnPhone
                  columns={['Sent', 'Event', 'SKU', 'Answer', 'Tries']}
                  widths={['12%', '38%', '20%', '22%', '8%']}
                  rows={deliveries.map((d) => {
                    return {
                      id: d.id,
                      cells: [
                        sentWords(d.sentAt ?? d.createdAt, tz, now),
                        eventWords(d),
                        d.sku ? <span key="s" className={s.mono}>{d.sku}</span> : '—',
                        answerWords(d).text,
                        String(d.attempts),
                      ],
                    }
                  })}
                />
              )}
          </div>
        </div>
      </Card>

      <Card header="Mails that did not arrive" headingLevel={2} description="Of the alerts and the digest: the last five.">
        <div className={s.stack}>
          {lostMails === null
            ? <Skeleton height={48} />
            : lostMails.length === 0
              ? <p className={s.muted}>None that Nexus knows of.</p>
              : (
                <SummaryTable
                  label="Mails that did not arrive"
                  stackOnPhone
                  columns={['When', 'To', 'What', 'Why']}
                  widths={['14%', '28%', '26%', '32%']}
                  align={['left', 'left', 'left', 'left']}
                  rows={lostMails.map((d) => ({ id: d.id, cells: [sentWords(d.sentAt ?? d.createdAt, tz, now), d.recipient, mailWords(d), answerWords(d).text] }))}
                />
              )}
          <p className={s.muted}>{bounceWords(view.bouncesHeard === true)}</p>
        </div>
      </Card>

      {saveError && <Banner tone="danger" title="Not saved" onDismiss={() => setSaveError(null)}>{saveError}</Banner>}

      <div className={s.footer}>
        <span className={s.muted}>
          {footerWords({ business, source: view.source, updatedAt: view.updatedAt, updatedBy: view.updatedBy, me: user ? { id: user.id, displayName: user.displayName } : null, timeZone: tz })}
        </span>
        <Button heldReason={cancelHeld} onClick={() => { setForm(formFromSettings(view.settings)); setSaveError(null) }}>Cancel</Button>
        <Button variant="primary" heldReason={saveHeld} onClick={() => { void save() }}><Check size={14} aria-hidden /> Save</Button>
      </div>

      {sheetLevel && (
        <Modal
          open
          sheet
          size="sm"
          onClose={() => setSheetLevel(null)}
          title={`${LEVEL_WORDS[sheetLevel].label}: where and who`}
          subtitle={LEVEL_WORDS[sheetLevel].means}
          footer={<Button variant="primary" touch onClick={() => setSheetLevel(null)}>Done</Button>}
        >
          <div className={s.stack}>
            <Field label="Where it counts">
              <Select touch value={form.levels[sheetLevel].where} onChange={(e) => setLevel(sheetLevel, { where: e.target.value as AlertWhere })}>
                {ALERT_WHERE.map((x) => <option key={x} value={x}>{WHERE_WORDS[x]}</option>)}
              </Select>
            </Field>
            <Field label="Who hears it">
              <MultiSelect
                ariaLabel={`${LEVEL_WORDS[sheetLevel].label}: who hears it`}
                options={whoOf(form.levels[sheetLevel].userIds)}
                value={whoValue(form.levels[sheetLevel].roles, form.levels[sheetLevel].userIds)}
                placeholder="Nobody"
                formatLabel={(v) => { const x = splitWho(v); return whoWords(x.roles, x.userIds, roleNames, people) }}
                onChange={(v) => setLevel(sheetLevel, splitWho(v))}
              />
            </Field>
            {problems[sheetLevel] && <Banner tone="warning">{problems[sheetLevel]}</Banner>}
          </div>
        </Modal>
      )}

      <DigestExampleModal open={exampleOpen} onClose={() => setExampleOpen(false)} business={business} at={form.digestAt} />
    </section>
  )
}

/** The brands as they would be stored (trimmed, no repeats), for the hint. */
function settingsBrands(brands: string[]): string[] {
  return [...new Set(brands.map((b) => b.trim()).filter(Boolean))]
}
