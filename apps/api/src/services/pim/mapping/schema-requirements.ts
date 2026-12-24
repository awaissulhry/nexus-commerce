import { createHash } from 'node:crypto'
import { Ajv2019 } from 'ajv/dist/2019.js'
import addFormats from 'ajv-formats'
import type { ValidateFunction } from 'ajv'
import type { ChannelSpec, ChannelFieldSpec } from '../channel-specs/types.js'
import { isPresent } from '../resolve-channel-field.js'
import { addAmazonVocabulary } from './amazon-schema-vocabulary.js'
import { isBlankValue } from '../sheet-values.js'
import { selectorAutoValue } from '../channel-specs/amazon.js'
import { offListMessage } from '@nexus/shared/off-list-message'

type Node = Record<string, any>
const serializedValue = (value: unknown) => !isBlankValue(value)
interface SchemaEngine { validate: ValidateFunction; ajv: Ajv2019 }
/** The engine of a schema object already met; and the engines themselves, by the schema's CONTENT. Every read parses the
 *  category's schema anew, so an engine kept by object alone was compiled again for every read. A schema that cannot be
 *  compiled keeps its reason: it was tried again for EVERY row, 8 of the 10 seconds a person waited for the Amazon sheet of
 *  150 rows (measured 2026-12-24). The least recently used one goes first. */
const engineOf = new WeakMap<object, SchemaEngine | Error>()
const engines = new Map<string, SchemaEngine | Error>()
const ENGINES_KEPT = 12
const specs = new WeakMap<object, ChannelSpec>()
export function registerCatalogueSchema(catalogue: object, spec: ChannelSpec | null | undefined) {
  if (spec?.validationSchema) specs.set(catalogue, spec)
}

/** Rebuild the schema's attribute envelopes from its leaf paths. Selectors are
 * schema-owned constants, never copied from another market or guessed from labels. */
export function attributesFromCells(spec: ChannelSpec, values: Record<string, unknown>): Record<string, unknown> {
  const root = spec.validationSchema as Node | undefined
  if (!root) return {}
  const deref = (node: Node): Node => {
    if (typeof node?.$ref !== 'string' || !node.$ref.startsWith('#/')) return node ?? {}
    return node.$ref.slice(2).split('/').reduce((v: any, k: string) => v?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root) ?? node
  }
  const output: Record<string, unknown> = {}
  for (const attribute of Object.keys(root.properties ?? {})) {
    const fields = spec.fields.filter(f => f.attribute === attribute && serializedValue(values[f.key]))
    if (!fields.length) continue
    const build = (raw: Node, path: string[], index?: number): unknown => {
      const node = deref(raw)
      const matches = fields.filter(f => path.every((p, i) => f.path[i] === p) || (path.at(-1) === 'value' && f.path.join('/') === path.slice(0, -1).join('/')))
      const exact = fields.find(f => f.path.join('/') === path.join('/'))
      if (!matches.length && !exact) return undefined
      const read = (field: ChannelFieldSpec) => {
        const value = values[field.key]
        return index !== undefined && Array.isArray(value) ? value[index] : value
      }
      if (node.type === 'array') {
        // One flattened list cannot describe two independent nested array axes.
        if (index !== undefined && matches.some(f => Array.isArray(values[f.key]) && (values[f.key] as unknown[]).length > 1)) {
          throw new Error(`Nested repeated values in ${attribute} cannot be edited with Information’s flattened controls. The saved structure is preserved.`)
        }
        const length = Math.max(0, ...matches.map(f => Array.isArray(values[f.key]) ? (values[f.key] as unknown[]).length : 1))
        return Array.from({ length }, (_, i) => build(node.items ?? {}, path, i))
      }
      if (node.type === 'object' || node.properties) {
        const object: Record<string, unknown> = {}
        for (const [key, child] of Object.entries(node.properties ?? {})) {
          const definition = deref(child as Node)
          let value: unknown
          if (key === 'value' && exact && exact.shape !== 'measure') value = read(exact)
          else if (['marketplace_id', 'language_tag'].includes(key) || (fields.some(f => f.selectors?.includes(key)) && !fields.some(f => f.path.join('/') === [...path, key].join('/')))) {
            value = selectorAutoValue(definition)
            if (value !== undefined && definition.enum && !definition.enum.includes(value)) throw new Error(`The schema has an invalid ${key} selector for ${attribute}.`)
          } else if (exact?.shape === 'measure' && ['value', 'unit'].includes(key)) {
            const measure = read(exact) as Record<string, unknown> | null
            value = measure?.[key]
          } else if (key === 'value' && exact) value = read(exact)
          else value = build(definition, [...path, key], index)
          if (serializedValue(value)) object[key] = value
        }
        return Object.keys(object).length ? object : undefined
      }
      return exact ? read(exact) : undefined
    }
    const value = build(root.properties[attribute], [])
    if (serializedValue(value)) output[attribute] = value
  }
  return output
}

