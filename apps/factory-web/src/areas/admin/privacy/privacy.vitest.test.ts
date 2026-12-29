import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { sampleDpiaPaper } from '@nexus/factory-domain/privacy/samples'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { Activity, CompanyOverview, Dpia, Notice } from './api'
import { ACKS_NAMED, designScreen, NOTICES, PORTAL_DRAFT, PORTAL_NOW, REGISTER, WORKER_DRAFT, WORKER_NOW } from './fixtures'
import {
  activityDraftOf,
  activityErrors,
  activityFields,
  activityPatch,
  asksAdviser,
  companyOf,
  csvOf,
  dutiesDone,
  dutyLines,
  DUTY_NOTICE,
  editedLocales,
  emptyActivity,
  languageName,
  KIND_ORDER,
  languagesInOrder,
  missingFromRefusal,
  missingLanguages,
  newNoticeHeld,
  notYetAcknowledged,
  paperHeld,
  privacyCan,
  problemOf,
  publicAddress,
  publishedWords,
  publishHeld,
  refusedForSample,
  registerRows,
  sampleState,
  reviewDefault,
  siteWords,
  storeHeld,
  suggestedLabel,
  viewOf,
  withoutLines,
  writeHref,
  writeOf,
  writeTarget,
} from './model'
import { ShowOneCard } from '../../../lib/one-card/OneCard'
import { paperHtml } from './print-paper'
import { PAPER_CARD } from './view/PrivacyView'
import { depthDutyStates } from './requests/DepthDuties'

// The windows draw in the page's body: here in place, so their words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/**
 * SCR-086 Privacy & notices: the duties in this web's words with their real state, each site's floor gate, the notice
 * rules (languages before Publish, one draft per notice, labels), names only in one notice and only with the manage
 * right, the DPIA's Store rules (factory-domain's), the register form, and every design case drawn in it and en with no
 * key left on screen, the sample texts said at rest.
 */

const MANAGE = privacyCan(['privacy.view', 'privacy.manage', 'files.read', 'files.upload'])
const VIEW = privacyCan(['privacy.view'])

const overview = (extra: Partial<CompanyOverview> = {}): CompanyOverview => ({
  company: { id: 'c1', code: 'DEMO', name: 'Officina Demo' },
  duties: [
    { key: 'register', done: true },
    { key: 'publicNotice', done: true },
    { key: 'staffNotice', done: false },
    { key: 'portalTerms', done: false },
    { key: 'workerNotice', done: true },
    { key: 'dpia', done: true },
  ],
  notices: { WORKER_FLOOR: { id: 'n1', label: '2026-10', publishedAt: null }, OFFICE_STAFF: null, PRIVACY_PUBLIC: { id: 'n2', label: '2026-09', publishedAt: null }, PORTAL_TERMS: null },
  dpia: { id: 'd1', versionNo: 2, signedOn: '2026-09-01', reviewDueOn: '2027-09-01' },
  activities: 3,
  sites: [{ id: 's1', code: 'DN1', name: 'Nord', readyForFloor: false }],
  ...extra,
})

