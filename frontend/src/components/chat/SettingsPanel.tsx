import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { ChevronRight, CodeXml, LogOut } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { z } from 'zod'
import { api, errorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import type { User } from '../../types/api'
import { formatPhone } from '../../utils/format'
import { Alert, Avatar, Button, Field } from '../ui'
import { SlidePanel } from './SlidePanel'

const schema = z.object({
  name: z.string().trim().min(2, 'Enter at least 2 characters').max(80, 'Keep it under 80 characters'),
  status_text: z.string().trim().max(140, 'Keep it under 140 characters'),
  profile_picture: z
    .string()
    .trim()
    .refine((v) => v === '' || /^https:\/\/\S+$/.test(v), 'Use an https:// image link, or leave it empty'),
})
type Values = z.infer<typeof schema>

export function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, setUser, logout } = useAuth()
  const [saved, setSaved] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSaved(false)
  }
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<Values>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (open && user) {
      reset({ name: user.name, status_text: user.status_text, profile_picture: user.profile_picture ?? '' })
    }
  }, [open, user, reset])

  const save = useMutation({
    mutationFn: (values: Values) =>
      api<User>('/users/me', {
        method: 'PATCH',
        body: { ...values, profile_picture: values.profile_picture || null },
      }),
    onSuccess: (updated) => {
      setUser(updated)
      setSaved(true)
    },
  })

  if (!user) return null

  return (
    <SlidePanel open={open} title="Settings" onClose={onClose}>
      <div className="flex flex-col items-center px-6 pt-6 pb-5 text-center">
        <Avatar name={user.name} src={user.profile_picture} seed={user.id} size={88} />
        <p className="mt-3 text-lg font-semibold">{user.name}</p>
        <p className="text-base text-ink-2 tabular-nums">{formatPhone(user.phone_number)}</p>
        <p className="mt-1 text-sm text-ink-2">Account ID only; not verified by SMS.</p>
      </div>

      <form
        onSubmit={handleSubmit((values) => save.mutate(values))}
        noValidate
        className="space-y-4 border-t border-line px-5 py-5"
      >
        <h3 className="text-md font-semibold">Profile</h3>
        {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
        {saved && !isDirty && <Alert tone="info">Profile saved.</Alert>}
        <Field label="Name" error={errors.name?.message} {...register('name')} />
        <Field label="About" placeholder="Hey there! I am using WoozApp." error={errors.status_text?.message} {...register('status_text')} />
        <Field
          label="Profile photo URL"
          type="url"
          placeholder="https://…"
          hint="Optional. A link to a square image."
          error={errors.profile_picture?.message}
          {...register('profile_picture')}
        />
        <Button type="submit" loading={save.isPending} disabled={!isDirty}>
          Save profile
        </Button>
      </form>

      <div className="border-t border-line px-3 py-3">
        {user.role === 'admin' && (
          <Link
            to="/developer"
            className="flex items-center gap-3 rounded-xl px-2 py-3 transition-colors duration-150 hover:bg-hover"
          >
            <span className="flex size-10 items-center justify-center rounded-full bg-brand-50 text-brand-600">
              <CodeXml className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">Developer console</span>
              <span className="block text-sm text-ink-2">Integrations, API keys, logs and API docs</span>
            </span>
            <ChevronRight className="size-4 text-ink-2" aria-hidden />
          </Link>
        )}
        <button
          type="button"
          onClick={() => logout()}
          className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left text-danger transition-colors duration-150 hover:bg-danger-50"
        >
          <span className="flex size-10 items-center justify-center rounded-full bg-danger-50">
            <LogOut className="size-5" aria-hidden />
          </span>
          <span className="font-medium">Log out</span>
        </button>
      </div>
    </SlidePanel>
  )
}