function compiledEngine(schema: Node): SchemaEngine | Error {
  try {
    // Amazon extends draft 2019-09 with presentation annotations. Core conditional
    // semantics stay intact; no coercion, defaults, removal or network schema loads.
    const ajv = new Ajv2019({ strict: false, allErrors: true, validateSchema: false })
    addFormats(ajv)
    addAmazonVocabulary(ajv)
    ajv.addSchema(schema, 'information')
    return { validate: ajv.getSchema('information')!, ajv }
  } catch (error) {
    return error instanceof Error ? error : new Error('Schema requirements could not be evaluated')
  }
}

function schemaEngine(schema: Node): SchemaEngine {
  let engine = engineOf.get(schema)
  if (!engine) {
    const { $schema: _meta, $id: _id, ...local } = schema
    const key = createHash('sha256').update(JSON.stringify(local)).digest('hex')
    engine = engines.get(key) ?? compiledEngine(local)
    engines.delete(key)
    engines.set(key, engine)
    if (engines.size > ENGINES_KEPT) engines.delete(engines.keys().next().value!)
    engineOf.set(schema, engine)
  }
  if (engine instanceof Error) throw engine
  return engine
}

function attributeDefinition(spec: ChannelSpec, attribute: string) {
  const root = spec.validationSchema as Node | undefined
  const deref = (node: Node | undefined): Node => node?.$ref?.startsWith('#/')
    ? node.$ref.slice(2).split('/').reduce((v: any, k: string) => v?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root) ?? node : node ?? {}
  const node = deref(root?.properties?.[attribute])
  return { node, items: deref(node.items), deref }
}

export function attributeSelectorKeys(spec: ChannelSpec, attribute: string): string[] {
  const { node } = attributeDefinition(spec, attribute)
  return Array.isArray(node.selectors) ? node.selectors.filter((key: unknown): key is string => typeof key === 'string') : []
}

/** Explicit live instances take precedence over schema defaults; old callers retain schema-owned deletes. */
export function attributeDeleteValue(spec: ChannelSpec, attribute: string, instances?: readonly unknown[]): Record<string, unknown>[] {
  const { items, deref } = attributeDefinition(spec, attribute)
  const selectors = attributeSelectorKeys(spec, attribute)
  if (!selectors.length) throw new Error(`Cannot clear ${attribute}: the category schema declares no attribute selectors.`)
  if (instances && !instances.length) throw new Error(`Cannot clear ${attribute}: no existing attribute instance was selected.`)
  const values = (instances ?? [null]).map(instance => Object.fromEntries(selectors.map(key => {
    const definition = deref(items.properties?.[key])
    const value = instances ? (instance && typeof instance === 'object' ? (instance as Record<string, unknown>)[key] : undefined)
      : definition.const ?? (definition.enum?.length === 1 ? definition.enum[0] : definition.default)
    if (!serializedValue(value) || !['string', 'number', 'boolean'].includes(typeof value) || (definition.const !== undefined && definition.const !== value)
      || (definition.enum && !definition.enum.includes(value))) throw new Error(`Cannot clear ${attribute}: its ${key} selector needs an explicit existing attribute value.`)
    return [key, value]
  })))
  return [...new Map(values.map(value => [JSON.stringify(value), value])).values()]
}

