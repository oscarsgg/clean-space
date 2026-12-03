'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Activity, AlertTriangle, ChevronLeft, ChevronRight, Clock3, Droplets, RefreshCw, Thermometer, Wind } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, type ApiSensorReading, type SupervisorSummary } from '@/lib/api'
import { AdminButton, AdminEmpty, AdminError, AdminField, AdminKpi, AdminLoading, AdminPageHeader, AdminPanel, adminInputClass } from '@/components/admin-ui'
import { useRealtimeEvents } from '@/hooks/use-realtime-events'

const PAGE_SIZE = 8
const METRIC_NAMES: Record<string, string> = {
  temperature: 'Temperatura',
  humidity: 'Humedad',
  pressure: 'Presión',
  pm25: 'Partículas PM2.5',
}
const METRIC_ICONS: Record<string, typeof Activity> = {
  temperature: Thermometer,
  humidity: Droplets,
  pressure: Activity,
  pm25: Wind,
}

function metricName(metric: string) {
  return METRIC_NAMES[metric.toLowerCase()] ?? metric
}

function formatDate(value: string, options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Fecha no disponible' : date.toLocaleString('es-MX', options)
}

export function SupervisorMonitoring() {
  const [period, setPeriod] = useState(7)
  const [roomFilter, setRoomFilter] = useState('')
  const [metricFilter, setMetricFilter] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const query = useMemo(() => {
    const params = new URLSearchParams({ page: '1', size: '500' })
    if (roomFilter) params.set('cleanroom_id', roomFilter)
    return `?${params.toString()}`
  }, [roomFilter])
  const { data: readings, error: readingsError, isLoading: readingsLoading, mutate: mutateReadings } = useSWR<ApiSensorReading[]>(['supervisor-monitoring-readings', query], () => api.monitoringHistory(query), { refreshInterval: 30000 })
  const { data: summary, error: summaryError, isLoading: summaryLoading, mutate: mutateSummary } = useSWR<SupervisorSummary>('supervisor-monitoring-summary', () => api.supervisorSummary(), { refreshInterval: 30000 })
  useRealtimeEvents({ mutateKeys: ['supervisor-monitoring-readings', 'supervisor-monitoring-summary'] })

  const rooms = summary?.rooms ?? []
  const roomById = useMemo(() => new Map(rooms.map((room) => [room.id, room])), [rooms])
  const allReadings = readings ?? []
  const periodReadings = useMemo(() => {
    const cutoff = Date.now() - period * 86400000
    return allReadings.filter((reading) => new Date(reading.recorded_at).getTime() >= cutoff)
  }, [allReadings, period])
  const availableMetrics = useMemo(() => [...new Set(allReadings.map((reading) => reading.metric))].sort(), [allReadings])
  const visibleReadings = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('es-MX')
    return periodReadings
      .filter((reading) => !metricFilter || reading.metric === metricFilter)
      .filter((reading) => {
        if (!term) return true
        const room = roomById.get(reading.cleanroom_id)
        return [reading.metric, room?.code, room?.name, reading.device_id, reading.value, reading.unit]
          .some((value) => String(value ?? '').toLocaleLowerCase('es-MX').includes(term))
      })
      .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime())
  }, [periodReadings, metricFilter, roomById, search])
  const pageCount = Math.max(1, Math.ceil(visibleReadings.length / PAGE_SIZE))
  const activePage = Math.min(page, pageCount - 1)
  const pageReadings = visibleReadings.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE)
  const reportingRooms = new Set(periodReadings.map((reading) => reading.cleanroom_id)).size
  const reportingMetrics = new Set(periodReadings.map((reading) => reading.metric)).size
  const currentMetrics = rooms.filter((room) => !roomFilter || String(room.id) === roomFilter).flatMap((room) => Object.values(room.metrics ?? {}).filter((metric) => typeof metric.value === 'number' && Number.isFinite(metric.value) && typeof metric.min_value === 'number' && typeof metric.max_value === 'number'))
  const outOfRange = currentMetrics.filter((metric) => !metric.in_range).length
  const chartData = useMemo(() => {
    const buckets = new Map<string, number>()
    const source = periodReadings.filter((reading) => !metricFilter || reading.metric === metricFilter)
    for (const reading of source) {
      const date = new Date(reading.recorded_at)
      const key = period === 1
        ? new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()).toISOString()
        : date.toISOString().slice(0, 10)
      buckets.set(key, (buckets.get(key) ?? 0) + 1)
    }
    return [...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count }))
  }, [periodReadings, metricFilter, period])
  const currentRoomLabel = roomFilter ? rooms.find((room) => String(room.id) === roomFilter)?.code ?? 'Cuarto seleccionado' : 'Todos los cuartos'
  const refresh = () => { void mutateReadings(); void mutateSummary() }

  return <div className="flex flex-col gap-6 sm:gap-7">
    <AdminPageHeader
      eyebrow="Supervisión · condiciones ambientales"
      title="Monitoreo ambiental"
      description="Revisa las lecturas recientes y el estado de las variables en tus cuartos limpios."
      actions={<AdminButton type="button" variant="secondary" onClick={refresh} disabled={readingsLoading || summaryLoading}><RefreshCw aria-hidden="true" className={`size-4 ${readingsLoading || summaryLoading ? 'animate-spin' : ''}`} />Actualizar</AdminButton>}
    />

    <AdminPanel className="overflow-visible">
      <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-[1fr_1fr_1fr_1.3fr]">
        <AdminField label="Periodo">
          <select className={adminInputClass} value={period} onChange={(event) => { setPeriod(Number(event.target.value)); setPage(0) }}>
            <option value={1}>Últimas 24 horas</option><option value={7}>Últimos 7 días</option><option value={30}>Últimos 30 días</option>
          </select>
        </AdminField>
        <AdminField label="Cuarto limpio">
          <select className={adminInputClass} value={roomFilter} onChange={(event) => { setRoomFilter(event.target.value); setPage(0) }}>
            <option value="">Todos los cuartos</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.code} · {room.name}</option>)}
          </select>
        </AdminField>
        <AdminField label="Variable">
          <select className={adminInputClass} value={metricFilter} onChange={(event) => { setMetricFilter(event.target.value); setPage(0) }}>
            <option value="">Todas las variables</option>{availableMetrics.map((metric) => <option key={metric} value={metric}>{metricName(metric)}</option>)}
          </select>
        </AdminField>
        <AdminField label="Buscar lecturas">
          <input className={adminInputClass} type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} placeholder="Cuarto, variable o dispositivo" />
        </AdminField>
      </div>
      <p className="px-4 pb-4 text-xs leading-5 text-muted-foreground sm:px-5">Los filtros de periodo se aplican sobre las hasta 500 lecturas más recientes disponibles.</p>
    </AdminPanel>

    {(readingsError || summaryError) && <AdminError error={readingsError ?? summaryError} fallback="No se pudo actualizar el monitoreo. Inténtalo de nuevo." />}

    <section aria-label="Indicadores de monitoreo" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <AdminKpi label="Lecturas recibidas" value={readingsLoading && !readings ? '—' : periodReadings.length.toLocaleString('es-MX')} detail={`En los últimos ${period === 1 ? '24 horas' : `${period} días`} · de la muestra reciente`} icon={<Activity className="size-4" />} tone="teal" />
      <AdminKpi label="Cuartos con lecturas" value={readingsLoading && !readings || !summary ? '—' : `${reportingRooms} / ${roomFilter ? 1 : rooms.length}`} detail={`${currentRoomLabel} · periodo seleccionado`} icon={<Activity className="size-4" />} tone="slate" />
      <AdminKpi label="Variables registradas" value={readingsLoading && !readings ? '—' : String(reportingMetrics)} detail={reportingMetrics ? 'Con al menos una lectura en el periodo' : 'Sin lecturas en el periodo'} icon={<Wind className="size-4" />} tone="blue" />
      <AdminKpi label="Fuera de rango ahora" value={summaryLoading && !summary ? '—' : currentMetrics.length ? String(outOfRange) : '—'} detail={currentMetrics.length ? `De ${currentMetrics.length} variables con límites definidos` : 'Sin lecturas actuales comparables'} icon={<AlertTriangle className="size-4" />} tone={outOfRange ? 'rose' : 'teal'} />
    </section>

    <section className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.85fr)]">
      <AdminPanel title="Actividad de lecturas" description={`${metricFilter ? metricName(metricFilter) : 'Todas las variables'} · ${period === 1 ? 'conteo por hora · últimas 24 horas' : `conteo diario · últimos ${period} días`}`}>
        {readingsLoading && !readings ? <div role="status" className="m-5 h-64 animate-pulse rounded-xl bg-muted" /> : readingsError && !readings ? <AdminEmpty title="No se pudieron cargar las lecturas" description="Vuelve a intentarlo en unos momentos." /> : chartData.length ? <div className="p-4 sm:p-5"><div className="h-64 w-full" role="img" aria-label="Frecuencia de lecturas ambientales en el periodo seleccionado"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData} margin={{ top: 8, right: 12, bottom: 0, left: -18 }} accessibilityLayer><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" /><XAxis dataKey="date" tickFormatter={(value) => period === 1 ? formatDate(String(value), { hour: '2-digit', minute: '2-digit' }) : formatDate(`${String(value)}T12:00:00Z`, { day: '2-digit', month: 'short', timeZone: 'UTC' })} tickLine={false} axisLine={false} minTickGap={24} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} /><YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} /><Tooltip labelFormatter={(label) => formatDate(period === 1 ? String(label) : `${String(label)}T12:00:00Z`, { dateStyle: period === 1 ? undefined : 'medium', timeStyle: period === 1 ? 'short' : undefined, timeZone: period === 1 ? undefined : 'UTC' })} formatter={(value) => [value, 'Lecturas']} contentStyle={{ borderRadius: 12, borderColor: 'var(--border)', backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)' }} /><Bar dataKey="count" name="Lecturas" fill="#087f7b" radius={[5, 5, 0, 0]} maxBarSize={38} /></BarChart></ResponsiveContainer></div><p className="mt-2 text-xs leading-5 text-muted-foreground">{periodReadings.length.toLocaleString('es-MX')} lecturas · {reportingRooms} {reportingRooms === 1 ? 'cuarto con actividad' : 'cuartos con actividad'} · se analizan las 500 muestras más recientes disponibles</p></div> : <AdminEmpty title="Sin lecturas en este periodo" description="Prueba con otro periodo o cambia los filtros para consultar más mediciones." />}
      </AdminPanel>

      <AdminPanel title="Lectura más reciente por variable" description="Último valor recibido · comparación con límites actuales">
        {readingsLoading && !readings ? <div role="status" className="m-5 h-64 animate-pulse rounded-xl bg-muted" /> : readingsError && !readings ? <AdminEmpty title="No se pudieron cargar las lecturas" description="Vuelve a intentarlo en unos momentos." /> : (() => {
          const latestByMetric = new Map<string, ApiSensorReading>()
          for (const reading of periodReadings.filter((item) => !roomFilter || String(item.cleanroom_id) === roomFilter)) {
            const previous = latestByMetric.get(reading.metric)
            if (!previous || new Date(reading.recorded_at) > new Date(previous.recorded_at)) latestByMetric.set(reading.metric, reading)
          }
          const latest = [...latestByMetric.values()].sort((a, b) => a.metric.localeCompare(b.metric))
          return latest.length ? <ul className="divide-y divide-border">{latest.map((reading) => {
            const Icon = METRIC_ICONS[reading.metric.toLowerCase()] ?? Activity
            const room = roomById.get(reading.cleanroom_id)
            const currentMetric = room?.metrics?.[reading.metric]
            const hasLimits = typeof currentMetric?.min_value === 'number' && typeof currentMetric?.max_value === 'number'
            const withinCurrentLimits = hasLimits && reading.value >= currentMetric.min_value! && reading.value <= currentMetric.max_value!
            return <li key={`${reading.cleanroom_id}-${reading.metric}`} className="flex items-center gap-3 px-4 py-3.5 sm:px-5"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"><Icon aria-hidden="true" className="size-4" /></span><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-card-foreground">{metricName(reading.metric)}</p><p className="mt-0.5 truncate text-xs text-muted-foreground">{room?.code ?? `Cuarto ${reading.cleanroom_id}`} · {formatDate(reading.recorded_at)}</p></div><div className="text-right"><p className="text-sm font-semibold tabular-nums text-card-foreground">{reading.value} <span className="text-xs font-normal text-muted-foreground">{reading.unit}</span></p><p className={`mt-0.5 text-xs ${hasLimits ? withinCurrentLimits ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground'}`}>{hasLimits ? withinCurrentLimits ? 'En rango' : 'Fuera de rango' : 'Sin límites definidos'}</p></div></li>
          })}</ul> : <AdminEmpty title="Sin lecturas recientes" description="Las mediciones aparecerán aquí cuando un cuarto envíe nuevos datos." />
        })()}
      </AdminPanel>
    </section>

    <AdminPanel title="Lecturas recientes" description="Mediciones ambientales registradas en el periodo seleccionado" action={<span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 aria-hidden="true" className="size-3.5" />{visibleReadings.length.toLocaleString('es-MX')} resultados</span>}>
      {readingsLoading && !readings ? <AdminLoading label="Cargando lecturas ambientales…" /> : readingsError && !readings ? <AdminEmpty title="No se pudieron cargar las lecturas" description="Inténtalo de nuevo en unos momentos." /> : visibleReadings.length ? <>
        <ul className="divide-y divide-border" aria-live="polite">{pageReadings.map((reading) => {
          const room = roomById.get(reading.cleanroom_id)
          return <li key={reading.id} className="flex flex-col gap-2 px-4 py-4 transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:gap-4 sm:px-6"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"><Activity aria-hidden="true" className="size-4" /></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-card-foreground">{metricName(reading.metric)}</p><p className="mt-0.5 text-xs text-muted-foreground">{room ? `${room.code} · ${room.name}` : `Cuarto ${reading.cleanroom_id}`} · Dispositivo {reading.device_id}</p></div><p className="text-base font-semibold tabular-nums text-card-foreground">{reading.value} <span className="text-sm font-normal text-muted-foreground">{reading.unit}</span></p><time className="text-xs tabular-nums text-muted-foreground sm:w-36 sm:text-right" dateTime={reading.recorded_at}>{formatDate(reading.recorded_at)}</time></li>
        })}</ul>
        {visibleReadings.length > PAGE_SIZE && <div className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6"><p className="text-xs tabular-nums text-muted-foreground">{activePage * PAGE_SIZE + 1}–{Math.min((activePage + 1) * PAGE_SIZE, visibleReadings.length)} de {visibleReadings.length} lecturas</p><nav aria-label="Paginación de lecturas" className="flex items-center justify-end gap-2"><AdminButton type="button" variant="secondary" aria-label="Página anterior" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}><ChevronLeft aria-hidden="true" className="size-4" />Anterior</AdminButton><span className="px-2 text-xs tabular-nums text-muted-foreground">{activePage + 1} / {pageCount}</span><AdminButton type="button" variant="secondary" aria-label="Página siguiente" disabled={activePage >= pageCount - 1} onClick={() => setPage(activePage + 1)}>Siguiente<ChevronRight aria-hidden="true" className="size-4" /></AdminButton></nav></div>}
      </> : <AdminEmpty title="No hay lecturas que coincidan" description="Ajusta el periodo, el cuarto, la variable o la búsqueda para ver otros resultados." />}
    </AdminPanel>
  </div>
}
