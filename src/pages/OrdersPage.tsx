import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowIcon, EyeIcon, EyeOffIcon } from '../components/AtelierIcons'
import RefundSymbol from '../components/RefundSymbol'
import { useAuth } from '../hooks/useAuth'
import { useLocale } from '../hooks/useLocale'
import { useShopProducts } from '../hooks/useShopProducts'
import { photoProps } from '../lib/images'
import { OrderRequestError, fetchOrders, itemPhoto, shortOrderNumber, type OrderSummary, type RefundMark } from '../lib/orders'

const MARKS: Exclude<RefundMark, null>[] = ['requested', 'approved', 'refunded', 'declined']

function OrdersPage() {
  const { locale, messages } = useLocale()
  const t = messages.orderAdmin
  const { logout } = useAuth()
  const { products } = useShopProducts()
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Hidden mode leaves only what can go on social media: no names, no legend.
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const loaded = await fetchOrders()
        if (!cancelled) setOrders(loaded)
      } catch (err) {
        if (err instanceof OrderRequestError && err.code === 'unauthorized') {
          await logout()
          return
        }
        if (!cancelled) setError(t.loadError)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [logout, t.loadError])

  const markLabels: Record<Exclude<RefundMark, null>, string> = {
    requested: t.refundRequested,
    approved: t.refundApproved,
    refunded: t.refundDone,
    declined: t.refundDeclined,
  }
  const statusLabel = (status: OrderSummary['status']) =>
    status === 'pending' ? t.statusPending : status === 'failed' ? t.statusFailed : t.statusPaid
  const toggleLabel = hidden ? t.showCustomers : t.hideCustomers

  return (
    <div className={`page admin-page orders-page${hidden ? ' orders-page--hidden' : ''}`}>
      <section className="hero hero--admin">
        <span className="hero__eyebrow">{messages.auth.adminNav}</span>
        <h1>{t.title}</h1>
        <p>{t.intro}</p>
      </section>

      <div className="orders-toolbar">
        <button
          type="button"
          className="button icon-button"
          aria-pressed={hidden}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => setHidden((value) => !value)}
        >
          {hidden ? <EyeIcon /> : <EyeOffIcon />}
        </button>
      </div>

      {error ? (
        <p className="editor-feedback editor-feedback--error" role="alert">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p>{messages.auth.loadingLabel}</p>
      ) : orders.length === 0 && !error ? (
        <p>{t.empty}</p>
      ) : (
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
      )}

      {!hidden ? (
        <dl className="orders-legend" aria-label={t.legendTitle}>
          {MARKS.map((mark) => (
            <div key={mark}>
              <dt>
                <RefundSymbol mark={mark} label={markLabels[mark]} />
              </dt>
              <dd>{markLabels[mark]}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="admin-actions orders-actions">
        <Link to="/admin" className="button">
          {t.back}
        </Link>
      </div>
    </div>
  )
}

export default OrdersPage
