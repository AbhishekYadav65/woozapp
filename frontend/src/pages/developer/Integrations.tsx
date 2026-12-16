import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, KeyRound, MessagesSquare, Plus, Power, TriangleAlert, Webhook as WebhookIcon } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router'
import { z } from 'zod'
import { api, errorMessage } from '../../api/client'
import { Alert, Avatar, Button, CopyButton, Dialog, Field, Spinner } from '../../components/ui'
import type { ApiKey, Integration, IntegrationDetail, Page, Webhook, WebhookDelivery } from '../../types/api'
import { formatDateTime } from '../../utils/format'
import { EmptyRow, HttpStatus, PageHeader, Panel, Pill, Table } from './shared'

const integrationSchema = z.object({
  name: z.string().trim().min(2, 'Enter at least 2 characters').max(80, 'Keep it under 80 characters'),
  description: z.string().trim().max(500, 'Keep it under 500 characters'),
  icon: z.string().trim().max(2, 'One or two characters, e.g. EP'),
  accepts_replies: z.boolean(),
})
type IntegrationValues = z.infer<typeof integrationSchema>

const EVENTS = ['message.sent', 'message.delivered', 'message.read', 'message.failed', 'message.received'] as const

export function IntegrationsPage() {
  const integrations = useQuery({ queryKey: ['admin', 'integrations'], queryFn: () => api<Integration[]>('/integrations') })
  const [creating, setCreating] = useState(false)

  return (
    <>
      <PageHeader
        title="Integrations"
        description="Each integration is an application that can notify WoozApp users. Its name is what recipients see."
        actions={
          !creating && (
            <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
              New integration
            </Button>
          )
        }
      />
      {creating && <CreateIntegration onDone={() => setCreating(false)} />}
      <Panel>
        {integrations.isPending ? (
          <div className="flex justify-center py-12">
            <Spinner />
          </div>
        ) : integrations.isError ? (
          <div className="p-4">
            <Alert>{errorMessage(integrations.error)}</Alert>
          </div>
        ) : (
          <Table
            head={['Integration', 'Status', 'Live keys', 'Notifications', 'Last used', 'Created']}
            empty={
              integrations.data.length === 0 && (
                <EmptyRow>No integrations yet. Create one, e.g. “Examination Portal”, then generate an API key.</EmptyRow>
              )
            }
          >
            {integrations.data.map((i) => (
              <tr key={i.id} className="transition-colors duration-150 hover:bg-hover">
                <td>
                  <Link to={`/developer/integrations/${i.id}`} className="flex items-center gap-3 font-medium hover:underline">
                    <Avatar name={i.name} app label={i.icon} size={32} />
                    <span className="min-w-0">
                      <span className="block truncate">{i.name}</span>
                      {i.description && (
                        <span className="block max-w-[40ch] truncate text-sm font-normal text-ink-2">{i.description}</span>
                      )}
                    </span>
                  </Link>
                </td>
                <td>{i.is_active ? <Pill tone="green">Active</Pill> : <Pill tone="grey">Inactive</Pill>}</td>
                <td className="tabular-nums">{i.active_key_count}</td>
                <td className="tabular-nums">{i.messages_sent.toLocaleString()}</td>
                <td className="whitespace-nowrap text-ink-2 tabular-nums">{i.last_used_at ? formatDateTime(i.last_used_at) : 'Never'}</td>
                <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(i.created_at)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  )
}

function CreateIntegration({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { register, handleSubmit, formState: { errors } } = useForm<IntegrationValues>({
    resolver: zodResolver(integrationSchema),
    defaultValues: { name: '', description: '', icon: '', accepts_replies: false },
  })
  const create = useMutation({
    mutationFn: (values: IntegrationValues) => api<IntegrationDetail>('/integrations', { method: 'POST', body: values }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['admin'] })
      navigate(`/developer/integrations/${created.id}`)
    },
  })
  return (
    <Panel title="New integration" className="mb-6">
      <form onSubmit={handleSubmit((v) => create.mutate(v))} noValidate className="grid gap-4 p-4 sm:grid-cols-[1fr_2fr_110px]">
        {create.isError && (
          <div className="sm:col-span-3">
            <Alert>{errorMessage(create.error)}</Alert>
          </div>
        )}
        <Field label="Name" placeholder="Examination Portal" autoFocus error={errors.name?.message} {...register('name')} />
        <Field
          label="Description"
          placeholder="Exam schedules and reminders"
          error={errors.description?.message}
          {...register('description')}
        />
        <Field label="Initials" placeholder="EP" maxLength={2} error={errors.icon?.message} {...register('icon')} />
        <label className="flex items-start gap-2.5 text-base sm:col-span-3">
          <input type="checkbox" className="mt-1 size-4 accent-brand-600" {...register('accepts_replies')} />
          <span>
            Users can reply
            <span className="block text-sm text-ink-2">
              Replies (text and voice notes) reach the application through the <code>message.received</code> webhook.
            </span>
          </span>
        </label>
        <div className="flex gap-2 sm:col-span-3">
          <Button type="submit" loading={create.isPending}>
            Create integration
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  )
}

export function IntegrationDetailPage() {
  const { integrationId = '' } = useParams()
  const qc = useQueryClient()
  const detail = useQuery({
    queryKey: ['admin', 'integration', integrationId],
    queryFn: () => api<IntegrationDetail>(`/integrations/${integrationId}`),
  })
  const toggle = useMutation({
    mutationFn: (body: { is_active?: boolean; accepts_replies?: boolean }) =>
      api<IntegrationDetail>(`/integrations/${integrationId}`, { method: 'PATCH', body }),
    onSuccess: (updated) => {
      qc.setQueryData(['admin', 'integration', integrationId], updated)
      qc.invalidateQueries({ queryKey: ['admin', 'integrations'] })
    },
  })

  if (detail.isPending) {
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    )
  }
  if (detail.isError) return <Alert>{errorMessage(detail.error)}</Alert>
  const i = detail.data

  return (
    <>
      <Link
        to="/developer/integrations"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden /> All integrations
      </Link>
      <div className="mb-6 flex flex-wrap items-start gap-4">
        <Avatar name={i.name} app label={i.icon} size={56} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-[-0.01em]">{i.name}</h1>
            {i.is_active ? <Pill tone="green">Active</Pill> : <Pill tone="grey">Inactive</Pill>}
            {i.accepts_replies ? <Pill tone="green">Two-way</Pill> : <Pill tone="grey">Notifications only</Pill>}
          </div>
          {i.description && <p className="mt-1 text-ink-2">{i.description}</p>}
          <p className="mt-2 text-sm text-ink-2 tabular-nums">
            {i.messages_sent.toLocaleString()} notifications · {i.requests_total.toLocaleString()} API requests ·{' '}
            <span className={i.requests_failed ? 'text-danger' : ''}>{i.requests_failed.toLocaleString()} failed</span> ·
            last used {i.last_used_at ? formatDateTime(i.last_used_at) : 'never'}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={toggle.isPending && toggle.variables?.accepts_replies !== undefined}
          icon={<MessagesSquare className="size-4" aria-hidden />}
          onClick={() => toggle.mutate({ accepts_replies: !i.accepts_replies })}
        >
          {i.accepts_replies ? 'Turn off replies' : 'Allow replies'}
        </Button>
        <Button
          variant={i.is_active ? 'danger' : 'secondary'}
          size="sm"
          loading={toggle.isPending && toggle.variables?.is_active !== undefined}
          icon={<Power className="size-4" aria-hidden />}
          onClick={() => toggle.mutate({ is_active: !i.is_active })}
        >
          {i.is_active ? 'Deactivate' : 'Activate'}
        </Button>
      </div>
      {!i.is_active && (
        <div className="mb-6">
          <Alert tone="warning">Deactivated: every API key of this integration is refused with 403 until you activate it.</Alert>
        </div>
      )}
      {toggle.isError && <Alert>{errorMessage(toggle.error)}</Alert>}
      <ApiKeys integration={i} />
      <Webhooks integrationId={i.id} />
    </>
  )
}

function ApiKeys({ integration }: { integration: IntegrationDetail }) {
  const qc = useQueryClient()
  const [label, setLabel] = useState('')
  const [revealed, setRevealed] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['admin', 'integration', integration.id] })
    qc.invalidateQueries({ queryKey: ['admin', 'integrations'] })
  }
  const create = useMutation({
    mutationFn: (name: string) =>
      api<ApiKey & { key: string }>(`/integrations/${integration.id}/api-keys`, { method: 'POST', body: { name } }),
    onSuccess: (key) => {
      setRevealed(key.key)
      setLabel('')
      refresh()
    },
  })
  const revoke = useMutation({
    mutationFn: (keyId: string) => api(`/integrations/${integration.id}/api-keys/${keyId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setConfirming(null)
      refresh()
    },
  })

  return (
    <Panel title="API keys" className="mb-6">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (label.trim()) create.mutate(label.trim())
        }}
        className="flex flex-wrap items-end gap-2 border-b border-line p-4"
      >
        <Field
          label="New key label"
          placeholder="Production server"
          value={label}
          maxLength={80}
          onChange={(e) => setLabel(e.target.value)}
          className="min-w-[220px] flex-1"
        />
        <Button type="submit" size="lg" loading={create.isPending} disabled={!label.trim()} icon={<KeyRound className="size-4" aria-hidden />}>
          Generate key
        </Button>
      </form>
      {(create.isError || revoke.isError) && (
        <div className="px-4 pt-4">
          <Alert>{errorMessage(create.error ?? revoke.error)}</Alert>
        </div>
      )}
      <Table
        head={['Label', 'Key', 'Created', 'Last used', 'Status', '']}
        empty={integration.api_keys.length === 0 && <EmptyRow>No keys yet. Generate one to call the API.</EmptyRow>}
      >
        {integration.api_keys.map((key) => (
          <tr key={key.id}>
            <td className="font-medium">{key.name}</td>
            <td className="font-mono text-sm text-ink-2">{key.key_prefix}…</td>
            <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(key.created_at)}</td>
            <td className="whitespace-nowrap text-ink-2 tabular-nums">{key.last_used_at ? formatDateTime(key.last_used_at) : 'Never'}</td>
            <td>{key.is_active ? <Pill tone="green">Active</Pill> : <Pill tone="red">Revoked</Pill>}</td>
            <td className="text-right whitespace-nowrap">
              {key.is_active &&
                (confirming === key.id ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-sm text-ink-2">Revoke now?</span>
                    <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                      Keep
                    </Button>
                    <Button size="sm" variant="danger" loading={revoke.isPending} onClick={() => revoke.mutate(key.id)}>
                      Revoke
                    </Button>
                  </span>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(key.id)}>
                    Revoke
                  </Button>
                ))}
            </td>
          </tr>
        ))}
      </Table>
      <Dialog open={revealed !== null} title="Copy your API key now" onClose={() => setRevealed(null)}>
        <p className="text-base text-ink-2">
          This is the only time the full key is shown; WoozApp stores just a hash. Keep it in your server’s secret store,
          never in browser code.
        </p>
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-line bg-panel py-1.5 pr-1.5 pl-3">
          <code className="min-w-0 flex-1 font-mono text-sm break-all">{revealed}</code>
          <CopyButton value={revealed ?? ''} />
        </div>
        <div className="mt-5 flex justify-end">
          <Button onClick={() => setRevealed(null)}>I’ve saved it</Button>
        </div>
      </Dialog>
    </Panel>
  )
}

function Webhooks({ integrationId }: { integrationId: string }) {
  const qc = useQueryClient()
  const [url, setUrl] = useState('')
  const [events, setEvents] = useState<string[]>([...EVENTS])
  const [secret, setSecret] = useState<string | null>(null)
  const hooks = useQuery({
    queryKey: ['admin', 'webhooks', integrationId],
    queryFn: () => api<Webhook[]>(`/integrations/${integrationId}/webhooks`),
  })
  const deliveries = useQuery({
    queryKey: ['admin', 'webhook-deliveries', integrationId],
    queryFn: () => api<Page<WebhookDelivery>>(`/integrations/${integrationId}/webhook-deliveries`, { query: { page_size: 10 } }),
  })
  const create = useMutation({
    mutationFn: () =>
      api<Webhook & { secret: string }>(`/integrations/${integrationId}/webhooks`, {
        method: 'POST',
        body: { endpoint_url: url.trim(), events },
      }),
    onSuccess: (hook) => {
      setSecret(hook.secret)
      setUrl('')
      qc.invalidateQueries({ queryKey: ['admin', 'webhooks', integrationId] })
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/integrations/${integrationId}/webhooks/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'webhooks', integrationId] }),
  })

  return (
    <Panel
      title="Webhooks"
      actions={<span className="text-sm text-ink-2">Optional: WoozApp calls your server when a notification’s status changes.</span>}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (url.trim() && events.length) create.mutate()
        }}
        className="space-y-3 border-b border-line p-4"
      >
        <div className="flex flex-wrap items-end gap-2">
          <Field
            label="Endpoint URL"
            type="url"
            placeholder="https://exam-portal.example.com/woozapp/webhook"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="min-w-[260px] flex-1"
          />
          <Button type="submit" size="lg" loading={create.isPending} disabled={!url.trim() || !events.length} icon={<WebhookIcon className="size-4" aria-hidden />}>
            Add webhook
          </Button>
        </div>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
          <legend className="sr-only">Events</legend>
          {EVENTS.map((event) => (
            <label key={event} className="inline-flex items-center gap-2 font-mono text-sm">
              <input
                type="checkbox"
                className="size-4 accent-brand-600"
                checked={events.includes(event)}
                onChange={(e) => setEvents((list) => (e.target.checked ? [...list, event] : list.filter((x) => x !== event)))}
              />
              {event}
            </label>
          ))}
        </fieldset>
        {create.isError && <Alert>{errorMessage(create.error)}</Alert>}
      </form>
      <Table
        head={['Endpoint', 'Events', 'Created', '']}
        empty={hooks.data?.length === 0 && <EmptyRow>No webhooks. Status changes are still available from the status API.</EmptyRow>}
      >
        {hooks.data?.map((hook) => (
          <tr key={hook.id}>
            <td className="max-w-[320px] truncate font-mono text-sm">{hook.endpoint_url}</td>
            <td className="text-sm text-ink-2">{hook.subscribed_events.join(', ')}</td>
            <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(hook.created_at)}</td>
            <td className="text-right">
              <Button size="sm" variant="ghost" loading={remove.isPending && remove.variables === hook.id} onClick={() => remove.mutate(hook.id)}>
                Remove
              </Button>
            </td>
          </tr>
        ))}
      </Table>
      {!!deliveries.data?.items.length && (
        <>
          <h3 className="border-t border-line px-4 pt-4 pb-1 text-base font-semibold">Recent deliveries</h3>
          <Table head={['Event', 'Result', 'Attempts', 'Next retry', 'Created']}>
            {deliveries.data.items.map((d) => (
              <tr key={d.id}>
                <td className="font-mono text-sm">{d.event_type}</td>
                <td>
                  {d.delivered_at ? (
                    <Pill tone="green">Delivered</Pill>
                  ) : d.next_retry_at ? (
                    <Pill tone="amber">Retrying</Pill>
                  ) : (
                    <Pill tone="red">Failed</Pill>
                  )}
                  {d.response_status !== null && <span className="ml-2"><HttpStatus status={d.response_status} /></span>}
                  {d.last_error && <span className="ml-2 text-xs text-ink-2">{d.last_error}</span>}
                </td>
                <td className="tabular-nums">{d.attempt_count}</td>
                <td className="whitespace-nowrap text-ink-2 tabular-nums">{d.delivered_at ? '—' : formatDateTime(d.next_retry_at)}</td>
                <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(d.created_at)}</td>
              </tr>
            ))}
          </Table>
        </>
      )}
      <Dialog open={secret !== null} title="Webhook signing secret" onClose={() => setSecret(null)}>
        <p className="text-base text-ink-2">
          Use it to verify the <code className="font-mono text-sm">X-WoozApp-Signature</code> header on every request.
          It won’t be shown again.
        </p>
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-line bg-panel py-1.5 pr-1.5 pl-3">
          <code className="min-w-0 flex-1 font-mono text-sm break-all">{secret}</code>
          <CopyButton value={secret ?? ''} />
        </div>
        <p className="mt-3 flex items-start gap-2 text-sm text-ink-2">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          Deliveries are at-least-once: de-duplicate on the event id.
        </p>
        <div className="mt-5 flex justify-end">
          <Button onClick={() => setSecret(null)}>Done</Button>
        </div>
      </Dialog>
    </Panel>
  )
}
