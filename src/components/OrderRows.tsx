import { Link } from 'react-router-dom'
import type { Messages } from '../i18n/messages'
import { photoProps } from '../lib/images'
import { itemPhoto, shortOrderNumber, type OrderSummary, type RefundMark } from '../lib/orders'
import type { ShopProduct } from '../lib/shop'
import { ArrowIcon } from './AtelierIcons'
import RefundSymbol from './RefundSymbol'

type Props = {
  orders: OrderSummary[]
  products: ShopProduct[]
  locale: string
  t: Messages['orderAdmin']
  markLabels: Record<Exclude<RefundMark, null>, string>
  /** Hidden mode leaves only what can go on social media: no customer names. */
  hidden: boolean
}

function OrderRows({ orders, products, locale, t, markLabels, hidden }: Props) {
  const statusLabel = (status: OrderSummary['status']) =>
    status === 'pending' ? t.statusPending : status === 'failed' ? t.statusFailed : t.statusPaid

  return (
    <ol className="orders-list">
      {orders.map((order) => {
        const photo = itemPhoto(products, order.firstItem)
        const pieces = order.itemCount === 1 ? t.itemsOne : t.itemsMany.replace('{count}', String(order.itemCount))
        const status = order.status === 'refunded' ? 'paid' : order.status
        return (
          <li key={order.sessionId}>
            <Link to={`/admin/orders/${encodeURIComponent(order.sessionId)}`} className="card order-row" aria-label={`${t.openOrder} ${shortOrderNumber(order.sessionId)}`}>
              {photo ? (
                <img className="order-row__photo" {...photoProps(photo, '48px', 240)} alt="" loading="lazy" />
              ) : (
                <span className="order-row__photo order-row__photo--empty" aria-hidden="true" />
              )}
              <span className="order-row__main">
                {!hidden && order.customerName ? <strong className="order-row__name">{order.customerName}</strong> : null}
                <span className="order-row__meta">
                  <span className="order-row__number">#{shortOrderNumber(order.sessionId)}</span>
                  <span>{new Date(order.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</span>
                  <span>{pieces}</span>
                </span>
              </span>
              <span className={`order-status order-status--${status}`}>{statusLabel(order.status)}</span>
              <span className="order-row__mark">
                {order.refund ? <RefundSymbol mark={order.refund} label={markLabels[order.refund]} /> : null}
              </span>
              <ArrowIcon className="order-row__arrow" />
            </Link>
          </li>
        )
      })}
    </ol>
  )
}

export default OrderRows
