import { zodResolver } from '@hookform/resolvers/zod'
import { Eye, EyeOff, LogIn } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useLocation, useNavigate } from 'react-router'
import { z } from 'zod'
import { errorMessage } from '../api/client'
import { Alert, Avatar, Button, Field, IconButton, Spinner } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { usePublicConfig } from '../hooks/queries'
import { AuthLayout } from '../layouts/AuthLayout'
import { formatPhone } from '../utils/format'

export const phoneSchema = z
  .string()
  .trim()
  .min(1, 'Enter your mobile number')
  .regex(/^\+?[\d\s().-]{6,20}$/, 'Enter a valid mobile number, e.g. +91 98765 43210')

const schema = z.object({
  phone_number: phoneSchema,
  password: z.string().min(1, 'Enter your password'),
})
type Values = z.infer<typeof schema>

export function PasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <IconButton label={shown ? 'Hide password' : 'Show password'} onClick={onToggle} className="size-9">
      {shown ? <EyeOff className="size-[18px]" aria-hidden /> : <Eye className="size-[18px]" aria-hidden />}
    </IconButton>
  )
}

function useAfterLogin() {
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from
  return () => navigate(from && from !== '/login' ? from : '/', { replace: true })
}

export function LoginPage() {
  const { login, demoLogin, notice } = useAuth()
  const done = useAfterLogin()
  const [showPassword, setShowPassword] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const config = usePublicConfig()
  const [demoBusy, setDemoBusy] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) })

  const onSubmit = async (values: Values) => {
    setFormError(null)
    try {
      await login(values.phone_number, values.password)
      done()
    } catch (error) {
      setFormError(errorMessage(error))
    }
  }

  const onDemo = async (phone: string) => {
    setFormError(null)
    setDemoBusy(phone)
    try {
      await demoLogin(phone)
      done()
    } catch (error) {
      setFormError(errorMessage(error))
    } finally {
      setDemoBusy(null)
    }
  }

  const demoAccounts = config.data?.demo_mode ? config.data.demo_accounts : []

  return (
    <AuthLayout
      title="Log in"
      subtitle="Use the mobile number and password you registered with."
      aside={
        demoAccounts.length > 0 && (
          <section aria-labelledby="demo-heading" className="mt-4 rounded-2xl border border-line bg-white p-5">
            <h2 id="demo-heading" className="text-base font-semibold">
              Demo accounts
            </h2>
            <p className="mt-0.5 mb-3 text-sm text-ink-2">Demo mode is on. Open one per browser tab.</p>
            <ul className="-mx-2">
              {demoAccounts.map((account) => (
                <li key={account.phone_number}>
                  <button
                    type="button"
                    onClick={() => onDemo(account.phone_number)}
                    disabled={demoBusy !== null}
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors duration-150 hover:bg-hover disabled:opacity-60"
                  >
                    <Avatar name={account.name} seed={account.phone_number} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{account.name}</span>
                      <span className="block text-sm text-ink-2 tabular-nums">{formatPhone(account.phone_number)}</span>
                    </span>
                    {demoBusy === account.phone_number ? (
                      <Spinner className="size-4" />
                    ) : (
                      <LogIn className="size-4 text-ink-2" aria-hidden />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        {notice && <Alert tone="info">{notice}</Alert>}
        {formError && <Alert>{formError}</Alert>}
        <Field
          label="Mobile number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+91 98765 43210"
          autoFocus
          error={errors.phone_number?.message}
          {...register('phone_number')}
        />
        <Field
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          error={errors.password?.message}
          trailing={<PasswordToggle shown={showPassword} onToggle={() => setShowPassword((s) => !s)} />}
          {...register('password')}
        />
        <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
          Log in
        </Button>
      </form>
      <p className="mt-6 text-center text-base text-ink-2">
        New to WoozApp?{' '}
        <Link to="/register" className="font-medium text-brand-600 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthLayout>
  )
}
