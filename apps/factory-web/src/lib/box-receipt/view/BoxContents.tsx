import { sizeOnPaper } from '@nexus/factory-domain/product/styles/to-measure'
import { useLocale } from '../../i18n/provider'
import type { Box } from '../api'
import { productName } from '../model'
import '../box-receipt.css'

/** What is in a box as the box page shows it: by order, then product, a cell for each size (the size small, the pieces under it). */
export function BoxContents({ box, piecesWord }: { box: Pick<Box, 'contents'>; piecesWord: string }) {
  const locale = useLocale()
  return (
    <div className="fw-box-contents">
      {box.contents.map((order, index) => (
        <section key={index} className="fw-box-order">
          <h2>{order.order}</h2>
          {order.products.map((product, at) => (
            <div key={at} className="fw-box-product">
              <h3>{productName(product)}</h3>
              <dl className="fw-box-sizes">
                {product.sizes.map((cell) => (
                  <div key={cell.size ?? ''}>
                    <dt>{cell.size === null ? piecesWord : sizeOnPaper(cell.size, locale)}</dt>
                    <dd>{cell.quantity}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
