import type { RefundMark } from '../lib/orders'

/**
 * A small mark staff read at a glance and followers do not: empty ring (requested),
 * half-filled (approved), filled (refunded), slashed (declined). Shapes differ, not only colour.
 */
function RefundSymbol({ mark, label }: { mark: Exclude<RefundMark, null>; label: string }) {
  return (
    <svg className={`refund-symbol refund-symbol--${mark}`} viewBox="0 0 16 16" role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx="8" cy="8" r="6" fill={mark === 'refunded' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" />
      {mark === 'approved' ? <path d="M8 2a6 6 0 0 0 0 12Z" fill="currentColor" /> : null}
      {mark === 'declined' ? <path d="M3.8 12.2 12.2 3.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /> : null}
    </svg>
  )
}

export default RefundSymbol