describe('the duties and the floor gate', () => {
  it('says each duty in words with its law, in the design order, from the records (never a tick box)', () => {
    const lines = dutyLines(overview(), '2026-10-30')
    expect(lines.map((line) => line.key)).toEqual(['register', 'publicNotice', 'staffNotice', 'portalTerms', 'dpia', 'workerNotice'])
    expect(lines.find((line) => line.key === 'register')).toMatchObject({ state: 'done', words: { key: 'pv.duty.register.done', params: { count: 3 } }, law: 'pv.duty.register.law', view: 'register' })
    expect(lines.find((line) => line.key === 'staffNotice')).toMatchObject({ state: 'needs', words: { key: 'pv.duty.staffNotice.needs' } })
    expect(lines.find((line) => line.key === 'portalTerms')).toMatchObject({ state: 'needs', words: { key: 'pv.duty.portalTerms.needs' }, gates: 'pv.duty.portalTerms.gates', view: 'notices' })
    expect(dutiesDone(lines)).toEqual({ done: 4, total: 6 })
  })

  it('a missing DPIA or worker notice says what it holds back; a passed review day asks for the review', () => {
    const none = dutyLines(overview({ dpia: null, duties: overview().duties.map((duty) => ({ ...duty, done: duty.key === 'dpia' || duty.key === 'workerNotice' ? false : duty.done })) }), '2026-10-30')
    expect(none.find((line) => line.key === 'dpia')).toMatchObject({ state: 'needs', gates: 'pv.duty.dpia.gates' })
    expect(none.find((line) => line.key === 'workerNotice')).toMatchObject({ state: 'needs', gates: 'pv.duty.workerNotice.gates' })
    const due = dutyLines(overview(), '2027-09-01').find((line) => line.key === 'dpia')!
    expect(due).toMatchObject({ state: 'review', words: { key: 'pv.duty.dpia.review', params: { version: 2, date: '2027-09-01' } } })
    expect(dutiesDone(dutyLines(overview(), '2027-09-01'))).toEqual({ done: 4, total: 6 })
  })

  it('a site waits for the DPIA, the worker notice, else its floor rules (the legal basis)', () => {
    const site = overview().sites[0]!
    expect(siteWords({ ...site, readyForFloor: true }, overview())).toEqual([{ key: 'pv.site.ready' }])
    expect(siteWords(site, overview())).toEqual([{ key: 'pv.site.noBasis' }])
    expect(siteWords(site, overview({ dpia: null, notices: { ...overview().notices, WORKER_FLOOR: null } }))).toEqual([{ key: 'pv.site.noDpia' }, { key: 'pv.site.noNotice' }])
  })

  it('reads the list and the company from the address, the session, else the first one', () => {
    expect(viewOf('dpia')).toBe('dpia')
    expect(viewOf('nope')).toBe('notices')
    const companies = [{ id: 'a', code: 'A', name: 'A' }, { id: 'b', code: 'B', name: 'B' }]
    expect(companyOf(companies, 'b', 'a')).toBe('b')
    expect(companyOf(companies, 'zzz', 'a')).toBe('a')
    expect(companyOf(companies, null, null)).toBe('a')
    expect(companyOf([], null, 'a')).toBeNull()
  })
})

