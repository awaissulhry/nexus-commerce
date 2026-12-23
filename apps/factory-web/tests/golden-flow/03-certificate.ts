import { expect, type Page, type Route } from '@playwright/test'
import { CUSTOMER } from './01-customer'
import { STYLE } from './02-style'
import { defineStage } from './_harness/stages'
import { answerOf, dialog, pdf, pickDate, press } from './_harness/ui'
import { words } from './_harness/words'

export const CERTIFICATE = { number: 'GF-CERT-0001', validFrom: '2026-01-15', validTo: '2030-12-31' }

const box = (scope: Pick<Page, 'getByRole'>, name: string) => scope.getByRole('textbox', { name, exact: true })
const select = (scope: Pick<Page, 'getByRole'>, name: string) => scope.getByRole('combobox', { name, exact: true })
/**
 * owr-s4-31 (the lead's ask: TYPE first, then a late read arrives; the bug GitHub's run 46767739608 met). The page's live stream comes
 * back (its EventSource fires `ready` again — what the browser does after a break; shell/live/bus.ts then tells every screen to read
 * again); the label's re-read is held until a part is typed, then answers. The answer must keep every typed part — before owr-s4-31 a
 * read's answer set the draft again and wiped them. `rememberLiveSources` (an init script, before the page loads) keeps the page's
 * EventSource objects on window so the test can fire that `ready`; the stream itself is the real one.
 */
function rememberLiveSources(): void {
  const Native = window.EventSource
  const sources: EventSource[] = []
  Object.assign(window, { __flowLiveSources: sources })
  window.EventSource = class extends Native {
    constructor(url: string | URL, init?: EventSourceInit) {
      super(url, init)
      sources.push(this)
    }
  } as typeof EventSource
}

async function aLateReadKeepsWhatIsTyped(page: Page, labelId: string): Promise<void> {
  const path = `/api/compliance/labels/${labelId}`
  const mine = (url: URL) => url.pathname === path
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const hold = async (route: Route) => {
    if (route.request().method() === 'GET') await held
    await route.continue()
  }
  await page.route(mine, hold)
  const asked = page.waitForRequest((request) => request.method() === 'GET' && mine(new URL(request.url())))
  const sources = await page.evaluate(() => {
    const all = (window as unknown as { __flowLiveSources?: EventSource[] }).__flowLiveSources ?? []
    // twice: a stream not live yet takes the first `ready` as its first (no re-read); the second is "it came back" (a re-read)
    for (const _ of [1, 2]) for (const source of all) if (source.readyState !== EventSource.CLOSED) source.dispatchEvent(new MessageEvent('ready', { data: '{}' }))
    return all.filter((source) => source.readyState !== EventSource.CLOSED).length
  })
  expect(sources, 'the page keeps its live stream (one EventSource)').toBeGreaterThan(0)
  await asked
  const parts = page.getByRole('textbox', { name: 'Part', exact: true })
  const typed = 'lining, typed during the read' // a part is at most 40 characters
  await parts.nth(1).fill(typed)
  const answered = page.waitForResponse((response) => response.request().method() === 'GET' && mine(new URL(response.url())))
  release()
  await answered
  await expect(parts.nth(1), 'the late answer keeps the part typed while it was on its way').toHaveValue(typed)
  await expect(parts.nth(0), 'and the one typed before it').toHaveValue('shell')
  await page.unroute(mine, hold)
  await parts.nth(1).fill('lining')
}

/**
 * owr-s4-30 (since owr-s4-11 / owr-s4-14c, the product's Compliance tab as the design: the checks, the certificates, the documents, the
 * label template and the tracing sit in the closed "More" card — "Closed to keep the page short"): open it before working in it.
 */
