import { createElement } from 'react'
import { defineDesignScreen } from '../../lib/design/design-screen'
import { WithMessages } from '../i18n'
import { SAY_PROTECTION_NS, untickedAtFirst } from './model'
import { ManyProtection, type AskedProduct, type ManyProtectionModel } from './view/ManyProtection'

/** "Does it protect the rider?" for many products, as the window opens for each kind of them. Made-up products. */

const asked = (group: AskedProduct['group'], names: readonly string[], over: Partial<AskedProduct> = {}): AskedProduct[] => names.map((name, index) => ({ id: `${group}-${index}`, code: `DEMO-${group.slice(0, 2)}-${index + 1}`, name, began: false, group, ...over }))
const open = (products: readonly AskedProduct[], over: Partial<ManyProtectionModel> = {}): ManyProtectionModel => {
  const out = untickedAtFirst(products)
  return { products, ticked: new Set(products.flatMap((product) => (out.has(product.id) ? [] : [product.id]))), busy: false, problem: null, ...over }
}
const NAMED = ['Stivali Racing Demo', 'Paraschiena Demo', 'Casco Demo']
const RIDING = ['Giacca Touring Demo', 'Guanti Estivi Demo']
const every = (products: readonly AskedProduct[]) => new Set(products.map((product) => product.id))
const NOES = asked('PROTECTS', NAMED, { saidNo: true })

function Drawn({ model }: { model: ManyProtectionModel }) {
  return createElement(WithMessages, { namespaces: [SAY_PROTECTION_NS], children: createElement(ManyProtection, { model }) })
}

export const designScreen = defineDesignScreen<ManyProtectionModel>({
  screen: 'SCR-830',
  title: 'Does it protect the rider?',
  view: Drawn,
  part: true,
  cases: [
    { id: 'riding', label: 'Riding clothing: all ticked', model: open(asked('RIDING', RIDING)) },
    { id: 'named', label: 'Its name says that it protects: looked at first', model: open(asked('PROTECTS', NAMED)) },
    { id: 'unsure', label: 'Nobody can tell from the name', model: open(asked('UNSURE', ['Race Pro 2 Demo', 'Estate Forte Demo'])) },
    { id: 'harmless', label: 'Surely harmless: all ticked, one was ordered before', model: open([...asked('HARMLESS', ['Tazza Demo']), { ...asked('HARMLESS', ['Adesivo Demo'])[0]!, id: 'old', began: true }]) },
    { id: 'said-no', label: 'Somebody said no without a reason: nothing is ticked by itself', model: open(NOES) },
    { id: 'said-no-ticked', label: 'The same, ticked: what a "no" asks', model: open(NOES, { ticked: every(NOES) }) },
    { id: 'one', label: 'One product', model: open(asked('PROTECTS', ['Stivali Racing Demo'], { saidNo: true })) },
    { id: 'problem', label: 'It was not saved', model: open(asked('RIDING', RIDING), { problem: 'It is not saved. Try again.' }) },
  ],
})