describe('notices', () => {
  it('names each language in its own words, Italian and English first', () => {
    expect(languageName('it')).toBe('Italiano')
    expect(languageName('en')).toBe('English')
    expect(languageName('ro')).toBe('Română')
    expect(languagesInOrder([{ locale: 'ro' }, { locale: 'en' }, { locale: 'it' }, { locale: 'ar' }])).toEqual(['it', 'en', 'ar', 'ro'])
  })

  it('a draft needs Italian, and the worker notice English too, as text before it is published (factory-domain\'s rule)', () => {
    expect(missingLanguages(WORKER_DRAFT)).toEqual(['en'])
    expect(missingLanguages(WORKER_NOW)).toEqual([])
    expect(missingLanguages({ ...WORKER_DRAFT, kind: 'OFFICE_STAFF' })).toEqual([])
    expect(publishHeld(WORKER_DRAFT, MANAGE, false)).toMatchObject({ key: 'pv.held.missing', params: { languages: 'English' } })
    const complete: Notice = { ...WORKER_DRAFT, languages: [...WORKER_DRAFT.languages, { locale: 'en', body: 'SAMPLE', hasText: true, fileId: null, sha256: 'b'.repeat(64) }] }
    expect(publishHeld(complete, MANAGE, false)).toBeNull()
    expect(publishHeld(complete, MANAGE, true)).toEqual({ key: 'pv.held.unsaved' })
    expect(publishHeld(complete, VIEW, false)).toEqual({ key: 'pv.held.manage' })
    expect(publishHeld(WORKER_NOW, MANAGE, false)).toEqual({ key: 'pv.held.notDraft' })
  })

  it('a refused publish names the missing languages from the API\'s issue paths, never its English', () => {
    const refused = new ApiError('conflict', 409, 'invalid_state', 'Version 2026-11 cannot be published yet.', null, [{ path: 'texts/en', message: 'Write the English text first…' }])
    expect(missingFromRefusal(refused)).toEqual(['en'])
    expect(missingFromRefusal(new ApiError('conflict', 409, 'conflict', 'A later version…'))).toBeNull()
    expect(problemOf(new ApiError('unavailable', 503, 'not_ready', 'x'))).toBe('pv.problem.unavailable')
  })

  it('one draft per notice; the label is free and at most 40 characters; this month is suggested', () => {
    expect(newNoticeHeld({ kind: 'WORKER_FLOOR', label: '2026-12', copyTexts: true }, NOTICES, MANAGE)).toEqual({ key: 'pv.held.draftExists', params: { label: '2026-11' } })
    expect(newNoticeHeld({ kind: 'OFFICE_STAFF', label: '2026-10', copyTexts: true }, NOTICES, MANAGE)).toEqual({ key: 'pv.held.labelTaken', params: { label: '2026-10' } })
    expect(newNoticeHeld({ kind: 'OFFICE_STAFF', label: ' ', copyTexts: true }, NOTICES, MANAGE)).toEqual({ key: 'pv.held.label' })
    expect(newNoticeHeld({ kind: 'OFFICE_STAFF', label: '2026-11', copyTexts: true }, NOTICES, MANAGE)).toBeNull()
    expect(newNoticeHeld({ kind: 'OFFICE_STAFF', label: '2026-11', copyTexts: true }, NOTICES, VIEW)).toEqual({ key: 'pv.held.manage' })
    expect(suggestedLabel(['2026-09'], '2026-10-30')).toBe('2026-10')
    expect(suggestedLabel(['2026-10', '2026-10-2'], '2026-10-30')).toBe('2026-10-3')
  })

  it('the portal rules are a notice like the others: a link opens the window to write them, their draft, or the version in force', () => {
    expect(KIND_ORDER).toContain('PORTAL_TERMS')
    expect(DUTY_NOTICE.portalTerms).toBe('PORTAL_TERMS')
    expect(writeHref('/w/DEMO', 'c1', 'PORTAL_TERMS')).toBe('/w/DEMO/admin/privacy?company=c1&write=PORTAL_TERMS')
    expect([writeOf('PORTAL_TERMS'), writeOf('nope'), writeOf(null)]).toEqual(['PORTAL_TERMS', null, null])
    expect(writeTarget([], 'PORTAL_TERMS')).toEqual({ fresh: 'PORTAL_TERMS' })
    expect(writeTarget([PORTAL_NOW], 'PORTAL_TERMS')).toEqual({ open: PORTAL_NOW.id })
    expect(writeTarget([PORTAL_NOW, PORTAL_DRAFT], 'PORTAL_TERMS')).toEqual({ open: PORTAL_DRAFT.id })
  })

  it('a first draft has its sample texts: it may be published at once, and the line "Sample" goes out of every language in one press', () => {
    expect(missingLanguages(PORTAL_DRAFT)).toEqual([])
    expect(publishHeld(PORTAL_DRAFT, MANAGE, false)).toBeNull()
    expect(sampleState(PORTAL_DRAFT, {})).toBe('line')
    const out = withoutLines(PORTAL_DRAFT, {})
    expect(out.map((text) => text.locale)).toEqual(['it', 'en'])
    // Without its line it is still our sample, word for word: the window says so until somebody changes it.
    expect(sampleState(PORTAL_DRAFT, Object.fromEntries(out.map((text) => [text.locale, text.body])))).toBe('old')
    expect(sampleState(PORTAL_DRAFT, Object.fromEntries(out.map((text) => [text.locale, `${text.body}\n\n8.`])))).toBeNull()
    // What somebody typed counts before what is saved; a text without the line is left alone.
    expect(withoutLines(PORTAL_DRAFT, { it: 'Le nostre regole' }).map((text) => text.locale)).toEqual(['en'])
    expect(sampleState(WORKER_NOW, {})).toBe('old')
    expect(sampleState({ ...WORKER_NOW, languages: [] }, { it: 'Il nostro testo' })).toBeNull()
  })

  it('a sample asks one thing before it is published; a changed text asks nothing', () => {
    expect(asksAdviser(PORTAL_DRAFT)).toBe(true)
    const bare = { ...PORTAL_DRAFT, languages: PORTAL_DRAFT.languages.map((language) => ({ ...language, body: withoutLines(PORTAL_DRAFT, {}).find((text) => text.locale === language.locale)!.body })) }
    expect(asksAdviser(bare)).toBe(true)
    expect(sampleState(bare, {})).toBe('old')
    expect(asksAdviser({ ...bare, languages: bare.languages.map((language) => ({ ...language, body: `${language.body}\n\n8.` })) })).toBe(false)
    expect(asksAdviser(PORTAL_NOW)).toBe(false)
    expect(refusedForSample(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'sample', message: 'x' }]))).toBe(true)
    expect(refusedForSample(new ApiError('conflict', 409, 'conflict', 'x'))).toBe(false)
  })

  it('the letter to the workers says which language came on with it, and where', () => {
    expect(publishedWords(WORKER_NOW, [])).toEqual({ key: 'pv.done.published.WORKER_FLOOR', params: { label: WORKER_NOW.label } })
    expect(publishedWords(WORKER_NOW, [{ site: 'Seed plant', locales: ['ur'] }])).toEqual({ key: 'pv.done.publishedLanguages', params: { label: WORKER_NOW.label, languages: 'اردو', sites: 'Seed plant' } })
  })

  it('knows which typed texts are not saved yet', () => {
    expect(editedLocales(WORKER_DRAFT, { it: WORKER_DRAFT.languages[0]!.body!, en: 'SAMPLE' })).toEqual(['en'])
  })

  it('a paper copy: the worker notice in force, a worker who has not acknowledged it, a language of it', () => {
    const waiting = notYetAcknowledged(ACKS_NAMED.people)
    expect(waiting.map((person) => person.displayName)).toEqual(['Elena Modello', 'Fabio Saggio', 'Gina Test'])
    expect(paperHeld(WORKER_NOW, ACKS_NAMED, MANAGE, { workerId: '', locale: 'it' })).toEqual({ key: 'pv.held.pickWorker' })
    expect(paperHeld(WORKER_NOW, ACKS_NAMED, MANAGE, { workerId: waiting[0]!.id, locale: 'de' })).toEqual({ key: 'pv.held.pickLanguage' })
    expect(paperHeld(WORKER_NOW, ACKS_NAMED, MANAGE, { workerId: waiting[0]!.id, locale: 'ro' })).toBeNull()
    expect(paperHeld(WORKER_DRAFT, ACKS_NAMED, MANAGE, { workerId: waiting[0]!.id, locale: 'it' })).toEqual({ key: 'pv.held.paperInForce' })
    expect(paperHeld(WORKER_NOW, { ...ACKS_NAMED, people: null }, VIEW, { workerId: 'x', locale: 'it' })).toEqual({ key: 'pv.held.manage' })
  })

  it('the public notice lives at /privacy/<company id> on this web', () => {
    expect(publicAddress('https://fabbrica.example.com/', 'c1')).toBe('https://fabbrica.example.com/privacy/c1')
  })
})

