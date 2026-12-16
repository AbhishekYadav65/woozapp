import { cx } from './ui'

/** WoozApp mark: a speech bubble carrying a "W" drawn as one continuous stroke. */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className={className}>
      <path
        fill="var(--color-brand-500)"
        d="M16 2.5C8.3 2.5 2.5 8.1 2.5 15.4c0 2.7.8 5.1 2.2 7.2L3.3 28.4a.6.6 0 0 0 .8.7l5.7-1.9a14.2 14.2 0 0 0 6.2 1.4c7.7 0 13.5-5.6 13.5-12.9S23.7 2.5 16 2.5Z"
      />
      <path
        fill="none"
        stroke="#fff"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2.6"
        d="m9 11.5 2.6 8.5 3-6.6 3 6.6L23 11.5"
      />
    </svg>
  )
}

export function Logo({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-2.5', className)}>
      <LogoMark size={size} />
      <span className="font-semibold tracking-[-0.01em] text-ink" style={{ fontSize: Math.round(size * 0.62) }}>
        Wooz<span className="text-brand-600">App</span>
      </span>
    </span>
  )
}
