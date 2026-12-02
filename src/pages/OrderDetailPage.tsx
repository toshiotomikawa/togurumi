import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import RefundSymbol from '../components/RefundSymbol'
import { useAuth } from '../hooks/useAuth'
import { useLocale } from '../hooks/useLocale'
import { useShopProducts } from '../hooks/useShopProducts'
import { photoProps } from '../lib/images'
import { OrderRequestError, fetchOrder, itemPhoto, shortOrderNumber, type OrderDetail } from '../lib/orders'
import type { RefundReason } from '../lib/refunds'
import { formatPrice } from '../lib/shop'

function OrderDetailPage() {
  const { id = '' } = useParams()
  const { locale, messages } = useLocale()
  const t = messages.orderAdmin
  const { logout } = useAuth()
  const { products } = useShopProducts()
  const [order, setOrder] = useState<OrderDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const loaded = await fetchOrder(id)
        if (!cancelled) setOrder(loaded)
      } catch (err) {
        if (err instanceof OrderRequestError && err.code === 'unauthorized') {
          await logout()
          return
        }
        if (!cancelled) setError(err instanceof OrderRequestError && err.code === 'not_found' ? t.notFound : t.loadError)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [id, logout, t.loadError, t.notFound])

  const money = (cents: number) => formatPrice(cents / 100, locale)
  const statusLabels: Record<OrderDetail['status'], string> = {
    paid: t.statusPaid,
    pending: t.statusPending,
    failed: t.statusFailed,
    refunded: t.statusRefunded,
  }
  const methodLabels: Record<Exclude<OrderDetail['paymentMethod'], null>, string> = {
    credit: t.methodCredit,
    debit: t.methodDebit,
    prepaid: t.methodPrepaid,
    card: t.methodCard,
    pix: t.methodPix,
    other: t.methodOther,
  }
  const markLabels = { requested: t.refundRequested, approved: t.refundApproved, refunded: t.refundDone, declined: t.refundDeclined }

  const address = order?.shippingAddress
  const addressLines = address
    ? [address.name, address.line1, address.line2, [address.city, address.state].filter(Boolean).join(' - '), address.postalCode].filter(Boolean)
    : []
  const shipping = order
    ? order.shippingService === 'pickup'
      ? t.pickup
      : [order.shippingService, order.shippingAmount ? money(order.shippingAmount) : ''].filter(Boolean).join(' · ')
    : ''

  return (
    <div className="page admin-page order-detail-page">
      <section className="hero hero--admin">
        <span className="hero__eyebrow">{t.title}</span>
        <h1>{order?.customerName || (order ? `#${shortOrderNumber(order.sessionId)}` : t.title)}</h1>
      </section>

      {error ? (
        <p className="editor-feedback editor-feedback--error" role="alert">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p>{messages.auth.loadingLabel}</p>
      ) : order ? (
        <article className="card order-detail">
          <dl className="order-detail__meta">
            <div>
              <dt>{t.status}</dt>
              <dd>
                <span className={`order-status order-status--${order.status}`}>{statusLabels[order.status]}</span>
              </dd>
            </div>
            <div>
              <dt>{t.date}</dt>
              <dd>{new Date(order.createdAt).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })}</dd>
            </div>
            <div>
              <dt>{t.payment}</dt>
              <dd>{order.paymentMethod ? methodLabels[order.paymentMethod] : '—'}</dd>
            </div>
            <div>
              <dt>{t.total}</dt>
              <dd>{money(order.amountTotal)}</dd>
            </div>
            <div>
              <dt>{t.customer}</dt>
              <dd>{order.customerName || '—'}</dd>
            </div>
            <div>
              <dt>{t.email}</dt>
              <dd>{order.customerEmail ? <a href={`mailto:${order.customerEmail}`}>{order.customerEmail}</a> : '—'}</dd>
            </div>
            <div>
              <dt>{t.phone}</dt>
              <dd>{order.customerPhone || '—'}</dd>
            </div>
            <div>
              <dt>{t.shipping}</dt>
              <dd>{shipping || '—'}</dd>
            </div>
            <div className="order-detail__wide">
              <dt>{t.address}</dt>
              <dd>
                {addressLines.length
                  ? addressLines.map((line, index) => (
                      <span className="order-detail__line" key={index}>
                        {line}
                      </span>
                    ))
                  : '—'}
              </dd>
            </div>
            <div className="order-detail__wide">
              <dt>{t.orderNumber}</dt>
              <dd className="order-detail__number">{order.sessionId}</dd>
            </div>
          </dl>

          {order.shippingReview ? <p className="order-detail__warning">{t.shippingReview}</p> : null}

          <h2 className="order-detail__heading">{t.items}</h2>
          <ul className="order-detail__items">
            {order.items.map((item) => {
              const photo = itemPhoto(products, item)
              return (
                <li key={`${item.slug}-${item.color}`}>
                  {photo ? (
                    <img className="order-row__photo" {...photoProps(photo, '48px', 240)} alt="" loading="lazy" />
                  ) : (
                    <span className="order-row__photo order-row__photo--empty" aria-hidden="true" />
                  )}
                  <span>
                    {item.quantity}× {item.name}
                  </span>
                  <span>{money(item.unitAmount * item.quantity)}</span>
                </li>
              )
            })}
          </ul>

          {order.refund ? (
            <>
              <h2 className="order-detail__heading">{t.refund}</h2>
              <p className="order-detail__refund">
                <RefundSymbol mark={order.refund} label={markLabels[order.refund]} />
                {markLabels[order.refund]}
              </p>
              {order.refundRequest ? (
                <p>
                  {t.reason}: {messages.refund.reasonLabels[order.refundRequest.reason as RefundReason] ?? order.refundRequest.reason}
                  {order.refundRequest.details ? ` · ${order.refundRequest.details}` : ''}
                </p>
              ) : null}
            </>
          ) : null}
        </article>
      ) : null}

      <div className="admin-actions">
        <Link to="/admin/orders" className="button">
          {t.backToList}
        </Link>
      </div>
    </div>
  )
}

export default OrderDetailPage
