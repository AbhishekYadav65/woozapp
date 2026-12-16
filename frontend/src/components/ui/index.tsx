import { Check, Copy, LoaderCircle, X } from 'lucide-react'
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react'
import { initials } from '../../utils/format'

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

const variants: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800 disabled:bg-brand-600/50',
  secondary:
    'bg-white text-ink border border-line-strong hover:bg-hover active:bg-line disabled:text-ink-3 disabled:bg-white',
  ghost: 'text-ink-2 hover:bg-hover hover:text-ink active:bg-line disabled:text-ink-3',
  danger: 'bg-white text-danger border border-line-strong hover:bg-danger-50 hover:border-danger/40 disabled:opacity-50',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...rest },
  ref,
) {
  const sizes = { sm: 'h-8 px-3 text-sm gap-1.5', md: 'h-10 px-4 text-base gap-2', lg: 'h-11 px-5 text-md gap-2' }
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-lg font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed',
        sizes[size],
        variants[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
})

export function IconButton({
  label,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex size-10 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink active:bg-line disabled:cursor-not-allowed disabled:opacity-40',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  error?: string
  hint?: ReactNode
  trailing?: ReactNode
}

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, error, hint, trailing, className, id, ...rest },
  ref,
) {
  const autoId = useId()
  const inputId = id ?? autoId
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined
  return (
    <div className={className}>
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cx(
            'h-11 w-full rounded-lg border bg-white px-3 text-base text-ink transition-[border-color,box-shadow] duration-150 outline-none focus:border-brand-500 focus:ring-3 focus:ring-brand-100 disabled:bg-panel disabled:text-ink-2',
            error ? 'border-danger focus:border-danger focus:ring-danger-50' : 'border-line-strong hover:border-ink-3',
            trailing ? 'pr-11' : '',
          )}
          {...rest}
        />
        {trailing && <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div>}
      </div>
      {error ? (
        <p id={`${inputId}-error`} className="mt-1.5 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${inputId}-hint`} className="mt-1.5 text-sm text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  )
})

const avatarTones = [
  'bg-[#dbeee4] text-[#0a5c37]',
  'bg-[#e3e9f6] text-[#2b4a86]',
  'bg-[#f5e6dc] text-[#8a4318]',
  'bg-[#ece4f4] text-[#5b3a86]',
  'bg-[#f6e3e7] text-[#8c2f45]',
  'bg-[#e2eef0] text-[#1f5e68]',
]

function toneFor(seed: string): string {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return avatarTones[h % avatarTones.length]
}

export function Avatar({
  name,
  src,
  seed,
  size = 40,
  online,
  app,
  label,
}: {
  name: string
  src?: string | null
  seed?: string
  size?: number
  online?: boolean
  app?: boolean
  label?: string
}) {
  const [broken, setBroken] = useState(false)
  const text = label || initials(name)
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {src && !broken ? (
        <img
          src={src}
          alt=""
          className={cx('size-full object-cover', app ? 'rounded-xl' : 'rounded-full')}
          onError={() => setBroken(true)}
        />
      ) : (
        <span
          aria-hidden
          className={cx(
            'flex size-full items-center justify-center font-semibold select-none',
            app ? 'rounded-xl bg-brand-600 text-white' : cx('rounded-full', toneFor(seed ?? name)),
          )}
          style={{ fontSize: Math.round(size * (text.length > 1 ? 0.36 : 0.42)) }}
        >
          {text}
        </span>
      )}
      {online && (
        <span
          className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-white bg-brand-500"
          aria-label="online"
        />
      )}
    </span>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cx('animate-spin text-ink-2', className ?? 'size-5')} aria-label="Loading" />
}

export function CopyButton({ value, label = 'Copy', className }: { value: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(t)
  }, [copied])
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard?.writeText(value).then(() => setCopied(true))}
      className={cx(
        'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors duration-150',
        copied ? 'text-brand-600' : 'text-ink-2 hover:bg-hover hover:text-ink',
        className,
      )}
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {copied ? 'Copied' : label}
    </button>
  )
}

/** Native <dialog>: focus trap, Escape and backdrop for free. Used only where focus must be protected. */
export function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal?.()
    if (!open && dialog.open) dialog.close?.()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="dialog-title"
      className="m-auto w-[min(92vw,520px)] rounded-2xl border border-line bg-white p-0 text-ink shadow-pop backdrop:bg-ink/40"
    >
      {open && (
        <div className="p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 id="dialog-title" className="text-lg font-semibold">
              {title}
            </h2>
            <IconButton label="Close" onClick={onClose} className="-mt-2 -mr-2">
              <X className="size-5" aria-hidden />
            </IconButton>
          </div>
          {children}
        </div>
      )}
    </dialog>
  )
}

export function Alert({ tone = 'danger', children }: { tone?: 'danger' | 'warning' | 'info'; children: ReactNode }) {
  const tones = {
    danger: 'bg-danger-50 text-danger',
    warning: 'bg-warning-50 text-warning',
    info: 'bg-brand-50 text-brand-800',
  }
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cx('rounded-lg px-3 py-2.5 text-sm', tones[tone])}>
      {children}
    </div>
  )
}
