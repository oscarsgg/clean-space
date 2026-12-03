'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Activity, AlertTriangle, ChevronLeft, ChevronRight, Clock3, Droplets, RefreshCw, Thermometer, Wind } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, type ApiSensorReading, type SupervisorRoomMetric, type SupervisorSummary } from '@/lib/api'
import { AdminButton, AdminEmpty, AdminError, AdminField, AdminKpi, AdminLoading, AdminPanel, adminInputClass } from '@/components/admin-ui'
import { useRealtimeEvents } from '@/hooks/use-realtime-events'

const PAGE_SIZE = 10
const PERIODS = [7, 30, 90] as const
const METRIC_NAMES: Record<string, string> = {
  temperature: 'Temperatura',
  humidity: 'Humedad',
  pressure: 'Presión',
  pm25: 'Partículas PM2.5',
}
const METRIC_COLORS = ['#087f7b', '#0284c7', '#d97706', '#db4560']
const METRIC_ICONS: Record<string, typeof Activity> = {
  temperature: Thermometer,
  humidity: Droplets,
  pressure: Activity,
  pm25: Wind,
}
type ReadingStatus = 'in_range' | 'out_of_range' | 'no_limits'
type CompatibleRange = { min_value: number; max_value: number; unit: string }

function metricName(metric: string) {
  return METRIC_NAMES[metric.toLowerCase()] ?? metric
}

function formatDate(value: string, options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Fecha no disponible' : date.toLocaleString('es-MX', options)
}

function dayKey(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}

function matchingRange(reading: ApiSensorReading, roomMetrics: Record<string, SupervisorRoomMetric> | undefined): CompatibleRange | null {
  const key = Object.keys(roomMetrics ?? {}).find((metric) => metric.toLowerCase() === reading.metric.toLowerCase())
  const range = key ? roomMetrics?.[key] : undefined
  if (!range || range.unit.trim().toLowerCase() !== reading.unit.trim().toLowerCase()
    || typeof range.min_value !== 'number' || typeof range.max_value !== 'number') return null
  return { min_value: range.min_value, max_value: range.max_value, unit: range.unit }
}

function readingStatus(reading: ApiSensorReading, roomMetrics: Record<string, SupervisorRoomMetric> | undefined): ReadingStatus {
  const range = matchingRange(reading, roomMetrics)
  if (!range) return 'no_limits'
  return reading.value >= range.min_value && reading.value <= range.max_value ? 'in_range' : 'out_of_range'
}

const STATUS_LABELS: Record<ReadingStatus, string> = {
  in_range: 'Dentro de rango',
  out_of_range: 'Fuera de rango',
  no_limits: 'Sin límites compatibles',
}