describe('the DPIA', () => {
  const draft: Dpia = { id: 'd2', companyId: 'c1', versionNo: 2, scope: 'SAMPLE', status: 'DRAFT', fileId: null, fileSha256: null, signedByName: null, signedOn: null, reviewDueOn: null, storedAt: null, supersededAt: null, version: 1 }
  const form = { signedByName: 'Alex Demo', signedOn: '2026-10-29', reviewDueOn: '2027-10-29' }
  it('Store waits for the signed PDF, the signer and the days (factory-domain\'s rules), in this page\'s words', () => {
    expect(storeHeld(draft, form, MANAGE, '2026-10-30')).toEqual({ key: 'pv.held.dpiaPdf' })
    const withPdf = { ...draft, fileId: 'f1', fileSha256: 'a'.repeat(64) }
    expect(storeHeld(withPdf, form, MANAGE, '2026-10-30')).toBeNull()
    expect(storeHeld(withPdf, { ...form, signedByName: ' ' }, MANAGE, '2026-10-30')).toEqual({ key: 'pv.held.dpiaSigner' })
    expect(storeHeld(withPdf, { ...form, signedOn: '2026-11-02' }, MANAGE, '2026-10-30')).toEqual({ key: 'pv.held.dpiaSignedOn' })
    expect(storeHeld(withPdf, { ...form, reviewDueOn: '2026-10-01' }, MANAGE, '2026-10-30')).toEqual({ key: 'pv.held.dpiaReview' })
    expect(storeHeld(withPdf, { ...form, signedOn: '' }, MANAGE, '2026-10-30')).toEqual({ key: 'pv.held.dpiaSignedOnMissing' })
    expect(storeHeld(null, form, MANAGE, '2026-10-30')).toEqual({ key: 'pv.held.noDraft' })
    expect(storeHeld(withPdf, form, VIEW, '2026-10-30')).toEqual({ key: 'pv.held.manage' })
    expect(reviewDefault('2026-10-29')).toBe('2027-10-29')
  })
})

