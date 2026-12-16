import { Check, CheckCheck, CircleAlert, Clock } from 'lucide-react'
import type { LocalStatus } from '../../types/api'
import { cx } from '../ui'

const config: Record<LocalStatus, { label: string; className: string }> = {
  pending: { label: 'Sending', className: 'text-ink-2' },
  failed: { label: 'Not sent', className: 'text-danger' },
  sent: { label: 'Sent', className: 'text-ink-2' },
  delivered: { label: 'Delivered', className: 'text-ink-2' },
  read: { label: 'Read', className: 'text-tick-read' },
}

/** clock → ✓ sent (stored) → ✓✓ delivered (recipient's device acknowledged) → blue ✓✓ read. */
export function StatusTicks({ status, className }: { status: LocalStatus; className?: string }) {
  const { label, className: tone } = config[status]
  const Icon = status === 'pending' ? Clock : status === 'failed' ? CircleAlert : status === 'sent' ? Check : CheckCheck
  return (
    <span role="img" aria-label={label} title={label} className={cx('inline-flex shrink-0', tone, className)}>
      <Icon className={status === 'pending' || status === 'failed' ? 'size-3.5' : 'size-4'} strokeWidth={2.2} aria-hidden />
    </span>
  )
}
