'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  Activity,
  ArrowLeftRight,
  AlertTriangle,
  Bot,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Lock,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Users,
  Wind,
} from 'lucide-react'
import {
  api,
  type AgentDecision,
  type SupervisorRoomSummary,
  type SupervisorSummary,
} from '@/lib/api'
import { AdminButton, AdminEmpty, AdminError, AdminField, AdminKpi, AdminLoading, AdminPageHeader, AdminPanel, adminInputClass } from '@/components/admin-ui'
import { userFacingClientError } from '@/lib/user-facing-errors.mjs'
import { useRealtimeEvents } from '@/hooks/use-realtime-events'
import { AgentConsole } from '@/components/agent-drawer'

function normalizeDecisions(value: unknown): AgentDecision[] {
  if (Array.isArray(value)) return value as AgentDecision[]
  if (value && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items)) {
    return (value as { items: AgentDecision[] }).items
  }
  return []
}

function formatDateTime(value?: string | null) {
  if (!value) return 'Fecha no disponible'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Fecha no disponible'
  return date.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })
}

function formatChartDate(value: string) {
  const date = new Date(`${value}T12:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })
}

const METRIC_LABELS: Record<string, string> = {
  temperature: 'Temperatura',
  humidity: 'Humedad',
  pm25: 'PM2.5',
  pressure: 'Presión',
}

function decisionStyle(decisionType: string) {
  const type = decisionType.toUpperCase()
  if (type === 'ALLOW') {
    return {
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
      label: 'Permitido',
    }
  }
  if (type === 'DENY') {
    return {
      badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
      label: 'Denegado',
    }
  }
  if (type === 'LOCK') {
    return {
      badge: 'bg-yellow-50 text-yellow-800 border-yellow-200 dark:bg-yellow-500/15 dark:text-yellow-300 dark:border-yellow-500/30',
      label: 'Bloqueo',
    }
  }
  if (type === 'COMMAND') {
    return {
      badge: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/30',
      label: 'Comando',
    }
  }
  return {
    badge: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700/40 dark:text-slate-200 dark:border-slate-600',
    label: type === 'ALERT' ? 'Aviso' : type || 'Aviso',
  }
}

export function SupervisorDashboard() {
  const [periodDays, setPeriodDays] = useState(7)
  const [selectedRoom, setSelectedRoom] = useState('')
  const [roomPage, setRoomPage] = useState(0)
  const summaryQuery = useMemo(() => {
    const end = new Date()
    const start = new Date(end.getTime() - periodDays * 86400000)
    const params = new URLSearchParams({ start_at: start.toISOString(), end_at: end.toISOString() })
    if (selectedRoom) params.set('cleanroom_id', selectedRoom)
    return `?${params.toString()}`
  }, [periodDays, selectedRoom])
  const {
    data: summary,
    error: summaryError,
    isLoading: summaryLoading,
    mutate: mutateSummary,
  } = useSWR<SupervisorSummary>(['supervisor-summary', summaryQuery], () => api.supervisorSummary(summaryQuery))

  const [decisionFilter, setDecisionFilter] = useState<string>('ALL')
  const {
    data: decisionsRaw,
    isLoading: decisionsLoading,
    mutate: mutateDecisions,
  } = useSWR(['agent-decisions', decisionFilter], () => {
    const query = decisionFilter !== 'ALL' ? `?decision_type=${decisionFilter}&limit=25` : '?limit=25'
    return api.agent.decisions(query)
  })

  const { status: realtimeStatus } = useRealtimeEvents({
    mutateKeys: ['supervisor-summary', 'agent-decisions'],
  })

  const [commandBusyKey, setCommandBusyKey] = useState<string | null>(null)
  const [commandNotice, setCommandNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)

  const rooms = summary?.rooms ?? []
  const decisions = useMemo(() => normalizeDecisions(decisionsRaw), [decisionsRaw])
  const roomConditionData = useMemo(() => rooms.map((room) => {
    const comparable = Object.values(room.metrics ?? {}).filter((metric) =>
      typeof metric.value === 'number' && Number.isFinite(metric.value)
      && typeof metric.min_value === 'number' && Number.isFinite(metric.min_value)
      && typeof metric.max_value === 'number' && Number.isFinite(metric.max_value),
    )
    return {
      code: room.code,
      name: room.name,
      inRange: comparable.filter((metric) => metric.in_range).length,
      outOfRange: comparable.filter((metric) => !metric.in_range).length,
      comparable: comparable.length,
    }
  }).filter((room) => room.comparable > 0), [rooms])
  const comparableCount = roomConditionData.reduce((total, room) => total + room.comparable, 0)
  const outOfRangeCount = roomConditionData.reduce((total, room) => total + room.outOfRange, 0)
  const totalCapacity = rooms.reduce((total, room) => total + (Number.isFinite(room.capacity) ? room.capacity : 0), 0)
  const denialRate = summary?.total_events ? Math.round((summary.denied / summary.total_events) * 1000) / 10 : null
  const roomsPerPage = 2
  const roomPageCount = Math.max(1, Math.ceil(rooms.length / roomsPerPage))
  const currentRoomPage = Math.min(roomPage, roomPageCount - 1)
  const visibleRooms = rooms.slice(currentRoomPage * roomsPerPage, (currentRoomPage + 1) * roomsPerPage)
  const chartStyle = {
    grid: 'var(--border)',
    tick: 'var(--muted-foreground)',
    tooltip: { borderRadius: 12, borderColor: 'var(--border)', backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)' },
  }

  const triggerDeviceCommand = async (
    room: SupervisorRoomSummary,
    command: 'bloquear' | 'normal' | 'leer_ahora',
  ) => {
    if (!room.device_id) {
      setCommandNotice({
        tone: 'err',
        text: `El cuarto ${room.code} no tiene un dispositivo IoT vinculado.`,
      })
      return
    }
    const commandLabel = {
      bloquear: 'Bloquear acceso por 60 segundos',
      normal: 'Restablecer modo normal',
      leer_ahora: 'Solicitar lectura',
    }[command]
    const key = `${room.id}-${command}`
    setCommandBusyKey(key)
    setCommandNotice(null)
    try {
      const payload = command === 'bloquear' ? { duration_seconds: 60, source: 'supervisor_dashboard' } : {}
      await api.sendCommand({ device_id: room.device_id, command, payload })
      setCommandNotice({
        tone: 'ok',
        text: `${commandLabel} enviado a ${room.device_code ?? 'el dispositivo'} del cuarto ${room.code}.`,
      })
      void mutateSummary()
      void mutateDecisions()
    } catch (cause) {
      setCommandNotice({
        tone: 'err',
        text: userFacingClientError(cause),
      })
    } finally {
      setCommandBusyKey(null)
    }
  }

  const refreshAll = () => {
    void mutateSummary()
    void mutateDecisions()
  }

  return (
    <div className="flex flex-col gap-6 sm:gap-7">
      <AdminPageHeader
        eyebrow="Supervisión · operación"
        title="Centro de supervisión"
        description="Consulta accesos, aforo y condiciones ambientales de tus cuartos limpios."
        actions={<div className="grid w-full gap-3 sm:grid-cols-2 lg:w-auto lg:min-w-[24rem]">
          <AdminField label="Periodo">
            <select aria-label="Periodo de actividad" value={periodDays} onChange={(event) => setPeriodDays(Number(event.target.value))} className={adminInputClass}>
              <option value={7}>Últimos 7 días</option>
              <option value={30}>Últimos 30 días</option>
              <option value={90}>Últimos 90 días</option>
            </select>
          </AdminField>
          <AdminField label="Cuarto">
            <select aria-label="Cuarto asignado" value={selectedRoom} onChange={(event) => { setSelectedRoom(event.target.value); setRoomPage(0) }} className={adminInputClass}>
              <option value="">Todos mis cuartos</option>
              {rooms.map((room) => <option key={room.id} value={room.id}>{room.code} · {room.name}</option>)}
            </select>
          </AdminField>
          <div className="flex items-center justify-between gap-2 sm:col-span-2">
            <span className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-xs font-semibold ${realtimeStatus === 'connected' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300' : 'border-yellow-200 bg-yellow-50 text-yellow-900 dark:border-yellow-500/30 dark:bg-yellow-500/10 dark:text-yellow-300'}`}>
              <span aria-hidden="true" className={`size-2 rounded-full ${realtimeStatus === 'connected' ? 'animate-pulse bg-emerald-500' : 'bg-yellow-500'}`} />
              {realtimeStatus === 'connected' ? 'En vivo' : realtimeStatus === 'reconnecting' ? 'Reconectando…' : 'Conectando…'}
            </span>
            <AdminButton type="button" variant="secondary" onClick={refreshAll} disabled={summaryLoading}>
              <RefreshCw aria-hidden="true" className={`size-4 ${summaryLoading ? 'animate-spin' : ''}`} />
              {summaryLoading ? 'Actualizando…' : 'Actualizar'}
            </AdminButton>
          </div>
        </div>}
      />

      {summaryError && <AdminError error={summaryError} fallback="No se pudo cargar el resumen de supervisión. Inténtalo de nuevo." />}

      <section aria-label="Indicadores de supervisión" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <AdminKpi label="Eventos de acceso" value={!summary ? '—' : summary.total_events.toLocaleString('es-MX')} detail={!summary ? (summaryLoading ? 'Consultando el periodo…' : 'Información no disponible') : `${summary.entries.toLocaleString('es-MX')} entradas · ${summary.exits.toLocaleString('es-MX')} salidas`} icon={<ArrowLeftRight className="size-4" />} tone="slate" />
        <AdminKpi label="Accesos denegados" value={!summary ? '—' : summary.denied.toLocaleString('es-MX')} detail={!summary ? (summaryLoading ? 'Consultando el periodo…' : 'Información no disponible') : denialRate === null ? 'Sin eventos para calcular proporción' : `${denialRate}% de los eventos del periodo`} icon={<ShieldAlert className="size-4" />} tone="rose" />
        <AdminKpi label="Ocupación actual" value={!summary ? '—' : rooms.length ? `${summary.current_occupancy} / ${totalCapacity}` : '—'} detail={!summary ? (summaryLoading ? 'Consultando cuartos…' : 'Información no disponible') : rooms.length ? 'Personas dentro / capacidad registrada' : 'No hay cuartos asignados'} icon={<Users className="size-4" />} tone="teal" />
        <AdminKpi label="Avisos activos" value={!summary ? '—' : String(summary.active_alerts)} detail={summary ? 'Estado actual de tus cuartos' : summaryLoading ? 'Consultando avisos…' : 'Información no disponible'} icon={<AlertTriangle className="size-4" />} tone={(summary?.active_alerts ?? 0) > 0 ? 'amber' : 'teal'} />
        <AdminKpi label="Variables fuera de rango" value={!summary ? '—' : comparableCount ? outOfRangeCount.toLocaleString('es-MX') : '—'} detail={!summary ? (summaryLoading ? 'Revisando lecturas actuales…' : 'Información no disponible') : comparableCount ? `${comparableCount.toLocaleString('es-MX')} lecturas actuales con límites` : 'Sin lecturas comparables con límites'} icon={<Wind className="size-4" />} tone={outOfRangeCount > 0 ? 'rose' : 'teal'} />
      </section>

      <section aria-label="Accesos y estado ambiental" className="grid min-w-0 gap-5 xl:grid-cols-2">
        <AdminPanel title="Accesos por día" description="Eventos permitidos y denegados · periodo seleccionado">
          {!summary && summaryLoading ? <div role="status" className="m-5 h-64 animate-pulse rounded-xl bg-muted" /> : summaryError && !summary ? <AdminEmpty title="No se pudieron cargar los accesos" description="Vuelve a intentarlo en unos momentos." /> : (summary?.access_series ?? []).length ? <div className="p-4 sm:p-5"><div className="h-64 w-full" role="img" aria-label="Gráfica de accesos permitidos y denegados por día"><ResponsiveContainer width="100%" height="100%"><AreaChart data={summary?.access_series ?? []} margin={{ top: 8, right: 10, bottom: 0, left: -18 }} accessibilityLayer><CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartStyle.grid} /><XAxis dataKey="date" tickFormatter={(value) => formatChartDate(String(value))} tickLine={false} axisLine={false} minTickGap={24} tick={{ fill: chartStyle.tick, fontSize: 11 }} /><YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: chartStyle.tick, fontSize: 11 }} /><Tooltip labelFormatter={(label) => formatChartDate(String(label))} contentStyle={chartStyle.tooltip} /><Legend wrapperStyle={{ fontSize: 12, color: chartStyle.tick }} /><Area type="monotone" dataKey="allowed" name="Permitidos" stackId="access" stroke="#087f7b" strokeWidth={2.5} fill="#087f7b" fillOpacity={0.18} /><Area type="monotone" dataKey="denied" name="Denegados" stackId="access" stroke="#e11d48" strokeWidth={2.5} fill="#e11d48" fillOpacity={0.16} /></AreaChart></ResponsiveContainer></div><p className="mt-2 text-xs leading-5 text-muted-foreground">{(summary?.total_events ?? 0).toLocaleString('es-MX')} eventos · {(summary?.entries ?? 0).toLocaleString('es-MX')} entradas · {(summary?.exits ?? 0).toLocaleString('es-MX')} salidas</p></div> : <AdminEmpty title="Sin eventos de acceso" description="No hay registros en el periodo y cuarto seleccionados." />}
        </AdminPanel>

        <AdminPanel title="Estado ambiental por cuarto" description="Lecturas actuales comparadas con los límites definidos para cada variable">
          {!summary && summaryLoading ? <div role="status" className="m-5 h-64 animate-pulse rounded-xl bg-muted" /> : summaryError && !summary ? <AdminEmpty title="No se pudo cargar el estado ambiental" description="Vuelve a intentarlo en unos momentos." /> : roomConditionData.length ? <div className="p-4 sm:p-5"><div className="w-full" style={{ height: Math.max(240, roomConditionData.length * 40) }} role="img" aria-label="Comparación de variables ambientales dentro y fuera de rango por cuarto"><ResponsiveContainer width="100%" height="100%"><BarChart data={roomConditionData} layout="vertical" margin={{ top: 4, right: 12, bottom: 0, left: 4 }} accessibilityLayer><CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={chartStyle.grid} /><XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: chartStyle.tick, fontSize: 11 }} /><YAxis type="category" dataKey="code" width={64} tickLine={false} axisLine={false} tick={{ fill: chartStyle.tick, fontSize: 11 }} /><Tooltip formatter={(value, name) => [value, name]} labelFormatter={(code) => roomConditionData.find((room) => room.code === code)?.name ?? String(code)} contentStyle={chartStyle.tooltip} /><Legend wrapperStyle={{ fontSize: 12, color: chartStyle.tick }} /><Bar dataKey="inRange" name="Dentro de rango" stackId="conditions" fill="#0f9f82" maxBarSize={22} /><Bar dataKey="outOfRange" name="Fuera de rango" stackId="conditions" fill="#e11d48" radius={[0, 4, 4, 0]} maxBarSize={22} /></BarChart></ResponsiveContainer></div><p className="mt-3 text-xs leading-5 text-muted-foreground">{comparableCount.toLocaleString('es-MX')} variables comparables · {outOfRangeCount.toLocaleString('es-MX')} fuera de rango. Se excluyen lecturas sin límites configurados.</p></div> : <AdminEmpty title="Sin lecturas comparables" description="Se necesitan lecturas actuales y límites definidos para mostrar el estado ambiental." />}
        </AdminPanel>
      </section>

      {commandNotice && (
        <div
          role={commandNotice.tone === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border px-4 py-3 text-sm ${
            commandNotice.tone === 'err'
              ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-200'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-200'
          }`}
        >
          {commandNotice.text}
        </div>
      )}

      <section aria-labelledby="rooms-heading" className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="rooms-heading" className="text-lg font-semibold tracking-tight text-foreground">Estado por cuarto limpio</h2>
            <p className="mt-1 text-sm text-muted-foreground">Aforo, ocupantes, lecturas y controles disponibles.</p>
          </div>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <span className="text-xs tabular-nums text-muted-foreground">
              {rooms.length} {rooms.length === 1 ? 'cuarto asignado' : 'cuartos asignados'}
            </span>
            {rooms.length > roomsPerPage && <nav aria-label="Paginación de cuartos" className="flex items-center gap-2">
              <span aria-live="polite" className="min-w-20 text-center text-xs tabular-nums text-muted-foreground">
                {currentRoomPage * roomsPerPage + 1}–{Math.min((currentRoomPage + 1) * roomsPerPage, rooms.length)} de {rooms.length}
              </span>
              <button type="button" aria-label="Cuartos anteriores" disabled={currentRoomPage === 0} onClick={() => setRoomPage(currentRoomPage - 1)} className="inline-flex size-11 items-center justify-center rounded-xl border border-border bg-card text-foreground transition hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40">
                <ChevronLeft aria-hidden="true" className="size-4" />
              </button>
              <button type="button" aria-label="Siguientes cuartos" disabled={currentRoomPage >= roomPageCount - 1} onClick={() => setRoomPage(currentRoomPage + 1)} className="inline-flex size-11 items-center justify-center rounded-xl border border-border bg-card text-foreground transition hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40">
                <ChevronRight aria-hidden="true" className="size-4" />
              </button>
            </nav>}
          </div>
        </div>

        {summaryLoading ? (
          <AdminLoading label="Cargando el estado de tus cuartos…" />
        ) : summaryError && !summary ? (
          <AdminPanel><AdminEmpty title="No se pudo cargar el estado de los cuartos" description="Vuelve a intentarlo en unos momentos." /></AdminPanel>
        ) : rooms.length === 0 ? (
          <AdminPanel><AdminEmpty title="No hay cuartos asignados" description="Cuando tengas cuartos asignados, aquí podrás consultar aforo, lecturas y estado de sus dispositivos." /></AdminPanel>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            {visibleRooms.map((room) => {
              const occupancyRatio = room.capacity > 0
                ? Math.min(100, Math.round((room.current_occupancy / room.capacity) * 100))
                : 0
              const nearCapacity = room.capacity > 0 && room.current_occupancy >= room.capacity
              const metricEntries = Object.entries(room.metrics ?? {})
              const deviceStatusLabel = !room.device_id
                ? 'Sin dispositivo'
                : room.device_status === 'ACTIVE'
                  ? 'En línea'
                  : room.device_status === 'OFFLINE'
                    ? 'Sin conexión'
                    : 'Inactivo'

              return (
                <article
                  key={room.id}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-[#e5edf0] bg-white p-5 shadow-[0_8px_24px_rgba(18,49,66,0.04)] dark:border-[#1e3340] dark:bg-[#101e26]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-[#eff8f7] px-2.5 py-1 font-mono text-xs font-semibold text-[#067069] dark:bg-[#13313b] dark:text-[#5eead4]">
                          {room.code}
                        </span>
                        <span className="rounded-lg bg-[#f2f7f7] px-2.5 py-1 text-xs font-semibold text-[#29434e] dark:bg-[#15242e] dark:text-[#d7e6ea]">
                          {room.iso_class}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                            room.device_status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          <Radio className="size-3" />
                          {room.device_code ?? 'Dispositivo'} · {deviceStatusLabel}
                        </span>
                      </div>
                      <h3 className="mt-2 text-lg font-semibold text-[#163542] dark:text-[#e6f0f2]">
                        {room.name}
                      </h3>
                    </div>

                    <div className="text-right">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5a6f78] dark:text-[#94adb8]">
                        Aforo
                      </p>
                      <p className={`text-xl font-bold ${nearCapacity ? 'text-yellow-600 dark:text-yellow-300' : 'text-[#163542] dark:text-[#e6f0f2]'}`}>
                        {room.current_occupancy} / {room.capacity}
                      </p>
                    </div>
                  </div>

                  {/* Barra de ocupación + ocupantes */}
                  <div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#edf2f3] dark:bg-[#1e3340]">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          nearCapacity ? 'bg-yellow-500' : 'bg-[#067069] dark:bg-[#14b8a6]'
                        }`}
                        style={{ width: `${occupancyRatio}%` }}
                      />
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {room.occupants.length === 0 ? (
                        <span className="text-xs text-[#5a6f78] dark:text-[#94adb8]">
                          Sin personal dentro de la sala
                        </span>
                      ) : (
                        room.occupants.map((occ) => (
                          <span
                            key={`${occ.user_id}-${occ.uid_label}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dce8eb] bg-[#f7fbfa] px-2 py-1 text-[11px] font-medium text-[#29434e] dark:border-[#233a47] dark:bg-[#13222b] dark:text-[#d7e6ea]"
                          >
                            <span className="size-1.5 rounded-full bg-emerald-500" />
                            {occ.full_name}
                            <span className="font-mono text-[10px] text-[#5a6f78] dark:text-[#94adb8]">
                              {occ.uid_label}
                            </span>
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Métricas ambientales */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {metricEntries.length === 0 ? (
                      <div className="col-span-full rounded-xl bg-[#f7fbfa] p-3 text-xs text-[#5a6f78] dark:bg-[#13222b] dark:text-[#94adb8]">
                        Sin lecturas recientes registradas.
                      </div>
                    ) : (
                      metricEntries.map(([metricKey, metric]) => (
                        <div
                          key={metricKey}
                          className={`rounded-xl border p-3 ${
                            metric.value === null || metric.min_value === null || metric.max_value === null
                              ? 'border-border bg-muted/40'
                              : metric.in_range
                                ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/25 dark:bg-emerald-500/5'
                                : 'border-rose-200 bg-rose-50/70 dark:border-rose-500/30 dark:bg-rose-950/30'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-medium text-[#5a6f78] dark:text-[#94adb8]">
                              {METRIC_LABELS[metricKey] ?? metricKey}
                            </span>
                            <Wind
                              className={`size-3.5 ${
                                metric.value !== null && metric.min_value !== null && metric.max_value !== null
                                  ? metric.in_range ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-400'
                                  : 'text-muted-foreground'
                              }`}
                            />
                          </div>
                          <p className="mt-1.5 text-base font-bold text-[#163542] dark:text-[#e6f0f2]">
                            {metric.value !== null ? `${metric.value} ${metric.unit}` : 'Sin lectura'}
                          </p>
                          <p className="mt-0.5 text-[10px] text-[#5a6f78] dark:text-[#94adb8]">
                            {metric.min_value !== null && metric.max_value !== null
                              ? `Límites ${metric.min_value}–${metric.max_value}`
                              : 'Sin límites configurados'}
                          </p>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-xs text-muted-foreground">Controles del dispositivo</span>
                    <div className="flex flex-wrap gap-2">
                      <AdminButton type="button" variant="secondary" disabled={!room.device_id || commandBusyKey !== null} onClick={() => void triggerDeviceCommand(room, 'bloquear')} className="border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                        {commandBusyKey === `${room.id}-bloquear` ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Lock aria-hidden="true" className="size-4" />}
                        Bloquear
                      </AdminButton>
                      <AdminButton type="button" variant="secondary" disabled={!room.device_id || commandBusyKey !== null} onClick={() => void triggerDeviceCommand(room, 'normal')}>
                        {commandBusyKey === `${room.id}-normal` ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Unlock aria-hidden="true" className="size-4" />}
                        Modo normal
                      </AdminButton>
                      <AdminButton type="button" disabled={!room.device_id || commandBusyKey !== null} onClick={() => void triggerDeviceCommand(room, 'leer_ahora')}>
                        {commandBusyKey === `${room.id}-leer_ahora` ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Activity aria-hidden="true" className="size-4" />}
                        Leer ahora
                      </AdminButton>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      {/* Agente Reactivo + Consola Conversacional */}
      <section className="grid gap-6 lg:grid-cols-2">
        {/* Bitácora reactiva */}
        <div className="flex flex-col rounded-2xl border border-[#e5edf0] bg-white p-5 shadow-[0_8px_24px_rgba(18,49,66,0.04)] dark:border-[#1e3340] dark:bg-[#101e26]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf2f3] pb-3.5 dark:border-[#1e3340]">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-[#eff8f7] text-[#067069] dark:bg-[#13313b] dark:text-[#5eead4]">
                <ShieldCheck className="size-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#163542] dark:text-[#e6f0f2]">
                  Decisiones reactivas del agente
                </h2>
                <p className="text-xs text-[#5a6f78] dark:text-[#94adb8]">
                  Registro reciente de respuestas y reglas aplicadas
                </p>
              </div>
            </div>

            <select
              aria-label="Filtrar decisiones por tipo"
              value={decisionFilter}
              onChange={(event) => setDecisionFilter(event.target.value)}
              className={`${adminInputClass} min-h-10 sm:w-auto`}
            >
              <option value="ALL">Todas</option>
              <option value="ALLOW">Accesos permitidos</option>
              <option value="DENY">Accesos denegados</option>
              <option value="LOCK">Bloqueos</option>
              <option value="ALERT">Avisos</option>
              <option value="COMMAND">Comandos</option>
            </select>
          </div>

          <div className="mt-4 flex max-h-[420px] flex-col gap-2.5 overflow-y-auto px-5 pb-5 pr-4 sm:px-6" tabIndex={0} role="region" aria-label="Bitácora de decisiones recientes">
            {decisionsLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#5a6f78] dark:text-[#94adb8]">
                <LoaderCircle className="size-4 animate-spin" />
                Cargando bitácora de decisiones…
              </div>
            ) : decisions.length === 0 ? (
              <p className="py-10 text-center text-xs text-[#5a6f78] dark:text-[#94adb8]">
                No hay decisiones registradas con este filtro.
              </p>
            ) : (
              decisions.map((decision) => {
                const style = decisionStyle(decision.decision_type)
                const headline = decision.summary || decision.title || 'Decisión registrada'
                const subtext = decision.detail || (
                  decision.cleanroom_code
                    ? `Sala ${decision.cleanroom_code}${decision.severity ? ` · Severidad ${decision.severity}` : ''}`
                    : decision.severity
                      ? `Severidad ${decision.severity}`
                      : ''
                )
                return (
                  <div
                    key={decision.id}
                    className="rounded-xl border border-[#edf2f3] bg-[#f8fbfb] p-3.5 transition hover:border-[#dce8eb] dark:border-[#1e3340] dark:bg-[#0d1820]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${style.badge}`}>
                          {style.label}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-[#067069] dark:text-[#2dd4bf]">
                          {decision.rule_code}
                        </span>
                        {decision.cleanroom_code && (
                          <span className="rounded bg-[#eff8f7] px-1.5 py-0.5 font-mono text-[10px] text-[#29434e] dark:bg-[#13313b] dark:text-[#d7e6ea]">
                            {decision.cleanroom_code}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-[#5a6f78] dark:text-[#94adb8]">
                        {formatDateTime(decision.created_at)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-[#163542] dark:text-[#e6f0f2]">
                      {headline}
                    </p>
                    {subtext && (
                      <p className="mt-0.5 text-xs leading-relaxed text-[#58727c] dark:text-[#94adb8]">
                        {subtext}
                      </p>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Consola conversacional */}
        <div className="flex flex-col rounded-2xl border border-[#e5edf0] bg-white p-5 shadow-[0_8px_24px_rgba(18,49,66,0.04)] dark:border-[#1e3340] dark:bg-[#101e26]">
          <div className="mb-3 flex items-center gap-2.5 border-b border-[#edf2f3] pb-3.5 dark:border-[#1e3340]">
            <div className="flex size-9 items-center justify-center rounded-xl bg-[#eff8f7] text-[#067069] dark:bg-[#13313b] dark:text-[#5eead4]">
              <Bot className="size-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#163542] dark:text-[#e6f0f2]">
                Consola conversacional del agente
              </h2>
              <p className="text-xs text-[#5a6f78] dark:text-[#94adb8]">
                Historial persistente con confirmación humana para comandos críticos
              </p>
            </div>
          </div>

          <AgentConsole rooms={rooms} compact />
        </div>
      </section>

    </div>
  )
}