describe('the record of processing activities', () => {
  it('a new activity says each missing field in our words; lists are one per line, trimmed, no repeats', () => {
    const errors = activityErrors({ ...emptyActivity(), code: 'bad code', name: 'Spedizioni' }, true)
    expect(errors).toMatchObject({ code: 'pv.form.codeRule', purpose: 'pv.form.required', dataSubjects: 'pv.form.atLeastOne', dataCategories: 'pv.form.atLeastOne' })
    expect(errors.name).toBeUndefined()
    expect(activityFields({ ...emptyActivity(), dataSubjects: ' Lavoratori \n\nLavoratori\nVisitatori' }).dataSubjects).toEqual(['Lavoratori', 'Visitatori'])
  })

  it('an edit sends only what changed (none: nothing)', () => {
    const activity = REGISTER[0]!
    expect(activityPatch(activity, activityDraftOf(activity))).toBeNull()
    expect(activityPatch(activity, { ...activityDraftOf(activity), retention: '5 anni', processors: 'Hosting Demo — UE (Amsterdam)\nArchivio file Demo — UE' })).toEqual({ retention: '5 anni', processors: ['Hosting Demo — UE (Amsterdam)', 'Archivio file Demo — UE'] })
    expect(activityErrors(activityDraftOf(activity), false)).toEqual({})
  })

  it('lists in use by default, archived on ask, by code', () => {
    expect(registerRows(REGISTER, 'ACTIVE').map((row: Activity) => row.code)).toEqual(['CUSTOMER-MAIL', 'FLOOR-SCANS', 'STAFF-AUDIT'])
    expect(registerRows(REGISTER, 'ARCHIVED').map((row) => row.code)).toEqual(['OLD-PAPER'])
    expect(registerRows(REGISTER, 'all')).toHaveLength(4)
    expect(csvOf(['code', 'name'], [['=SUM(1)', 'a;b']])).toBe('code;name\n\'=SUM(1);"a;b"')
  })
})

const LEFT_KEY = /\b(?:page|duty|duties|site|floor|views|keys|list|common|kind|status|notices|col|notice|ack|paper|newNotice|dpia|dpiaStatus|register|activityStatus|form|archive|held|stepUp|done|problem|sample|live)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/

function render(model: unknown, locale: (typeof LOCALES)[number]): string {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model }))).replace(/<!-- -->/g, '')
}
const draw = (id: string, locale: (typeof LOCALES)[number] = 'en') => render(designScreen.cases.find((item) => item.id === id)!.model, locale)