export function SupervisorReadingHistory() {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(30)
  const [roomFilter, setRoomFilter] = useState('')
  const [metricFilter, setMetricFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | ReadingStatus>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const query = useMemo(() => {
    const params = new URLSearchParams({ page: '1', size: '500' })
    if (roomFilter) params.set('cleanroom_id', roomFilter)
    return `?${params.toString()}`
  }, [roomFilter])
  const { data: readings, error: readingsError, isLoading: readingsLoading, mutate: mutateReadings } = useSWR<ApiSensorReading[]>(['supervisor-reading-history', query], () => api.monitoringHistory(query), { refreshInterval: 60000 })
  const { data: summary, error: summaryError, isLoading: summaryLoading, mutate: mutateSummary } = useSWR<SupervisorSummary>('supervisor-reading-history-summary', () => api.supervisorSummary(), { refreshInterval: 60000 })
  useRealtimeEvents({ mutateKeys: ['supervisor-reading-history', 'supervisor-reading-history-summary'] })

  const rooms = summary?.rooms ?? []
  const roomById = useMemo(() => new Map(rooms.map((room) => [room.id, room])), [rooms])
  const allReadings = readings ?? []
  const metrics = useMemo(() => [...new Set(allReadings.map((reading) => `${reading.metric}::${reading.unit}`))].sort(), [allReadings])
  const effectiveMetricFilter = metrics.includes(metricFilter) ? metricFilter : ''
  const chartMetricKey = effectiveMetricFilter || metrics[0] || ''
  const [selectedMetric, selectedUnit] = chartMetricKey.split('::')
  const rangeStart = Date.now() - period * 86400000
  const periodReadings = useMemo(() => allReadings.filter((reading) => new Date(reading.recorded_at).getTime() >= rangeStart), [allReadings, rangeStart])
  const assessedReadings = useMemo(() => periodReadings.map((reading) => ({ reading, status: readingStatus(reading, roomById.get(reading.cleanroom_id)?.metrics) })), [periodReadings, roomById])
  const matchingCount = assessedReadings.filter(({ status }) => status !== 'no_limits').length
  const inRangeCount = assessedReadings.filter(({ status }) => status === 'in_range').length
  const compliance = matchingCount ? Math.round((inRangeCount / matchingCount) * 1000) / 10 : null
  const activeReadings = useMemo(() => assessedReadings
    .filter(({ reading }) => !effectiveMetricFilter || `${reading.metric}::${reading.unit}` === effectiveMetricFilter)
    .filter(({ status }) => statusFilter === 'all' || status === statusFilter)
    .filter(({ reading }) => {
      const term = search.trim().toLocaleLowerCase('es-MX')
      if (!term) return true
      const room = roomById.get(reading.cleanroom_id)
      return [reading.metric, reading.unit, room?.code, room?.name, reading.device_id, reading.value]
        .some((value) => String(value ?? '').toLocaleLowerCase('es-MX').includes(term))
    })
    .sort((a, b) => new Date(b.reading.recorded_at).getTime() - new Date(a.reading.recorded_at).getTime()),
  [assessedReadings, effectiveMetricFilter, statusFilter, search, roomById])
  const pageCount = Math.max(1, Math.ceil(activeReadings.length / PAGE_SIZE))
  const activePage = Math.min(page, pageCount - 1)
  const pageReadings = activeReadings.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE)
  const activeRooms = new Set(periodReadings.map((reading) => reading.cleanroom_id)).size
  const byMetric = new Map<string, number>()
  for (const reading of periodReadings) byMetric.set(reading.metric, (byMetric.get(reading.metric) ?? 0) + 1)
  const mostRecordedMetric = [...byMetric].sort((a, b) => b[1] - a[1])[0]
  const chartReadings = periodReadings.filter((reading) => reading.metric === selectedMetric && reading.unit === selectedUnit)
  const chartData = useMemo(() => {
    const days = new Map<string, { total: number; count: number }>()
    for (const reading of chartReadings) {
      const key = dayKey(reading.recorded_at)
      if (!key) continue
      const current = days.get(key) ?? { total: 0, count: 0 }
      current.total += reading.value
      current.count += 1
      days.set(key, current)
    }
    return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, average: Number((value.total / value.count).toFixed(2)), samples: value.count }))
  }, [chartReadings])
  const selectedRoom = rooms.find((room) => String(room.id) === roomFilter)
  const chartRangeCandidate = selectedRoom && selectedMetric ? Object.entries(selectedRoom.metrics ?? {}).find(([key, value]) => key.toLowerCase() === selectedMetric.toLowerCase() && value.unit.toLowerCase() === selectedUnit?.toLowerCase())?.[1] : undefined
  const chartRange = chartRangeCandidate && typeof chartRangeCandidate.min_value === 'number' && typeof chartRangeCandidate.max_value === 'number'
    ? { min_value: chartRangeCandidate.min_value, max_value: chartRangeCandidate.max_value }
    : undefined
  const refresh = () => { void mutateReadings(); void mutateSummary() }
  const setFilter = (callback: () => void) => { callback(); setPage(0) }

  return <div className="flex flex-col gap-6 sm:gap-7">
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><h1 className="text-3xl font-semibold tracking-[-0.035em] text-foreground sm:text-[2.15rem]">Histórico ambiental</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Compara tendencias y consulta lecturas anteriores por cuarto y variable.</p></div>
      <AdminButton type="button" variant="secondary" onClick={refresh} disabled={readingsLoading || summaryLoading}><RefreshCw aria-hidden="true" className={`size-4 ${readingsLoading || summaryLoading ? 'animate-spin' : ''}`} />Actualizar</AdminButton>
    </header>

    <AdminPanel className="overflow-visible">
      <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-[1fr_1fr_1fr_1.3fr]">
        <AdminField label="Periodo"><select className={adminInputClass} value={period} onChange={(event) => setFilter(() => setPeriod(Number(event.target.value) as (typeof PERIODS)[number]))}><option value={7}>Últimos 7 días</option><option value={30}>Últimos 30 días</option><option value={90}>Últimos 90 días</option></select></AdminField>
        <AdminField label="Cuarto limpio"><select className={adminInputClass} value={roomFilter} onChange={(event) => { setRoomFilter(event.target.value); setMetricFilter(''); setPage(0) }}><option value="">Todos los cuartos</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.code} · {room.name}</option>)}</select></AdminField>
        <AdminField label="Variable ambiental"><select className={adminInputClass} value={effectiveMetricFilter} onChange={(event) => setFilter(() => setMetricFilter(event.target.value))}><option value="">Todas las variables</option>{metrics.map((key) => { const [metric, unit] = key.split('::'); return <option key={key} value={key}>{metricName(metric)} · {unit}</option> })}</select></AdminField>
        <AdminField label="Buscar en lecturas"><input className={adminInputClass} type="search" value={search} onChange={(event) => setFilter(() => setSearch(event.target.value))} placeholder="Cuarto, dispositivo o valor" /></AdminField>
      </div>
      <p className="px-4 pb-4 text-xs leading-5 text-muted-foreground sm:px-5">El histórico consulta hasta 500 lecturas recientes. El periodo y las tendencias se calculan sobre esa muestra.</p>
    </AdminPanel>

    {(readingsError || summaryError) && <AdminError error={readingsError ?? summaryError} fallback="No se pudo actualizar el histórico. Inténtalo de nuevo." />}

    <section aria-label="Indicadores del histórico" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <AdminKpi label="Lecturas en el periodo" value={readingsLoading && !readings ? '—' : periodReadings.length.toLocaleString('es-MX')} detail={`Últimos ${period} días · muestra reciente`} icon={<Activity className="size-4" />} tone="teal" />
      <AdminKpi label="Cuartos con actividad" value={readingsLoading && !readings || !summary ? '—' : `${activeRooms} / ${roomFilter ? 1 : rooms.length}`} detail="Con al menos una lectura en el periodo" icon={<Activity className="size-4" />} tone="slate" />
      <AdminKpi label="Cumplimiento histórico" value={compliance === null ? '—' : `${compliance}%`} detail={matchingCount ? `${inRangeCount} de ${matchingCount} lecturas comparables con límites vigentes` : 'Sin lecturas con límites y unidades compatibles'} icon={<AlertTriangle className="size-4" />} tone={compliance !== null && compliance < 100 ? 'amber' : 'teal'} />
      <AdminKpi label="Variable más registrada" value={mostRecordedMetric ? metricName(mostRecordedMetric[0]) : '—'} detail={mostRecordedMetric ? `${mostRecordedMetric[1].toLocaleString('es-MX')} lecturas · periodo seleccionado` : 'Sin lecturas en el periodo'} icon={<Wind className="size-4" />} tone="blue" />
    </section>

    <AdminPanel title="Tendencia de lecturas" description={`${selectedMetric ? metricName(selectedMetric) : 'Variable ambiental'} · promedio diario · ${period} días${selectedRoom ? ` · ${selectedRoom.code}` : ' · todos los cuartos'}`}>
      {readingsLoading && !readings ? <div role="status" className="m-5 h-72 animate-pulse rounded-xl bg-muted" /> : readingsError && !readings ? <AdminEmpty title="No se pudo cargar la tendencia" description="Vuelve a intentarlo en unos momentos." /> : chartData.length ? <div className="p-4 sm:p-5"><div className="h-72 w-full" role="img" aria-label={`Promedio diario de ${metricName(selectedMetric)} en ${selectedUnit ?? 'la unidad registrada'}`}><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData} margin={{ top: 10, right: 16, bottom: 0, left: -12 }} accessibilityLayer><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" /><XAxis dataKey="date" tickFormatter={(value) => formatDate(`${String(value)}T12:00:00Z`, { day: '2-digit', month: 'short', timeZone: 'UTC' })} tickLine={false} axisLine={false} minTickGap={24} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} /><YAxis domain={['auto', 'auto']} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} /><Tooltip labelFormatter={(label) => formatDate(`${String(label)}T12:00:00Z`, { dateStyle: 'medium', timeZone: 'UTC' })} formatter={(value, name, item) => [`${value} ${selectedUnit ?? ''} · ${item.payload.samples} muestras`, 'Promedio diario']} contentStyle={{ borderRadius: 12, borderColor: 'var(--border)', backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)' }} />{selectedRoom && chartRange && <><ReferenceLine y={chartRange.min_value} stroke="#d97706" strokeDasharray="5 4" label={{ value: 'Mínimo', position: 'insideTopLeft', fill: '#a16207', fontSize: 11 }} /><ReferenceLine y={chartRange.max_value} stroke="#db4560" strokeDasharray="5 4" label={{ value: 'Máximo', position: 'insideTopLeft', fill: '#be123c', fontSize: 11 }} /></>}<Line type="monotone" dataKey="average" name="Promedio diario" stroke={METRIC_COLORS[Math.max(0, metrics.findIndex((key) => key === chartMetricKey)) % METRIC_COLORS.length]} strokeWidth={2.5} dot={{ r: 3, fill: '#087f7b', strokeWidth: 0 }} activeDot={{ r: 5 }} /></LineChart></ResponsiveContainer></div><p className="mt-3 text-xs leading-5 text-muted-foreground">{chartReadings.length.toLocaleString('es-MX')} muestras · los límites aparecen al elegir un cuarto y solo se comparan con la configuración vigente.</p></div> : <AdminEmpty title="Sin datos para esta tendencia" description="Cambia el periodo o el cuarto para consultar otras lecturas." />}
    </AdminPanel>

    <AdminPanel title="Registro histórico" description="Lecturas ordenadas de la más reciente a la más antigua" action={<span className="text-xs tabular-nums text-muted-foreground">{activeReadings.length.toLocaleString('es-MX')} resultados</span>}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 sm:px-5" role="group" aria-label="Filtrar por estado de rango">
        {([{ key: 'all', label: 'Todas' }, { key: 'in_range', label: 'Dentro de rango' }, { key: 'out_of_range', label: 'Fuera de rango' }, { key: 'no_limits', label: 'Sin límites compatibles' }] as const).map(({ key, label }) => <button key={key} type="button" aria-pressed={statusFilter === key} onClick={() => setFilter(() => setStatusFilter(key))} className={`min-h-10 rounded-full border px-3 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${statusFilter === key ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:bg-muted'}`}>{label}</button>)}
      </div>
      <p className="px-4 pt-3 text-xs leading-5 text-muted-foreground sm:px-5">El estado se compara con los límites vigentes del cuarto y solo se calcula cuando la unidad coincide.</p>
      {readingsLoading && !readings ? <AdminLoading label="Cargando el histórico de lecturas…" /> : readingsError && !readings ? <AdminEmpty title="No se pudo cargar el registro" description="Inténtalo de nuevo en unos momentos." /> : activeReadings.length ? <>
        <ul className="divide-y divide-border" aria-live="polite">{pageReadings.map(({ reading, status }) => {
          const room = roomById.get(reading.cleanroom_id)
          const Icon = METRIC_ICONS[reading.metric.toLowerCase()] ?? Activity
          const tone = status === 'in_range' ? 'text-emerald-700 dark:text-emerald-300' : status === 'out_of_range' ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground'
          return <li key={reading.id} className="grid gap-3 px-4 py-4 transition-colors hover:bg-muted/30 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:px-6"><div className="flex min-w-0 items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"><Icon aria-hidden="true" className="size-4" /></span><div className="min-w-0"><p className="truncate text-sm font-semibold text-card-foreground">{metricName(reading.metric)} <span className="font-normal text-muted-foreground">· {room?.code ?? `Cuarto ${reading.cleanroom_id}`}</span></p><p className="mt-0.5 truncate text-xs text-muted-foreground">{room?.name ?? `Dispositivo ${reading.device_id}`} · Dispositivo {reading.device_id}</p></div></div><div className="flex items-center justify-between gap-4 sm:contents"><p className="text-sm font-semibold tabular-nums text-card-foreground">{reading.value} <span className="font-normal text-muted-foreground">{reading.unit}</span></p><span className={`text-xs font-semibold ${tone}`}>{STATUS_LABELS[status]}</span></div><time className="text-xs tabular-nums text-muted-foreground sm:w-36 sm:text-right" dateTime={reading.recorded_at}>{formatDate(reading.recorded_at)}</time></li>
        })}</ul>
        {activeReadings.length > PAGE_SIZE && <div className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6"><p className="text-xs tabular-nums text-muted-foreground">{activePage * PAGE_SIZE + 1}–{Math.min((activePage + 1) * PAGE_SIZE, activeReadings.length)} de {activeReadings.length} lecturas</p><nav aria-label="Paginación del registro histórico" className="flex items-center justify-end gap-2"><AdminButton type="button" variant="secondary" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}><ChevronLeft aria-hidden="true" className="size-4" />Anterior</AdminButton><span className="px-2 text-xs tabular-nums text-muted-foreground">{activePage + 1} / {pageCount}</span><AdminButton type="button" variant="secondary" disabled={activePage >= pageCount - 1} onClick={() => setPage(activePage + 1)}>Siguiente<ChevronRight aria-hidden="true" className="size-4" /></AdminButton></nav></div>}
      </> : <AdminEmpty title="No hay lecturas que coincidan" description="Prueba otro periodo, cuarto, variable o estado para encontrar registros." />}
    </AdminPanel>
  </div>
}
