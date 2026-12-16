import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api, errorMessage } from '../../api/client'
import { StatusTicks } from '../../components/chat/StatusTicks'
import { Alert, CopyButton, Spinner } from '../../components/ui'
import type { ApiLog, Integration, MessageLog, Page } from '../../types/api'
import { formatDateTime, formatPhone } from '../../utils/format'
import { EmptyRow, HttpStatus, PageHeader, Pagination, Panel, Select, shortId, Table } from './shared'

const PAGE_SIZE = 25

function useIntegrationOptions() {
  return useQuery({ queryKey: ['admin', 'integrations'], queryFn: () => api<Integration[]>('/integrations') })
}

function IntegrationFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const options = useIntegrationOptions()
  return (
    <Select label="Integration" value={value} onChange={(e) => onChange(e.target.value)} className="min-w-[200px]">
      <option value="">All integrations</option>
      {options.data?.map((i) => (
        <option key={i.id} value={i.id}>
          {i.name}
        </option>
      ))}
    </Select>
  )
}

function Body<T>({ query, children }: { query: { isPending: boolean; isError: boolean; error: unknown; data?: T }; children: (data: T) => React.ReactNode }) {
  if (query.isPending) {
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    )
  }
  if (query.isError || !query.data) {
    return (
      <div className="p-4">
        <Alert>{errorMessage(query.error)}</Alert>
      </div>
    )
  }
  return <>{children(query.data)}</>
}

export function ApiLogsPage() {
  const [integration, setIntegration] = useState('')
  const [outcome, setOutcome] = useState('')
  const [page, setPage] = useState(1)
  const logs = useQuery({
    queryKey: ['admin', 'api-logs', integration, outcome, page],
    queryFn: () =>
      api<Page<ApiLog>>('/admin/api-logs', {
        query: { integration_id: integration, outcome, page, page_size: PAGE_SIZE },
      }),
    placeholderData: keepPreviousData,
  })

  return (
    <>
      <PageHeader
        title="API logs"
        description="Every request to the notification API. Headers and request bodies are never stored, so keys can’t leak here."
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <IntegrationFilter value={integration} onChange={(v) => (setIntegration(v), setPage(1))} />
        <Select label="Outcome" value={outcome} onChange={(e) => (setOutcome(e.target.value), setPage(1))}>
          <option value="">All</option>
          <option value="success">Succeeded</option>
          <option value="failure">Failed</option>
        </Select>
      </div>
      <Panel>
        <Body query={logs}>
          {(data) => (
            <>
              <Table
                head={['Time', 'Integration', 'Request', 'Status', 'Duration', 'Error']}
                empty={data.items.length === 0 && <EmptyRow>No requests match these filters.</EmptyRow>}
              >
                {data.items.map((log) => (
                  <tr key={log.id}>
                    <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(log.created_at)}</td>
                    <td>{log.integration_name ?? <span className="text-ink-2">Unknown key</span>}</td>
                    <td className="font-mono text-sm whitespace-nowrap">
                      <span className="font-semibold">{log.method}</span> {log.endpoint}
                    </td>
                    <td>
                      <HttpStatus status={log.response_status} />
                    </td>
                    <td className="text-ink-2 tabular-nums">{log.duration_ms} ms</td>
                    <td className="font-mono text-sm text-ink-2">{log.error_code ?? '—'}</td>
                  </tr>
                ))}
              </Table>
              <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
            </>
          )}
        </Body>
      </Panel>
    </>
  )
}

export function MessageLogsPage() {
  const [integration, setIntegration] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const logs = useQuery({
    queryKey: ['admin', 'message-logs', integration, status, page],
    queryFn: () =>
      api<Page<MessageLog>>('/admin/message-logs', {
        query: { integration_id: integration, status, page, page_size: PAGE_SIZE },
      }),
    placeholderData: keepPreviousData,
  })

  return (
    <>
      <PageHeader
        title="Message logs"
        description="Notifications sent by integrations and how far each one got: stored, delivered to a device, or read."
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <IntegrationFilter value={integration} onChange={(v) => (setIntegration(v), setPage(1))} />
        <Select label="Status" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
          <option value="">Any status</option>
          <option value="sent">Sent</option>
          <option value="delivered">Delivered</option>
          <option value="read">Read</option>
        </Select>
      </div>
      <Panel>
        <Body query={logs}>
          {(data) => (
            <>
              <Table
                head={['Sent', 'Message', 'Recipient', 'Integration', 'Status', 'Delivered', 'Read']}
                empty={data.items.length === 0 && <EmptyRow>No notifications match these filters.</EmptyRow>}
              >
                {data.items.map((m) => (
                  <tr key={m.message_id}>
                    <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(m.created_at)}</td>
                    <td className="max-w-[260px]">
                      <span className="flex items-center gap-1">
                        <code className="font-mono text-xs text-ink-2">{shortId(m.message_id)}</code>
                        <CopyButton value={m.message_id} label="ID" className="h-6 px-1.5 text-xs" />
                      </span>
                      <span className="block truncate text-sm" title={m.content_preview}>
                        {m.content_preview}
                      </span>
                    </td>
                    <td className="whitespace-nowrap tabular-nums">{formatPhone(m.recipient)}</td>
                    <td>{m.integration_name}</td>
                    <td>
                      <span className="inline-flex items-center gap-1.5 capitalize">
                        <StatusTicks status={m.status} />
                        {m.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(m.delivered_at)}</td>
                    <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(m.read_at)}</td>
                  </tr>
                ))}
              </Table>
              <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
            </>
          )}
        </Body>
      </Panel>
    </>
  )
}