/** Attribute requiredness must remain present after a value is filled. AJV's
 * error list only names missing values. Required envelope members constrain an
 * existing optional attribute; they do not make that attribute mandatory. */
function applicableRequiredFields(spec: ChannelSpec, attributes: Record<string, unknown>): string[] {
  const root = spec.validationSchema as Node
  const { ajv } = schemaEngine(root)
  const escape = (key: string) => key.replace(/~/g, '~0').replace(/\//g, '~1')
  const matches = (pointer: string) => ajv.getSchema(`information${pointer}`)?.(attributes) === true
  const visit = (node: Node, pointer: string, depth = 0): Set<string> => {
    const keys = new Set<string>()
    if (!node || typeof node !== 'object' || depth > 60) return keys
    const add = (other: Set<string>) => { for (const key of other) keys.add(key) }
    const walk = (child: Node, suffix: string) => visit(child, `${pointer}/${suffix}`, depth + 1)
    const required = (member: string) => {
      for (const field of spec.fields) {
        if (field.attribute === member && field.requiredInParent !== false) keys.add(field.key)
      }
    }
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/')) {
      const referred = node.$ref.slice(2).split('/').reduce((v: any, k: string) => v?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root)
      add(visit(referred, node.$ref, depth + 1))
    }
    for (const member of node.required ?? []) required(member)
    for (const [key, members] of Object.entries(node.dependentRequired ?? {})) if (Object.prototype.hasOwnProperty.call(attributes, key)) for (const member of members as string[]) required(member)
    for (const [key, child] of Object.entries(node.dependentSchemas ?? {})) if (Object.prototype.hasOwnProperty.call(attributes, key)) add(walk(child as Node, `dependentSchemas/${escape(key)}`))
    for (const [index, child] of (node.allOf ?? []).entries()) add(walk(child, `allOf/${index}`))
    if (node.if) {
      const branch = matches(`${pointer}/if`) ? 'then' : 'else'
      if (node[branch]) add(walk(node[branch], branch))
    }
    // Alternatives do not make every member mandatory. Only requirements common
    // to every successful branch are applicable to the current representation.
    for (const keyword of ['anyOf', 'oneOf']) {
      const alternatives = (node[keyword] ?? []).flatMap((child: Node, index: number) => matches(`${pointer}/${keyword}/${index}`) ? [walk(child, `${keyword}/${index}`)] : []) as Set<string>[]
      if (alternatives.length) for (const key of alternatives[0]) if (alternatives.every(set => set.has(key))) keys.add(key)
    }
    return keys
  }
  return [...visit(root, '#')]
}

export interface RequirementIssue { fieldKey: string; message: string; required: boolean; schemaPath: string }
/** Validate the completed envelope, including values supplied by listing owners. */
export function validateSchemaAttributes(spec: ChannelSpec, attributes: Record<string, unknown>): string[] {
  if (!spec.validationSchema) throw new Error('The category validation schema is unavailable.')
  const validate = schemaEngine(spec.validationSchema).validate
  validate(attributes)
  return (validate.errors ?? []).map(error => `${error.instancePath || '/'} ${error.message ?? error.keyword}`)
}
/** The value an Ajv error points at (`/season/0/value`), read from the envelope that was validated. */
function valueAt(root: unknown, pointer: string): unknown {
  return pointer.split('/').slice(1).map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce<unknown>((node, key) => node !== null && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined, root)
}

/**
 * E3 — the schema's `enum`, in the one off-list sentence (`offListMessage`): the value, the channel, and the allowed
 * values as the cell's own list shows them when the enum IS that list (raw codes otherwise — a unit, a selector).
 */
