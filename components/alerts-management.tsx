'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { AlertTriangle, Bell, Check, ChevronLeft, ChevronRight, CircleAlert, Clock3, RefreshCw, Search, ShieldAlert } from 'lucide-react'
import { api, type ApiMonitoringAlert, type SupervisorSummary } from '@/lib/api'
import { AdminButton, AdminEmpty, AdminError, AdminField, AdminKpi, AdminLoading, AdminPanel, adminInputClass } from '@/components/admin-ui'
import { useRealtimeEvents } from '@/hooks/use-realtime-events'
import { userFacingClientError } from '@/lib/user-facing-errors.mjs'

const PAGE_SIZE = 8
function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Fecha no disponible' : date.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
}

function severityLabel(severity: string) {
  const labels: Record<string, string> = { CRITICAL: 'Crítica', HIGH: 'Alta', WARNING: 'Advertencia', INFO: 'Informativa', LOW: 'Baja' }
  return labels[severity.toUpperCase()] ?? severity.toLowerCase()
}

function severityStyle(severity: string) {
  switch (severity.toUpperCase()) {
    case 'CRITICAL': return 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300'
    case 'HIGH': return 'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300'
    case 'WARNING': return 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'
    default: return 'border-border bg-muted/60 text-muted-foreground'
  }
}

function eventTypeLabel(type: string) {
  const labels: Record<string, string> = {
    OUT_OF_RANGE: 'Fuera de rango',
    SECURITY_LOCKOUT: 'Bloqueo de seguridad',
    PRESSURE_DROP: 'Caída de presión',
    TEMPERATURE_HIGH: 'Temperatura alta',
    HUMIDITY_HIGH: 'Humedad alta',
    SENSOR_OFFLINE: 'Sensor sin conexión',
  }
  return labels[type.toUpperCase()] ?? type.toLowerCase().replaceAll('_', ' ')
}

