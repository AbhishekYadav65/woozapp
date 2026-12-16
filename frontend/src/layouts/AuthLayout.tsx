import type { ReactNode } from 'react'
import { Logo } from '../components/Logo'

export function AuthLayout({ title, subtitle, children, aside }: {
  title: string
  subtitle: string
  children: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="min-h-dvh bg-panel">
      <div className="h-40 bg-brand-600 sm:h-52" aria-hidden />
      <main className="mx-auto -mt-28 w-full max-w-[440px] px-4 pb-12 sm:-mt-36">
        <div className="mb-5 flex justify-center">
          <span className="rounded-full bg-white px-4 py-2 shadow-card">
            <Logo size={30} />
          </span>
        </div>
        <div className="rounded-2xl border border-line bg-white p-6 shadow-pop sm:p-8">
          <h1 className="text-xl font-semibold tracking-[-0.01em]">{title}</h1>
          <p className="mt-1 mb-6 text-base text-ink-2">{subtitle}</p>
          {children}
        </div>
        {aside}
        <p className="mt-6 text-center text-sm text-ink-2">
          Your phone number is your account ID. WoozApp does not verify it by SMS.
        </p>
      </main>
    </div>
  )
}
