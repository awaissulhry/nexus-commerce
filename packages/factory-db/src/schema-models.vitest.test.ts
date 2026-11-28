import { describe, expect, it } from 'vitest'
import { Prisma } from './generated/prisma/client'
import { parseSchema, SchemaReadError } from './schema-models'
import { loadSchema } from './tools'

describe('the schema reader', () => {
  it('reads the same models and columns as the client Prisma generates', () => {
    const models = loadSchema()
    const namespace = Prisma as unknown as Record<string, Record<string, string>>
    expect(models.map((model) => model.name).sort()).toEqual(Object.values(Prisma.ModelName).sort())
    for (const model of models) {
      expect(model.columns, model.name).toEqual(Object.values(namespace[`${model.name}ScalarFieldEnum`] ?? {}))
      expect(model.table).toBe(model.name)
    }
  })

  it('reads relations, native types, defaults and unique keys', () => {
    const station = loadSchema().find((model) => model.name === 'Station')!
    expect(station.file).toBe('_core.prisma')
    // owb-fl0 (schema wave "floor baskets 2", PL-schema § 5A): + floorSessions, the phone sessions whose department pick took it.
    expect(station.fields.filter((field) => field.relation).map((field) => field.name)).toEqual(['site', 'line', 'workCentre', 'labelPrinter', 'devices', 'cutLogs', 'operationScans', 'cutOrders', 'repairReworks', 'machines', 'maintenanceRequests', 'incidents', 'scanCorrectionRequests', 'scanRefusals', 'checklistResults', 'offStandardEntries', 'helpCalls', 'dispatchAssignments', 'refusedActions', 'floorSessions'])
    expect(station.fields.find((field) => field.name === 'lineId')).toMatchObject({ type: 'String', nativeType: 'Uuid', optional: true })
    expect(station.fields.find((field) => field.name === 'workCentreId')).toMatchObject({ type: 'String', nativeType: 'Uuid', optional: false })
    expect(station.fields.find((field) => field.name === 'tenantId')?.defaultValue).toMatch(/^dbgenerated\(".*factory\.tenant_id.*"\)$/)
    expect(station.uniques).toEqual([['id'], ['tenantId', 'siteId', 'code'], ['tenantId', 'siteId', 'id']])
  })

  it('honours @map and @@map, and ignores comments but not strings that look like them', () => {
    const [model] = parseSchema([
      {
        file: 'x.prisma',
        text: [
          'model Thing { // a comment {',
          '  id   String @id @map("thing_id") /// doc { }',
          '  url  String @default("https://example.test/{a}") // "quoted"',
          '  kind Kind?',
          '  tags String[]',
          '  @@unique([url(sort: Desc), kind])',
          '  @@map("things")',
          '}',
          'enum Kind { A B }',
        ].join('\n'),
      },
    ])
    expect(model).toMatchObject({ name: 'Thing', table: 'things', columns: ['thing_id', 'url', 'kind', 'tags'] })
    expect(model?.uniques).toEqual([['thing_id'], ['url', 'kind']])
    expect(model?.fields.find((field) => field.name === 'url')?.defaultValue).toBe('"https://example.test/{a}"')
    expect(model?.fields.find((field) => field.name === 'tags')?.list).toBe(true)
  })

  it('reads the tags of each field\'s doc comment, not the model\'s, and not across a blank line', () => {
    const [model] = parseSchema([
      {
        file: 'x.prisma',
        text: [
          '/// @append-only',
          'model Thing {',
          '  id    String @id',
          '  /// The price the customer pays.',
          '  /// @grain   price',
          '  price Int',
          '  /// @internal for the office',
          '  // a plain comment',
          '  note  String?',
          '  /// @grain cost',
          '',
          '  other Int',
          '}',
        ].join('\n'),
      },
    ])
    expect(Object.fromEntries(model!.fields.map((field) => [field.name, field.tags]))).toEqual({
      id: [],
      price: ['@grain price'],
      note: ['@internal for'],
      other: [],
    })
    const link = loadSchema().find((entry) => entry.name === 'OneOffLink')!
    expect(link.fields.find((field) => field.name === 'note')?.tags).toEqual(['@internal'])
  })

  it.each([
    ['a composite type', 'type Address { city String }'],
    ['a view', 'view Totals { id String @unique }'],
    ['@@schema', 'model A { id String @id\n @@schema("other") }'],
    ['@ignore', 'model A { id String @id\n x String @ignore }'],
    ['@@ignore', 'model A { id String @id\n @@ignore }'],
    ['a model defined twice', 'model A { id String @id }\nmodel A { id String @id }'],
    ['an unreadable field line', 'model A { id String @id\n = broken }'],
  ])('refuses %s instead of skipping it', (_label, text) => {
    expect(() => parseSchema([{ file: 'x.prisma', text }])).toThrow(SchemaReadError)
  })
})
