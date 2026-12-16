import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router'
import { z } from 'zod'
import { ApiError, errorMessage } from '../api/client'
import { Alert, Button, Field } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { AuthLayout } from '../layouts/AuthLayout'
import { PasswordToggle, phoneSchema } from './LoginPage'

const schema = z
  .object({
    name: z.string().trim().min(2, 'Enter at least 2 characters').max(80, 'Keep it under 80 characters'),
    phone_number: phoneSchema,
    password: z.string().min(8, 'Use at least 8 characters').max(128, 'Use at most 128 characters'),
    confirm_password: z.string().min(1, 'Repeat your password'),
  })
  .refine((v) => v.password === v.confirm_password, {
    path: ['confirm_password'],
    message: 'Passwords do not match',
  })
type Values = z.infer<typeof schema>

export function RegisterPage() {
  const { register: signUp } = useAuth()
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) })

  const onSubmit = async (values: Values) => {
    setFormError(null)
    try {
      await signUp(values)
      navigate('/', { replace: true })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'phone_taken') {
        setError('phone_number', { message: 'This number already has an account. Log in instead.' })
      } else if (error instanceof ApiError && error.details?.length) {
        for (const d of error.details) {
          if (d.field in values) setError(d.field as keyof Values, { message: d.message })
        }
      } else {
        setFormError(errorMessage(error))
      }
    }
  }

  return (
    <AuthLayout title="Create your account" subtitle="Chat with anyone on WoozApp using their mobile number.">
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        {formError && <Alert>{formError}</Alert>}
        <Field label="Full name" autoComplete="name" autoFocus error={errors.name?.message} {...register('name')} />
        <Field
          label="Mobile number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+91 98765 43210"
          hint="Include the country code. Numbers without one are treated as Indian (+91)."
          error={errors.phone_number?.message}
          {...register('phone_number')}
        />
        <Field
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          hint="At least 8 characters."
          error={errors.password?.message}
          trailing={<PasswordToggle shown={showPassword} onToggle={() => setShowPassword((s) => !s)} />}
          {...register('password')}
        />
        <Field
          label="Confirm password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          error={errors.confirm_password?.message}
          {...register('confirm_password')}
        />
        <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
          Create account
        </Button>
      </form>
      <p className="mt-6 text-center text-base text-ink-2">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-brand-600 hover:underline">
          Log in
        </Link>
      </p>
    </AuthLayout>
  )
}
