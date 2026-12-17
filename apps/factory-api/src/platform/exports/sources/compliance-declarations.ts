import { DECLARATIONS_VIEW } from '@nexus/factory-domain/compliance/declarations/permissions'
import { DECLARATION_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance'
import { listDeclarations, type DeclarationRowView } from '../../../modules/compliance/declarations/read'
import { barTermWith, defineExportSource } from '../source'

/**
 * Compliance › Declarations & instructions (`/compliance/declarations`, the declarations grid of SCR-052; B-W2b-268 on B-W2b-257's
 * read; design "Export ▾ (This view (CSV))"): every DoC and user-information leaflet as the list shows them, through the module's
 * own read (compliance.certificates.view over their companies). The address is the list's: N33 `?f=` (the filter bar; the older
 * `?kind=`, `?status=`, `?origin=`, `?language=` are read into it), `?tile=`, `?q=`; every document, past the page's 500. No money; a person's name only as the signatory a declaration prints.
 */

const PAGE = 500
const TILE_STATUS: Readonly<Record<string, string>> = { issued: 'ISSUED', drafts: 'DRAFT' }
type Query = { readonly f?: string | undefined; readonly recent?: 'SUPERSEDED'; readonly q?: string }

export const complianceDeclarations = defineExportSource<Query, DeclarationRowView>({
  listKey: 'compliance.declarations',
  permission: DECLARATIONS_VIEW,
  query(address) {
    const tile = address.get('tile') ?? ''
    const q = (address.get('q') ?? '').trim()
    const older = (key: string) => address.get(key)?.trim() || null
    return {
      f: barTermWith(address, DECLARATION_FILTERS, { kind: older('kind'), status: TILE_STATUS[tile] ?? older('status'), origin: older('origin'), language: older('language') }),
      ...(tile === 'supersededIn30Days' ? { recent: 'SUPERSEDED' as const } : {}),
      ...(q && q.length <= 100 ? { q } : {}),
    }
  },
  async read(caller, query, cursor) {
    const skip = cursor ? Number(cursor) : 0
    const answer = await listDeclarations(caller, { ...query, limit: PAGE, skip })
    return { rows: answer.declarations, next: answer.more ? String(skip + PAGE) : null }
  },
  columns: {
    style: { value: (row) => `${row.style.code} · ${row.style.name}` },
    kind: { value: (row, words) => words(`kind.${row.kind}`) },
    language: { value: (row) => row.language.toUpperCase() },
    number: { value: (row) => row.number },
    revision: { value: (row) => row.revision },
    status: { value: (row, words) => words(`status.${row.status}`) },
    origin: { value: (row, words) => words(`origin.${row.origin}`) },
    translation: { value: (row, words) => (row.translationStatus ? words(`translation.${row.translationStatus}`) : null) },
    certificate: { value: (row) => row.certificate?.number ?? null },
    maker: { value: (row) => row.maker.name },
    standards: { value: (row) => row.standards.join(', ') },
    signedBy: { value: (row) => [row.signedByName, row.signedPlace, row.signedOn].filter(Boolean).join(' · ') || null },
    batches: { value: (row) => row.batches },
    public: { value: (row, words) => words(row.kind === 'DECLARATION_OF_CONFORMITY' && row.origin === 'SIGNED' && row.status === 'ISSUED' ? 'public.live' : 'public.not') },
    markets: { value: (row) => row.marketsNeeding.join(', ') },
  },
  words: {
    it: {
      'kind.DECLARATION_OF_CONFORMITY': 'Dichiarazione UE di conformità',
      'kind.USER_INFORMATION': "Istruzioni per l'uso",
      'status.DRAFT': 'Bozza',
      'status.ISSUED': 'Emessa',
      'status.SUPERSEDED': 'Sostituita',
      'status.WITHDRAWN': 'Ritirata',
      'origin.SIGNED': 'Firmata (caricata)',
      'origin.GENERATED': 'Generata (bozza fino alla verifica)',
      'translation.DRAFT': 'Da verificare',
      'translation.IN_TRANSLATION': 'In traduzione',
      'translation.CHECKED': 'Verificata',
      'public.live': 'Pubblicata',
      'public.not': 'Non sulla pagina pubblica',
    },
    en: {
      'kind.DECLARATION_OF_CONFORMITY': 'EU declaration of conformity',
      'kind.USER_INFORMATION': 'User information',
      'status.DRAFT': 'Draft',
      'status.ISSUED': 'Issued',
      'status.SUPERSEDED': 'Superseded',
      'status.WITHDRAWN': 'Withdrawn',
      'origin.SIGNED': 'Signed (uploaded)',
      'origin.GENERATED': 'Generated (draft until checked)',
      'translation.DRAFT': 'Ready to check',
      'translation.IN_TRANSLATION': 'In translation',
      'translation.CHECKED': 'Checked',
      'public.live': 'Published',
      'public.not': 'Not on the public page',
    },
  },
})
