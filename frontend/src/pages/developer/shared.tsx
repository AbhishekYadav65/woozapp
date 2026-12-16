import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { ReactNode, SelectHTMLAttributes } from 'react'
import { cx } from '../../components/ui'

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-[-0.01em]">{title}</h1>
        {description && <p className="mt-1 max-w-[70ch] text-base text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Panel({ title, actions, children, className }: {
  title?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cx('rounded-xl border border-line bg-white shadow-card', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          {title && <h2 className="text-md font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}

/** Dense table inside a panel; scrolls horizontally on narrow screens instead of squashing columns. */
export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left text-base">
        <thead>
          <tr className="border-b border-line text-sm text-ink-2">
            {head.map((h) => (
              <th key={h} scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line [&_td]:px-4 [&_td]:py-2.5 [&_td]:align-middle">{children}</tbody>
      </table>
      {empty}
    </div>
  )
}

export function EmptyRow({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-base text-ink-2">{children}</div>
}

export function HttpStatus({ status }: { status: number }) {
  const ok = status < 400
  return (
    <span
      className={cx(
        'inline-flex rounded-md px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums',
        ok ? 'bg-brand-50 text-brand-700' : status === 429 ? 'bg-warning-50 text-warning' : 'bg-danger-50 text-danger',
      )}
    >
      {status}
    </span>
  )
}

export function Pill({ tone, children }: { tone: 'green' | 'grey' | 'red' | 'amber'; children: ReactNode }) {
  const tones = {
    green: 'bg-brand-50 text-brand-700',
    grey: 'bg-panel text-ink-2 border border-line',
    red: 'bg-danger-50 text-danger',
    amber: 'bg-warning-50 text-warning',
  }
  return <span className={cx('inline-flex rounded-full px-2 py-0.5 text-xs font-semibold', tones[tone])}>{children}</span>
}

export function Select({ label, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className={cx('flex flex-col gap-1 text-sm font-medium text-ink', className)}>
      {label}
      <select
        className="h-10 rounded-lg border border-line-strong bg-white px-3 text-base font-normal outline-none hover:border-ink-3 focus:border-brand-500 focus:ring-3 focus:ring-brand-100"
        {...rest}
      >
        {children}
      </select>
    </label>
  )
}

export function Pagination({ page, pageSize, total, onPage }: {
  page: number
  pageSize: number
  total: number
  onPage: (page: number) => void
}) {
  if (total === 0) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)
  const last = Math.ceil(total / pageSize)
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-sm text-ink-2">
      <span className="tabular-nums">
        {from}–{to} of {total}
      </span>
      <div className="flex gap-1">
        <button
          type="button"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          className="flex size-8 items-center justify-center rounded-md hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Next page"
          disabled={page >= last}
          onClick={() => onPage(page + 1)}
          className="flex size-8 items-center justify-center rounded-md hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  )
}

export function shortId(id: string): string {
  return `${id.slice(0, 8)}…`
}
