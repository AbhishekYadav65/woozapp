import { ArrowLeft } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { cx, IconButton } from '../ui'

/** Slides over the sidebar (WhatsApp-style drawer). `inert` keeps the hidden panel out of the tab order. */
export function SlidePanel({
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
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <section
      aria-label={title}
      aria-hidden={!open}
      inert={!open}
      className={cx(
        'absolute inset-0 z-20 flex flex-col bg-white transition-[transform,visibility] duration-200 ease-[var(--ease-out)]',
        open ? 'visible translate-x-0' : 'invisible -translate-x-full',
      )}
    >
      <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line px-2">
        <IconButton label="Back" onClick={onClose}>
          <ArrowLeft className="size-5" aria-hidden />
        </IconButton>
        <h2 className="text-lg font-semibold">{title}</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </section>
  )
}
