import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EyeIcon, EyeOffIcon } from '../components/AtelierIcons'
import OrderRows from '../components/OrderRows'
import RefundSymbol from '../components/RefundSymbol'
import { useAuth } from '../hooks/useAuth'
import { useLocale } from '../hooks/useLocale'
import { useShopProducts } from '../hooks/useShopProducts'
import { OrderRequestError, fetchOrders, type OrderSummary, type RefundMark } from '../lib/orders'

const MARKS: Exclude<RefundMark, null>[] = ['requested', 'approved', 'refunded', 'declined']
const HIDDEN_KEY = 'togurumi-orders-hidden'

// Names start hidden, so a screenshot is safe by default; the choice is kept for this tab only.
function readHidden() {
  try {
    return sessionStorage.getItem(HIDDEN_KEY) !== 'no'
  } catch {
    return true
  }
}

function saveHidden(hidden: boolean) {
  try {
    sessionStorage.setItem(HIDDEN_KEY, hidden ? 'yes' : 'no')
  } catch {
    // Storage blocked: the switch still works until the page reloads.
  }
}

function OrdersPage() {
  const { locale, messages } = useLocale()
  const t = messages.orderAdmin
  const { logout } = useAuth()
  const { products } = useShopProducts()
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hidden, setHidden] = useState(readHidden)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const loaded = await fetchOrders()
        if (!cancelled) {
          setOrders(loaded.orders)
          setTruncated(loaded.truncated)
        }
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

  function toggleHidden() {
    setHidden((value) => {
      saveHidden(!value)
      return !value
    })
  }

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
          aria-label={t.hideCustomers}
          title={t.hideCustomers}
          onClick={toggleHidden}
        >
          {hidden ? <EyeOffIcon /> : <EyeIcon />}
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
        <OrderRows orders={orders} products={products} locale={locale} t={t} markLabels={markLabels} hidden={hidden} />
      )}

      {truncated && !hidden ? <p>{t.truncated}</p> : null}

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