function enumMessage(channel: string, label: string, value: unknown, allowedValues: unknown[], field?: { options?: string[] | null; optionLabels?: Record<string, string> | null }): string {
  const allowed = allowedValues.map(String)
  const labelled = field?.optionLabels && allowed.every(code => field.options?.includes(code))
  return offListMessage({ field: label, values: value === undefined ? [] : [value], channel,
    allowed: labelled ? allowed.map(code => field.optionLabels?.[code] ?? code) : allowed })
}

export function evaluateSchemaRequirements(catalogue: object, values: Record<string, unknown>): { issues: RequirementIssue[]; requiredFields?: string[]; unavailable?: string } {
  const spec = specs.get(catalogue)
  if (!spec?.validationSchema) return { issues: [] }
  try {
    const attributes = attributesFromCells(spec, values)
    const validate = schemaEngine(spec.validationSchema).validate
    validate(attributes)
    const issues: RequirementIssue[] = []
    // The full schema also owns constraints narrowed by conditions, such as an
    // enum that only applies to children. Flattened leaf metadata cannot do that.
    const unaddressable: string[] = []
    for (const error of validate.errors ?? []) {
      if (['if', 'anyOf', 'oneOf'].includes(error.keyword)) continue
      const isRequirement = ['required', 'dependentRequired'].includes(error.keyword)
      const segments = error.instancePath.split('/').slice(1).filter(p => !/^\d+$/.test(p)).map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'))
      const missing = String(error.params.missingProperty ?? '')
      const attribute = segments[0] ?? missing
      const path = [...segments.slice(1), ...(segments.length && missing ? [missing] : [])].filter(p => p !== 'value')
      const attributeFields = spec.fields.filter(f => f.attribute === attribute)
      let fields = attributeFields.filter(f => path.length === 0 ? !isRequirement || f.requiredInParent !== false : f.path.join('/') === path.join('/') || (f.shape === 'measure' && [...f.path, 'unit'].join('/') === path.join('/')))
      const selectorOrEnvelope = !fields.length
      if (selectorOrEnvelope) fields = attributeFields.slice(0, 1)
      if (!fields.length) unaddressable.push(`${error.instancePath || '/'} ${error.message ?? error.keyword}`)
      for (const field of fields) {
        const conditional = /\/(then|else|dependentSchemas|dependencies)\//.test(error.schemaPath)
        const alternative = /\/(anyOf|oneOf)\//.test(error.schemaPath)
        const reason = alternative ? 'The category requires an allowed alternative; this option needs' : conditional ? `Required by the category's condition for this product` : 'Required by the category schema'
        const catalogueField = (catalogue as { fields?: { fieldKey: string; label: string; options?: string[] | null; optionLabels?: Record<string, string> | null }[] }).fields?.find(f => f.fieldKey === field.key)
        const label = catalogueField?.label ?? field.englishLabel ?? field.label
        issues.push({ fieldKey: field.key, required: isRequirement && !alternative && !selectorOrEnvelope && !['marketplace_id', 'language_tag', 'unit'].includes(missing), schemaPath: error.schemaPath,
          message: isRequirement ? selectorOrEnvelope ? `${reason}: the ${attribute} attribute${path.length ? ` needs ${missing}` : ''}.` : `${reason}: ${label}${missing && path.length ? ` (${missing})` : ''}.`
            : error.keyword === 'enum' ? enumMessage(spec.channel, label, valueAt(attributes, error.instancePath), error.params.allowedValues as unknown[], catalogueField)
            : `${label}: ${error.message ?? error.keyword}.` })
      }
    }
    if (!issues.length && (validate.errors?.length ?? 0) > 0) unaddressable.push('The category’s alternative constraints could not be satisfied.')
    return { issues: [...new Map(issues.map(i => [`${i.fieldKey}:${i.schemaPath}`, i])).values()], requiredFields: applicableRequiredFields(spec, attributes), ...(unaddressable.length ? { unavailable: [...new Set(unaddressable)].join('; ') } : {}) }
  } catch (error) {
    return { issues: [], unavailable: error instanceof Error ? error.message : 'Schema requirements could not be evaluated' }
  }
}