describe('the paper on work data, asked alone ("Get the factory ready")', () => {
  const alone = (id: string, locale: (typeof LOCALES)[number] = 'en') => {
    const View = designScreen.view as ComponentType<{ model: unknown }>
    const { model } = designScreen.cases.find((item) => item.id === id)!
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'factory-setup']) }, createElement(ShowOneCard, { card: PAPER_CARD, children: createElement(View, { model }) }))).replace(/<!-- -->/g, '')
  }

  it('first: what it is, print, sign, upload, later; no other duty, no list, no number of a law', () => {
    const page = alone('paper-first')
    const order = ['Paper on work data', 'Print to sign', 'Sign it', 'Upload the signed one', 'Later, back to the list'].map((words) => page.indexOf(words))
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(order[0]).toBeGreaterThan(0)
    expect(page).not.toMatch(/Do it|Record of processing|Public privacy notice|New notice version|GDPR|DPIA/)
    // It stays a sample that an adviser reads, and the page says what waits for it.
    expect(page).toContain('let your adviser read it before you sign')
    expect(page).toContain('no garment label prints')
    // Who signed and when is asked once there is a paper.
    expect(page).not.toContain('Keep the signed paper')
    expect(page.match(/href="[^"]*\/admin\?show=points"/g)).toHaveLength(2)
  })

  it('uploaded: who signed it, when, and one press keeps it; kept: it says so and leads back', () => {
    const uploaded = alone('paper-uploaded')
    expect(uploaded.match(/<button[^>]*>(?:(?!<\/button>).)*Keep the signed paper/)?.[0]).not.toContain('aria-disabled="true"')
    expect(alone('owner')).toMatch(/The signed paper is here: [^<]+/)
    expect(alone('owner')).not.toContain('Upload the signed one')
    for (const locale of LOCALES) for (const id of ['paper-first', 'paper-uploaded', 'owner', 'read-only']) expect(alone(id, locale), `${id} ${locale}`).not.toMatch(/\b(?:workPaper|dpia|held|point|act)\.[a-zA-Z]+/)
  })

  it('nothing could be read, not even the companies: it says so with "Try again", and never stays grey', () => {
    const page = alone('paper-unread')
    expect(page).toMatch(/<button[^>]*>[^]*?Try again/)
    expect(page).not.toMatch(/nds-skeleton|Print to sign/)
    expect(alone('paper-unread', 'it')).toMatch(/<button[^>]*>[^]*?Riprova/)
  })

  it('names the company whose paper it is, before anybody uploads', () => {
    expect(alone('paper-first')).toMatch(/Company: [^<{]+</)
    expect(alone('paper-first', 'it')).toMatch(/Società: [^<{]+</)
    // Not said where no company could be read.
    expect(alone('paper-unread')).not.toContain('Company: ')
  })

  it('who may not keep it uploads nothing, and the page itself is as it was', () => {
    expect(alone('read-only').includes('type="file"')).toBe(false)
    expect(draw('empty')).toContain('Record of processing')
  })
})

describe('SCR-086 draws every case in both languages with no key left on screen', () => {
  it('has every state and role case', () => {
    const ids = designScreen.cases.map((item) => item.id)
    for (const id of ['owner', 'admin', 'read-only', 'sales', 'loading', 'error', 'empty', 'notice-draft', 'notice-published', 'publish-refused', 'step-up', 'dpia-stored', 'dpia-none', 'register-edit', 'archive']) expect(ids).toContain(id)
  })
  for (const locale of LOCALES) {
    it(`in ${locale}`, () => {
      for (const item of designScreen.cases) {
        const html = render(item.model, locale)
        expect(html.length, item.id).toBeGreaterThan(500)
        expect(html.match(LEFT_KEY)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
      }
    })
  }

  it('says the sample texts at rest, the duties, and the floor gate in words', () => {
    const owner = draw('owner')
    expect(owner).toContain('SAMPLE texts until the privacy consultant writes the real ones')
    expect(owner).toContain('6 of 6 privacy duties done')
    expect(owner).toContain('GDPR art. 35: before the processing starts')
    expect(owner).toContain('The site names workers in its floor records, but no legal basis is on record.')
    expect(draw('owner', 'it')).toContain('testi di ESEMPIO')
    expect(draw('empty')).toContain('No worker notice yet: floor sign-in waits for one.')
    expect(draw('empty')).toContain('Floor sign-in stays off until the DPIA is stored.')
  })

  it('gh-b-32 (V01-P17): the head counts the data-request and retention lines the card lists too', () => {
    const owner = designScreen.cases.find((item) => item.id === 'owner')!.model
    // A late data request is to do; retention rules that only report are a review (done, as a due DPIA review).
    const html = render({ ...owner, model: { ...owner.model, moreDuties: depthDutyStates({ requests: { open: 1, late: 1 }, retention: { rules: 6, applying: 0 } }) } }, 'en')
    expect(html).toContain('7 of 8 privacy duties done')
    expect(dutiesDone([{ state: 'done' }, { state: 'needs' }, { state: 'review' }])).toEqual({ done: 2, total: 3 })
  })

  it('the portal rules have their row, their duty and their window, with a sample in it', () => {
    const owner = draw('owner')
    expect(owner).toContain('Rules of the portal')
    expect(owner).toContain('In the portal, at the first visit')
    const empty = draw('empty')
    expect(empty).toContain('Nobody outside can be invited to the portal before they are published.')
    const fresh = draw('new-portal-rules')
    expect(fresh).toMatch(/<option value="PORTAL_TERMS"[^>]*>Portal rules</)
    expect(fresh).toContain('Start with a sample text')
    expect(draw('new-notice')).toContain('Start from the texts in force')
    // The window is called what the press that opened it says, in the factory's list too.
    expect(draw('new-portal-rules')).toContain('>Rules of the portal<')
    expect(draw('new-notice')).toContain('New version: Staff notice')
    for (const locale of ['en', 'it'] as const) for (const [kind, point] of [['WORKER_FLOOR', 'letter'], ['PORTAL_TERMS', 'portalRules']] as const) expect(CATALOGUE[locale]!.privacy![`pv.newNotice.name.${kind}`]).toContain(CATALOGUE[locale]!['factory-setup']![`point.${point}`])
    const draft = draw('portal-rules-draft')
    for (const words of ['Sample. Let your adviser read it.', 'Our adviser read it: take the line out', 'The rules of the portal of Officina Demo', 'Le regole del portale di Officina Demo']) expect(draft, words).toContain(words)
    expect(draw('portal-rules')).not.toContain('Only counts')
    const ask = draw('portal-rules-ask')
    for (const words of ['This is a sample. Did an adviser read it?', 'Yes, publish', 'Publish it anyway']) {
      expect(ask, words).toContain(words)
      // The question and its two answers stand there from the first: no press only to be asked.
      expect(draft, words).toContain(words)
    }
    expect(draft).toContain('Delete draft')
    // The two answers publish it: no third button beside them.
    expect(draft).not.toMatch(/<button[^>]*>Publish (?!it anyway)/)
    expect(draw('sample-in-force')).toMatch(/Portal rules[\s\S]*Sample text/)
    expect(owner).not.toContain('>Sample text<')
  })

  it('the worker versions are the list frame; counts, never a name, in the list', () => {
    const owner = draw('owner')
    expect(owner).toContain('3 versions')
    expect(owner).toContain('aria-label="Keyboard keys of this list"')
    expect(owner).not.toContain('Anna Esempio')
    expect(draw('selected')).toContain('2 selected')
  })

  it('the paper on work data has a text to print and sign while none is stored; a stored one needs none', () => {
    expect(draw('dpia-none')).toContain('Print a sample to sign')
    expect(draw('dpia-stored')).not.toContain('Print a sample to sign')
    const html = paperHtml(sampleDpiaPaper('en', 'Seed & Sons'))
    expect(html).toContain('<p class="line">Sample. Let your adviser read it before you use it.</p><h1>Impact assessment on the data of the people who work at Seed &amp; Sons</h1>')
    expect(html).toMatch(/Signature: _+<\/p>/)
    expect(html).not.toContain('\n')
  })

  it('who may: read-only has no New version; sales sees which right is missing', () => {
    expect(draw('owner')).toContain('New notice version')
    expect(draw('read-only')).not.toContain('New notice version')
    expect(draw('sales')).toContain('See privacy &amp; notices')
  })
})