async function openMore(page: Page): Promise<void> {
  const details = page.getByRole('region', { name: 'More', exact: true }).locator('details').first()
  await details.waitFor({ state: 'attached' })
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await press(details.locator('summary').first())
  await expect.poll(() => details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(true)
}

const P = words('products')

export default defineStage({
  proves: 'a certificate covers the style; label template (named on the draft revision, which the production manager then releases); the signed DoC and the user information on file',
  async run(flow) {
    const inspector = await flow.desk('inspector')
    const { page } = inspector
    const styleId = flow.state.style.id as string

    const certificate = await flow.step('the inspector registers GF-CERT-0001 (EN 17092-3 AA, the brand as holder) with its PDF', async () => {
      await inspector.go('/compliance/certificates')
      await press(page.getByRole('button', { name: 'Add certificate' }).first())
      const form = dialog(page)
      await select(form, 'Standard').selectOption('EN 17092-3:2020')
      await box(form, 'Certificate number').fill(CERTIFICATE.number)
      await select(form, 'Holder').selectOption({ label: `Brand · ${CUSTOMER.legalName}` })
      await box(form, 'Notified body').fill('Golden Notified Body (made up)')
      await box(form, 'Its number').fill('0000')
      await box(form, 'Model reference').fill(STYLE.code)
      await pickDate(form, 'Valid from', CERTIFICATE.validFrom)
      await pickDate(form, 'Valid to', CERTIFICATE.validTo)
      await form.locator('input[type="file"]').setInputFiles(pdf('EU type-examination certificate GF-CERT-0001'))
      const made = await answerOf(page, 'POST', /^\/compliance\/certificates$/, () => press(form.getByRole('button', { name: 'Create draft certificate' })))
      await page.waitForURL(/\/compliance\/certificates\/[0-9a-f-]{36}\?tab=coverage/)
      return made.certificate as Record<string, any>
    })
    flow.state.certificate = { id: certificate.id, number: CERTIFICATE.number }

    await flow.step('coverage: the style, every colourway, the whole range; then registered (valid)', async () => {
      await press(page.getByRole('button', { name: 'Add coverage' }).first())
      const form = dialog(page)
      await form.getByRole('searchbox').fill(STYLE.code)
      await form.getByRole('button', { name: new RegExp(STYLE.code) }).or(form.getByRole('radio', { name: new RegExp(STYLE.code) })).first().click()
      await answerOf(page, 'POST', /\/coverage$/, () => press(form.getByRole('button', { name: 'Add coverage' })))
      await expect(page.getByText(`${STYLE.code} is covered.`).first()).toBeVisible()
      await press(page.getByRole('button', { name: 'Register…' }).first())
      await answerOf(page, 'POST', /\/issue$/, () => press(dialog(page).getByRole('button', { name: 'Register certificate' })))
      await expect(page.getByText(/is registered: it covers what it lists/).first()).toBeVisible()
      await flow.shot(page, 'certificate-registered')
    })

    await flow.step('the garment label: composition, animal origin, care; saved and activated', async () => {
      // owr-s4-31: before the page loads, keep its live stream's EventSource (aLateReadKeepsWhatIsTyped fires its `ready`).
      await page.addInitScript(rememberLiveSources)
      await inspector.go(`/compliance/labels?new=1&style=${styleId}`)
      const form = dialog(page)
      await expect(form.getByText(STYLE.code).first()).toBeVisible()
      await answerOf(page, 'POST', /^\/compliance\/labels$/, () => press(form.getByRole('button', { name: 'Create draft label' })))
      await page.waitForURL(/\/compliance\/labels\/[0-9a-f-]{36}/)
      // owr-s4-31: each "Add a part" is seen on the page before the next (a lost click says so here, not at the next field).
      const partBoxes = page.getByRole('textbox', { name: 'Part', exact: true })
      for (const count of [1, 2]) {
        await press(page.getByRole('button', { name: 'Add a part' }))
        await expect(partBoxes, `"Add a part" number ${count} added a part`).toHaveCount(count)
      }
      const parts = [
        ['shell', 'leather (not a textile)'],
        ['lining', 'polyester'],
      ] as const
      for (const [index, [part, fibre]] of parts.entries()) {
        await page.getByRole('textbox', { name: 'Part', exact: true }).nth(index).fill(part)
        await page.getByRole('textbox', { name: 'Fibre', exact: true }).nth(index).fill(fibre)
        await page.getByRole('textbox', { name: 'Share %', exact: true }).nth(index).fill('100')
      }
      await aLateReadKeepsWhatIsTyped(page, /\/compliance\/labels\/([0-9a-f-]{36})/.exec(page.url())![1]!)
      await page.getByRole('switch', { name: 'Contains non-textile parts of animal origin' }).click()
      await select(page, 'Washing').selectOption({ label: 'Do not wash' })
      await select(page, 'Bleaching').selectOption({ label: 'Do not bleach' })
      await select(page, 'Ironing').selectOption({ label: 'Do not iron' })
      await select(page, 'Professional dry cleaning').selectOption({ label: 'Professional dry cleaning in tetrachloroethene (P)' })
      await answerOf(page, 'PATCH', /^\/compliance\/labels\/[0-9a-f-]+$/, () => press(page.getByRole('region', { name: 'Save the draft' }).getByRole('button', { name: 'Save' })))
      await press(page.getByRole('button', { name: words('labels')('action.activate', { revision: 1 }) }).first())
      await answerOf(page, 'POST', /\/activate$/, () => press(dialog(page).getByRole('button', { name: words('labels')('action.activate', { revision: 1 }) })))
      await expect(page.getByText(words('labels')('done.activated', { code: `LBL-${STYLE.code}`, revision: 1 })).first()).toBeVisible()
      await flow.shot(page, 'label-active')
    })

    await flow.step('the label is named on the draft revision (it freezes with the release)', async () => {
      await inspector.go(`/products/styles/${styleId}?tab=compliance`)
      await openMore(page)
      await select(page, P('compliance.label.name')).selectOption({ label: `LBL-${STYLE.code} · ${P('revisions.rev', { revision: 1 })} · ${STYLE.name} garment label` })
      await answerOf(page, 'PUT', /\/revisions\/[0-9a-f-]+\/label$/, () => press(page.getByRole('button', { name: 'Name this label' })))
      await expect(page.getByText(P('notice.labelNamed')).first()).toBeVisible()
    })

    await flow.step('the production manager releases revision 1: the style is active', async () => {
      const manager = await flow.desk('manager')
      await manager.go(`/products/styles/${styleId}?tab=overview`)
      // The page's one press says what it does, "Use version 1…"; its window with every check is the same.
      await press(manager.page.getByRole('button', { name: P('action.release', { revision: 1 }), exact: true }).first())
      await answerOf(manager.page, 'POST', /\/release$/, () => press(dialog(manager.page).getByRole('button', { name: P('release.go', { revision: 1 }) })))
      await expect(manager.page.getByText(P('notice.released', { revision: 1 })).first()).toBeVisible()
      await flow.shot(manager.page, 'style-released')
    })

    await flow.step('the inspector files the signed DoC and the user information, it and en, for the released revision', async () => {
      await inspector.go(`/products/styles/${styleId}?tab=compliance`)
      await openMore(page)
      for (const table of ['EU declaration of conformity (signed)', 'User information leaflet']) {
        for (const language of ['IT', 'EN']) {
          await press(page.getByRole('table', { name: table }).getByRole('button', { name: `Upload the ${language} file` }))
          const form = dialog(page)
          await form.locator('input[type="file"]').setInputFiles(pdf(`${table} ${language} ${STYLE.code} rev 1`))
          // A paper counts at once: it is ticked as the signed one first.
          await form.getByRole('checkbox', { name: /^This is the signed one/ }).check()
          await answerOf(page, 'POST', /\/compliance\/documents\/[0-9a-f-]+\/files\/[0-9a-f-]+\/complete$/, () => press(form.getByRole('button', { name: 'Upload', exact: true })))
          await expect(page.getByText(P('notice.uploaded')).first()).toBeVisible()
        }
      }
      await flow.shot(page, 'compliance-documents')
    })

    const style = (await flow.read(page, `/product/styles/${styleId}`)).style
    expect(style.status).toBe('ACTIVE')
    const { revisions } = await flow.read(page, `/product/styles/${styleId}/revisions`)
    const released = (revisions as Record<string, any>[]).find((entry) => entry.status === 'RELEASED')!
    flow.state.style.revisionId = released.id
    const compliance = (await flow.read(page, `/product/styles/${styleId}/compliance?revisionId=${released.id}`)).compliance
    expect(compliance.blockers ?? []).toEqual([])
    const gate = await flow.write(page, 'POST', '/compliance/certificates/gate', { styleId, colourwayId: style.colourways[0].id, size: '52' })
    expect(gate).toMatchObject({ allowed: true, outcome: 'covered' })
    flow.state.style.colourwayId = style.colourways[0].id
    await flow.settle()
  },
})