function AlertCard({ alert, room, busy, onAcknowledge }: {
  alert: ApiMonitoringAlert
  room?: SupervisorSummary['rooms'][number]
  busy: boolean
  onAcknowledge: (id: number) => void
}) {
  const active = alert.status.toUpperCase() === 'ACTIVE'
  const critical = ['CRITICAL', 'HIGH'].includes(alert.severity.toUpperCase())
  const acknowledged = alert.status.toUpperCase() === 'ACKNOWLEDGED'
  return <article className="flex h-full flex-col rounded-2xl border border-border bg-card p-4 shadow-[var(--admin-panel-shadow)] transition duration-150 hover:-translate-y-0.5 sm:p-5">
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${active && critical ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : active ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'}`}>
          {active ? <AlertTriangle aria-hidden="true" className="size-5" /> : <Check aria-hidden="true" className="size-5" />}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex min-h-6 items-center rounded-full border px-2.5 text-xs font-semibold ${severityStyle(alert.severity)}`}>{severityLabel(alert.severity)}</span>
            <span className="text-xs text-muted-foreground">{eventTypeLabel(alert.type)}</span>
          </div>
          <p className="mt-2 text-sm font-semibold leading-5 text-card-foreground">{alert.message}</p>
        </div>
      </div>
      <span className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold ${active ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>
        <span aria-hidden="true" className={`size-1.5 rounded-full ${active ? 'bg-rose-600' : 'bg-emerald-600'}`} />{active ? 'Pendiente' : acknowledged ? 'Atendida' : 'Cerrada'}
      </span>
    </div>

    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">{room ? `${room.code} · ${room.name}` : `Cuarto ${alert.cleanroom_id}`}</span>
      {alert.device_id !== null && <span>Dispositivo {alert.device_id}</span>}
      <time className="inline-flex items-center gap-1" dateTime={alert.created_at}><Clock3 aria-hidden="true" className="size-3.5" />{formatDate(alert.created_at)}</time>
    </div>
    {alert.acknowledged_at && <p className="mt-2 text-xs text-muted-foreground">Atendida el {formatDate(alert.acknowledged_at)}</p>}

    {active && <div className="mt-auto flex justify-end pt-5"><AdminButton type="button" onClick={() => onAcknowledge(alert.id)} disabled={busy}><Check aria-hidden="true" className="size-4" />{busy ? 'Actualizando…' : 'Atender aviso'}</AdminButton></div>}
  </article>
}

export function AlertsManagement() {
  const [roomFilter, setRoomFilter] = useState('')
  const [severityFilter, setSeverityFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'acknowledged'>('all')
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [acknowledgingId, setAcknowledgingId] = useState<number | null>(null)
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')

  const alertQuery = roomFilter ? `?cleanroom_id=${encodeURIComponent(roomFilter)}` : ''
  const { data: alertsRaw, error: alertsError, isLoading: alertsLoading, mutate: mutateAlerts } = useSWR(['operational-alerts', roomFilter], () => api.notices(alertQuery), { refreshInterval: 60000 })
  const { data: summary, error: summaryError } = useSWR<SupervisorSummary>('supervisor-summary', () => api.supervisorSummary())
  useRealtimeEvents({ mutateKeys: ['operational-alerts'] })

  const alerts = Array.isArray(alertsRaw) ? alertsRaw : []
  const availableSeverities = useMemo(() => [...new Set(alerts.map((alert) => alert.severity.toUpperCase()))]
    .sort((a, b) => {
      const rank = (value: string) => ({ CRITICAL: 0, HIGH: 1, WARNING: 2, MEDIUM: 3, LOW: 4, INFO: 5 }[value] ?? 6)
      return rank(a) - rank(b) || a.localeCompare(b)
    }), [alerts])
  const rooms = summary?.rooms ?? []
  const roomById = useMemo(() => new Map(rooms.map((room) => [room.id, room])), [rooms])
  const activeAlerts = alerts.filter((alert) => alert.status.toUpperCase() === 'ACTIVE')
  const highPriorityAlerts = activeAlerts.filter((alert) => ['CRITICAL', 'HIGH'].includes(alert.severity.toUpperCase()))
  const roomsAffected = new Set(activeAlerts.map((alert) => alert.cleanroom_id)).size
  const acknowledgedAlerts = alerts.filter((alert) => alert.status.toUpperCase() === 'ACKNOWLEDGED')

  const filteredAlerts = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('es-MX')
    return alerts
      .filter((alert) => !severityFilter || alert.severity.toUpperCase() === severityFilter)
      .filter((alert) => statusFilter === 'all' || (statusFilter === 'active' ? alert.status.toUpperCase() === 'ACTIVE' : alert.status.toUpperCase() === 'ACKNOWLEDGED'))
      .filter((alert) => {
        if (!term) return true
        const room = roomById.get(alert.cleanroom_id)
        return [alert.message, alert.type, alert.severity, alert.status, room?.code, room?.name, alert.device_id]
          .some((value) => String(value ?? '').toLocaleLowerCase('es-MX').includes(term))
      })
      .sort((a, b) => (sortOrder === 'newest' ? -1 : 1) * (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()))
  }, [alerts, severityFilter, statusFilter, search, roomById, sortOrder])
  const pageCount = Math.max(1, Math.ceil(filteredAlerts.length / PAGE_SIZE))
  const activePage = Math.min(page, pageCount - 1)
  const pageAlerts = filteredAlerts.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE)
  const setFilter = (change: () => void) => { change(); setPage(0) }

  const acknowledge = async (id: number) => {
    setAcknowledgingId(id)
    setActionError('')
    setSuccess('')
    try {
      await api.acknowledgeNotice(id)
      await mutateAlerts()
      setSuccess('El aviso se marcó como atendido.')
    } catch (cause) {
      setActionError(userFacingClientError(cause))
    } finally {
      setAcknowledgingId(null)
    }
  }

  return <div className="flex flex-col gap-6 sm:gap-7">
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><h1 className="text-3xl font-semibold tracking-[-0.035em] text-foreground sm:text-[2.15rem]">Centro de avisos</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Prioriza las alertas pendientes, identifica los cuartos afectados y registra su atención.</p></div><AdminButton type="button" variant="secondary" onClick={() => void mutateAlerts()} disabled={alertsLoading}><RefreshCw aria-hidden="true" className={`size-4 ${alertsLoading ? 'animate-spin' : ''}`} />Actualizar</AdminButton></header>

    {(alertsError || summaryError) && <AdminError error={alertsError ?? summaryError} fallback="No se pudieron cargar los avisos. Inténtalo de nuevo." />}
    {actionError && <AdminError error={actionError} />}
    {success && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">{success}</div>}

    <section aria-label="Indicadores de avisos" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <AdminKpi label="Avisos pendientes" value={alertsLoading && !alertsRaw ? '—' : activeAlerts.length.toLocaleString('es-MX')} detail="Dentro de los últimos 100 avisos" icon={<Bell className="size-4" />} tone="amber" />
      <AdminKpi label="Prioridad alta" value={alertsLoading && !alertsRaw ? '—' : highPriorityAlerts.length.toLocaleString('es-MX')} detail="Críticos y altos sin atender" icon={<ShieldAlert className="size-4" />} tone="rose" />
      <AdminKpi label="Cuartos afectados" value={alertsLoading && !alertsRaw ? '—' : roomsAffected.toLocaleString('es-MX')} detail="Con al menos un aviso pendiente" icon={<CircleAlert className="size-4" />} tone="slate" />
      <AdminKpi label="Avisos atendidos" value={alertsLoading && !alertsRaw ? '—' : acknowledgedAlerts.length.toLocaleString('es-MX')} detail="En los últimos 100 avisos recibidos" icon={<Check className="size-4" />} tone="teal" />
    </section>

    <AdminPanel className="overflow-visible">
      <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-[minmax(15rem,1.5fr)_1fr_1fr_1fr]">
        <AdminField label="Buscar avisos"><div className="relative"><Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><input className={`${adminInputClass} pl-9`} type="search" value={search} onChange={(event) => setFilter(() => setSearch(event.target.value))} placeholder="Mensaje, cuarto o dispositivo" /></div></AdminField>
        <AdminField label="Cuarto limpio"><select className={adminInputClass} value={roomFilter} onChange={(event) => { setRoomFilter(event.target.value); setPage(0) }}><option value="">Todos los cuartos</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.code} · {room.name}</option>)}</select></AdminField>
        <AdminField label="Severidad"><select className={adminInputClass} value={severityFilter} onChange={(event) => setFilter(() => setSeverityFilter(event.target.value))}><option value="">Todas las severidades</option>{availableSeverities.map((severity) => <option key={severity} value={severity}>{severityLabel(severity)}</option>)}</select></AdminField>
        <AdminField label="Orden"><select className={adminInputClass} value={sortOrder} onChange={(event) => setFilter(() => setSortOrder(event.target.value as 'newest' | 'oldest'))}><option value="newest">Más recientes primero</option><option value="oldest">Más antiguas primero</option></select></AdminField>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3 sm:px-5" role="group" aria-label="Filtrar avisos por estado">
        {([{ key: 'all', label: `Todos (${alerts.length})` }, { key: 'active', label: `Pendientes (${activeAlerts.length})` }, { key: 'acknowledged', label: `Atendidos (${acknowledgedAlerts.length})` }] as const).map(({ key, label }) => <button key={key} type="button" aria-pressed={statusFilter === key} onClick={() => setFilter(() => setStatusFilter(key))} className={`min-h-11 rounded-full border px-3 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${statusFilter === key ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:bg-muted'}`}>{label}</button>)}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{filteredAlerts.length} resultados</span>
      </div>
    </AdminPanel>

    <AdminPanel title="Avisos registrados" description="Los más recientes aparecen primero. La lista incluye hasta 100 avisos.">
      {alertsLoading && !alertsRaw ? <AdminLoading label="Cargando avisos…" /> : alertsError && !alertsRaw ? <AdminEmpty title="No se pudieron cargar los avisos" description="Comprueba tu conexión e inténtalo de nuevo." /> : filteredAlerts.length ? <>
        <ul className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5" aria-live="polite">{pageAlerts.map((alert) => <li key={alert.id}><AlertCard alert={alert} room={roomById.get(alert.cleanroom_id)} busy={acknowledgingId !== null} onAcknowledge={(id) => void acknowledge(id)} /></li>)}</ul>
        {filteredAlerts.length > PAGE_SIZE && <div className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6"><p className="text-xs tabular-nums text-muted-foreground">{activePage * PAGE_SIZE + 1}–{Math.min((activePage + 1) * PAGE_SIZE, filteredAlerts.length)} de {filteredAlerts.length} avisos</p><nav aria-label="Paginación de avisos" className="flex items-center justify-end gap-2"><AdminButton type="button" variant="secondary" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}><ChevronLeft aria-hidden="true" className="size-4" />Anterior</AdminButton><span className="px-2 text-xs tabular-nums text-muted-foreground">{activePage + 1} / {pageCount}</span><AdminButton type="button" variant="secondary" disabled={activePage >= pageCount - 1} onClick={() => setPage(activePage + 1)}>Siguiente<ChevronRight aria-hidden="true" className="size-4" /></AdminButton></nav></div>}
      </> : <AdminEmpty title={alerts.length ? 'No hay avisos que coincidan' : 'No hay avisos registrados'} description={alerts.length ? 'Cambia los filtros o la búsqueda para consultar otros avisos.' : 'Cuando se registre un aviso para tus cuartos, aparecerá aquí.'} action={alerts.length ? <AdminButton type="button" variant="secondary" onClick={() => { setRoomFilter(''); setSeverityFilter(''); setStatusFilter('all'); setSearch(''); setPage(0) }}>Limpiar filtros</AdminButton> : undefined} />}
    </AdminPanel>
  </div>
}
