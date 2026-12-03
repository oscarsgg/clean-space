'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { CalendarClock, ChevronLeft, ChevronRight, Cpu, CreditCard, DoorOpen, Key, LoaderCircle, Radio, RefreshCw, Search, ShieldCheck, Trash2, UserRound } from 'lucide-react'
import { api, type ApiPerson, type ApiRoom } from '@/lib/api'
import { userFacingClientError } from '@/lib/user-facing-errors.mjs'
import { AdminFilterBar, AdminField, AdminStatusBadge, adminInputClass } from '@/components/admin-ui'
import { CreateConfirmDialog } from '@/components/admin-creation-ui'
import { FacialEnrollment } from '@/components/facial-enrollment'

type Permission = {
  id: number
  user_id: number
  cleanroom_id: number
  valid_from: string | null
  valid_until: string | null
  enabled: boolean
}

type Option = { id: number; name: string }
const PAGE_SIZE = 8

const fieldClass = 'min-h-11 w-full min-w-0 rounded-xl border border-[#cfdcde] bg-white px-3.5 text-sm text-[#163542] outline-none transition placeholder:text-[#5a6f78] focus:border-[#067069] focus:ring-4 focus:ring-[#067069]/10 disabled:cursor-not-allowed disabled:bg-[#f4f7f7] disabled:opacity-60 dark:border-[#2b4350] dark:bg-[#101e26] dark:text-[#e6f0f2] dark:placeholder:text-[#78919b] dark:disabled:bg-[#15242e]'
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-xl bg-[#067069] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#055a55] disabled:cursor-not-allowed disabled:opacity-60'

function recordsFrom(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['items', 'data', 'results']) if (Array.isArray(record[key])) return recordsFrom(record[key])
  }
  return []
}

function dateForInput(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

function dateForApi(value: string) {
  return value ? new Date(value).toISOString() : null
}

function displayDate(value: string | null) {
  if (!value) return 'Sin límite'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Fecha inválida' : date.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
}

export function AccessPermissionManagement({
  personId,
  portalRole = 'admin',
}: {
  personId?: number
  portalRole?: 'admin' | 'supervisor'
}) {
  const peopleHref = portalRole === 'supervisor' ? '/supervisor/personas' : '/admin/personas'
  const { data: peopleData, error: peopleError, isLoading: peopleLoading, mutate: mutatePeople } = useSWR('permission-people', () => api.people('?page=1&size=100'))
  const { data: roomsData, error: roomsError, isLoading: roomsLoading, mutate: mutateRooms } = useSWR<ApiRoom[]>('permission-rooms', api.rooms)
  const { data: permissionData, error: permissionError, isLoading: permissionsLoading, mutate: mutatePermissions } = useSWR('access-permissions', api.permissions)
  const { data: lastScannedCard, mutate: mutateLastScanned } = useSWR('rfid-last-scanned', api.lastScannedCard, { refreshInterval: 2500 })
  const { data: doorPermsData, mutate: mutateDoorPerms } = useSWR('door-permissions', () => api.doorPermissions())
  const { data: employeesData } = useSWR('employees-list', api.employees)

  const [saving, setSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [savingDoor, setSavingDoor] = useState(false)
  const [search, setSearch] = useState('')
  const [filterRoom, setFilterRoom] = useState('')
  const [filterStatus, setFilterStatus] = useState('ALL')
  const [page, setPage] = useState(1)
  const [confirmCreate, setConfirmCreate] = useState(false)
  const pendingPermission = useRef<{ form: HTMLFormElement; userId: number; cleanroomId: number; validFrom: string; validUntil: string } | null>(null)

  // IoT Door Permission Form State
  const [rfidUidInput, setRfidUidInput] = useState('')
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('')
  const [selectedDoorId, setSelectedDoorId] = useState('')

  const people = recordsFrom(peopleData) as unknown as ApiPerson[]
  const rooms = Array.isArray(roomsData) ? roomsData : []
  const permissions = recordsFrom(permissionData) as unknown as Permission[]
  const doorPermissions = Array.isArray(doorPermsData) ? doorPermsData : []
  const employees = Array.isArray(employeesData) ? employeesData : []

  useEffect(() => {
    if (!selectedDoorId && rooms.length > 0) {
      const firstRoom = rooms[0]
      setSelectedDoorId(firstRoom.id === 1 ? 'entrada-principal' : firstRoom.code)
    }
  }, [rooms, selectedDoorId])
  const statusCode = (permission: Permission) => !permission.enabled ? 'INACTIVE' : permission.valid_until && new Date(permission.valid_until) <= new Date() ? 'EXPIRED' : permission.valid_from && new Date(permission.valid_from) > new Date() ? 'SCHEDULED' : 'ACTIVE'
  const visiblePermissions = permissions.filter((permission) => {
    if (personId && permission.user_id !== personId) return false
    if (filterRoom && String(permission.cleanroom_id) !== filterRoom) return false
    if (filterStatus !== 'ALL' && statusCode(permission) !== filterStatus) return false
    const person = people.find((item) => item.id === permission.user_id)
    const room = rooms.find((item) => item.id === permission.cleanroom_id)
    const haystack = `${person?.full_name ?? person?.name ?? person?.email ?? ''} ${room?.name ?? ''} ${room?.code ?? ''}`.toLocaleLowerCase()
    return !search || haystack.includes(search.toLocaleLowerCase())
  })
  const pageCount = Math.max(1, Math.ceil(visiblePermissions.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pagePermissions = visiblePermissions.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const selectedPerson = people.find((person) => person.id === personId)
  const loading = peopleLoading || roomsLoading || permissionsLoading
  const loadError = peopleError || roomsError || permissionError

  const createPermission = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorMessage('')
    setSuccessMessage('')
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    const userId = personId ?? Number(form.get('user_id'))
    const cleanroomId = Number(form.get('cleanroom_id'))
    const validFrom = String(form.get('valid_from') ?? '')
    const validUntil = String(form.get('valid_until') ?? '')
    const start = validFrom ? new Date(validFrom) : null
    const end = validUntil ? new Date(validUntil) : null

    if (!Number.isInteger(userId) || !Number.isInteger(cleanroomId)) {
      setErrorMessage('Selecciona una persona y un cuarto válidos.')
      return
    }
    if (start && end && end <= start) {
      setErrorMessage('La fecha final debe ser posterior a la fecha de inicio.')
      return
    }

    pendingPermission.current = { form: formElement, userId, cleanroomId, validFrom, validUntil }
    setConfirmCreate(true)
  }

  const confirmPermission = async () => {
    const pending = pendingPermission.current
    if (!pending) return
    setSaving(true)
    try {
      await api.createPermission({
        user_id: pending.userId,
        cleanroom_id: pending.cleanroomId,
        valid_from: dateForApi(pending.validFrom),
        valid_until: dateForApi(pending.validUntil),
        enabled: true,
      })
      await mutatePermissions()
      pending.form.reset()
      pendingPermission.current = null
      setConfirmCreate(false)
      setSuccessMessage('Permiso de acceso creado correctamente.')
    } catch (cause) {
      setConfirmCreate(false)
      setErrorMessage(userFacingClientError(cause))
    } finally {
      setSaving(false)
    }
  }

  const updatePermission = async (id: number, patch: Record<string, unknown>) => {
    setErrorMessage('')
    setSuccessMessage('')
    setSaving(true)
    try {
      await api.updatePermission(id, patch)
      await mutatePermissions()
      setSuccessMessage('Los cambios del permiso se guardaron correctamente.')
    } catch (cause) {
      setErrorMessage(userFacingClientError(cause))
    } finally {
      setSaving(false)
    }
  }

  const assignDoorPermission = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!rfidUidInput.trim() || !selectedEmployeeId) {
      setErrorMessage('Selecciona un empleado e ingresa o detecta un UID de tarjeta RFID.')
      return
    }
    setSavingDoor(true)
    setErrorMessage('')
    setSuccessMessage('')
    try {
      try {
        await api.createRfidTag({
          uid: rfidUidInput.trim(),
          employee_id: Number(selectedEmployeeId),
          isActive: true,
        })
      } catch {
        // Ignorar si el tag ya existía previamente
      }

      await api.createDoorPermission({
        rfid_uid: rfidUidInput.trim(),
        door_id: selectedDoorId.trim(),
        employee_id: Number(selectedEmployeeId),
        is_active: true,
      })
      await mutateDoorPerms()
      await mutateLastScanned()
      setSuccessMessage(`Tarjeta ${rfidUidInput.trim()} vinculada a empleado y autorizada para la puerta "${selectedDoorId.trim()}".`)
      setRfidUidInput('')
    } catch (cause) {
      setErrorMessage(cause instanceof Error ? cause.message : 'No se pudo otorgar el permiso de puerta.')
    } finally {
      setSavingDoor(false)
    }
  }

  const removeDoorPermission = async (permId: number) => {
    const target = doorPermissions.find((item) => item.id === permId)
    if (!window.confirm(`¿Revocar el acceso${target ? ` de ${target.employee_name || `la tarjeta ${target.rfid_uid}`} a ${target.door_id}` : ''}?`)) return
    setSavingDoor(true)
    try {
      await api.deleteDoorPermission(permId)
      await mutateDoorPerms()
      setSuccessMessage('Permiso de puerta física revocado exitosamente.')
    } catch (cause) {
      setErrorMessage(cause instanceof Error ? cause.message : 'No se pudo eliminar el permiso.')
    } finally {
      setSavingDoor(false)
    }
  }

  const personName = (id: number) => {
    const person = people.find((item) => item.id === id)
    return person?.full_name || person?.name || person?.email || `Persona #${id}`
  }
  const roomName = (id: number) => {
    const room = rooms.find((item) => item.id === id)
    return room ? `${room.name} · ${room.code}` : `Cuarto #${id}`
  }

  return <div className="flex min-w-0 flex-col gap-6">
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">{portalRole === 'supervisor' ? 'Supervisión · control de acceso' : 'Administración · control de acceso'}</p><h1 className="mt-1 text-3xl font-semibold tracking-[-0.035em] text-foreground sm:text-[2.15rem]">Permisos por cuarto</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Asigna a cada persona acceso a un cuarto y define cuándo estará vigente.</p>{personId && <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground"><UserRound className="size-4" />{selectedPerson?.full_name || selectedPerson?.name || `Persona #${personId}`}</p>}</div>{personId && <Link href={peopleHref} className="inline-flex min-h-10 w-fit items-center rounded-xl border border-border bg-card px-3.5 text-sm font-semibold text-foreground transition hover:bg-muted">Volver al directorio</Link>}</header>

    {errorMessage && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">{errorMessage}</div>}
    {successMessage && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">{successMessage}</div>}

    {/* Asistente de lectura de tarjetas */}
    <section className="rounded-2xl border-2 border-[#067069]/30 bg-[#eff8f7]/70 p-5 shadow-sm dark:border-[#2dd4bf]/30 dark:bg-[#13313b]/40">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#067069] text-white shadow-md">
            <CreditCard className="size-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#102d3b] dark:text-[#e6f0f2]">
                Lectura de tarjeta reciente
              </h2>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                Lector conectado
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#58727c] dark:text-[#94adb8]">
              {lastScannedCard?.uid ? (
                <span>
                  Tarjeta detectada en <strong>{lastScannedCard.door_id || 'entrada-principal'}</strong>: <code className="rounded bg-black/10 px-1.5 py-0.5 font-mono font-bold dark:bg-white/10">{lastScannedCard.uid}</code> ({lastScannedCard.authorized ? 'Acceso concedido' : 'Tarjeta no registrada'})
                </span>
              ) : (
                'Pasa una tarjeta por el lector para detectarla automáticamente y autorizar su acceso.'
              )}
            </p>
          </div>
        </div>

        {lastScannedCard?.uid && (
          <button
            type="button"
            onClick={() => setRfidUidInput(lastScannedCard.uid ?? '')}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#067069] px-4 py-2.5 text-xs font-bold text-white shadow transition hover:bg-[#055a55]"
          >
            <CreditCard className="size-4" />
            Asignar tarjeta: {lastScannedCard.uid}
          </button>
        )}
      </div>

      {/* Formulario para autorizar acceso */}
      <form onSubmit={assignDoorPermission} className="mt-5 grid gap-3 border-t border-[#067069]/15 pt-4 sm:grid-cols-4 dark:border-[#2dd4bf]/20">
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#29434e] dark:text-[#e6f0f2]">
          Empleado
          <select
            value={selectedEmployeeId}
            onChange={(e) => setSelectedEmployeeId(e.target.value)}
            required
            className={fieldClass}
          >
            <option value="">Selecciona un empleado…</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.firstName} {emp.lastName} ({emp.department})
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#29434e] dark:text-[#e6f0f2]">
          Código UID de tarjeta
          <input
            value={rfidUidInput}
            onChange={(e) => setRfidUidInput(e.target.value)}
            placeholder="Ej: A1B2C3D4 o CARD-01"
            required
            className={fieldClass}
          />
        </label>

        <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#29434e] dark:text-[#e6f0f2]">
          Puerta
          <input
            value={selectedDoorId}
            onChange={(e) => setSelectedDoorId(e.target.value)}
            required
            className={fieldClass}
          />
        </label>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={savingDoor}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#067069] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#055a55] disabled:opacity-60 shadow"
          >
            {savingDoor && <LoaderCircle className="size-3.5 animate-spin" />}
            Autorizar acceso
          </button>
        </div>
      </form>

      {/* Lista de personal con acceso autorizado */}
      <div className="mt-4 overflow-hidden rounded-xl border border-[#dce8eb] bg-white text-xs dark:border-[#1e3340] dark:bg-[#101e26]">
        <div className="flex items-center justify-between border-b border-[#edf2f3] px-3.5 py-2.5 font-semibold text-[#163542] dark:border-[#1e3340] dark:text-[#e6f0f2]">
          <span>Personal con acceso autorizado ({doorPermissions.length})</span>
          <button
            type="button"
            onClick={() => void mutateDoorPerms()}
            className="text-[11px] text-[#067069] hover:underline dark:text-[#2dd4bf]"
          >
            Recargar
          </button>
        </div>
        {doorPermissions.length === 0 ? (
          <p className="p-4 text-center text-xs text-[#5a6f78]">No hay permisos asignados para esta puerta.</p>
        ) : (
          <ul className="divide-y divide-[#edf2f3] dark:divide-[#1e3340] max-h-56 overflow-y-auto">
            {doorPermissions.map((dp) => (
              <li key={dp.id} className="flex items-center justify-between px-3.5 py-2.5">
                <div className="flex items-center gap-3">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-[#eff8f7] text-[#067069] dark:bg-[#13313b] dark:text-[#2dd4bf]">
                    <UserRound className="size-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#163542] dark:text-[#e6f0f2]">
                        {dp.employee_name || 'Tarjeta registrada'}
                      </span>
                      {dp.department && (
                        <span className="text-[11px] text-[#5a6f78] dark:text-[#94adb8]">
                          ({dp.department})
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#5a6f78] dark:text-[#94adb8]">
                      <span>Tarjeta: <code className="font-mono font-bold text-[#163542] dark:text-[#e6f0f2]">{dp.rfid_uid}</code></span>
                      <span>•</span>
                      <span>Puerta: {dp.door_id}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${dp.is_active ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
                    {dp.is_active ? 'Activa' : 'Inactiva'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void removeDoorPermission(dp.id)}
                    className="grid size-9 place-items-center rounded-lg text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/30"
                    title="Revocar permiso"
                    aria-label={`Revocar acceso de ${dp.employee_name || dp.rfid_uid} a ${dp.door_id}`}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>

    {!personId && <FacialEnrollment portalRole={portalRole} />}

    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--admin-panel-shadow)]">
      <div className="flex items-start gap-3 border-b border-border bg-muted/40 px-5 py-4 sm:px-6"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"><ShieldCheck className="size-5" /></span><div><p className="text-xs font-bold uppercase tracking-[0.13em] text-primary">Nueva asignación</p><h2 className="mt-0.5 text-lg font-semibold tracking-tight text-card-foreground">Conceder acceso a un cuarto</h2><p className="mt-1 text-sm text-muted-foreground">Las fechas son opcionales. Si las dejas vacías, el permiso no tendrá límite de vigencia.</p></div></div>
      <div className="p-5 sm:p-6">
      {loadError && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">No se pudieron cargar las opciones: {userFacingClientError(loadError)}</div>}
      {personId && !selectedPerson && !peopleLoading && <div className="mb-4 rounded-xl border border-yellow-200 bg-yellow-50 px-4 py-3 text-sm text-yellow-900">No encontramos a esta persona en el directorio cargado.</div>}
      <form onSubmit={createPermission} className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!personId && <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-foreground xl:col-span-2"><span className="inline-flex items-center gap-2"><UserRound className="size-4 text-primary" />Persona autorizada</span><select className={fieldClass} required name="user_id" defaultValue="" disabled={peopleLoading || Boolean(peopleError)}><option value="" disabled>Selecciona una persona</option>{people.map((person) => <option key={person.id} value={person.id}>{person.full_name || person.name || person.email || `Persona #${person.id}`}{person.status === 'INACTIVE' ? ' · inactiva' : ''}</option>)}</select></label>}
        <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-foreground xl:col-span-2"><span className="inline-flex items-center gap-2"><DoorOpen className="size-4 text-primary" />Cuarto de acceso</span><select className={fieldClass} required name="cleanroom_id" defaultValue="" disabled={roomsLoading || Boolean(roomsError)}><option value="" disabled>Selecciona un cuarto</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.name} · {room.code}</option>)}</select></label>
        <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-foreground"><span className="inline-flex items-center gap-2"><CalendarClock className="size-4 text-primary" />Vigente desde <span className="font-normal text-muted-foreground">(opcional)</span></span><input className={fieldClass} type="datetime-local" name="valid_from" /></label>
        <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-foreground"><span className="inline-flex items-center gap-2"><CalendarClock className="size-4 text-primary" />Vigente hasta <span className="font-normal text-muted-foreground">(opcional)</span></span><input className={fieldClass} type="datetime-local" name="valid_until" /></label>
        <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:col-span-2 sm:flex-row sm:justify-end xl:col-span-4"><button type="reset" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground transition hover:bg-muted">Limpiar formulario</button><button disabled={saving || loading || (personId !== undefined && !selectedPerson) || Boolean(loadError) || people.length === 0 || rooms.length === 0} className={`${buttonClass} min-h-11 w-full sm:w-auto`}>{saving && <LoaderCircle className="size-4 animate-spin" />}Revisar y crear permiso</button></div>
      </form>
      </div>
    </section>
    <CreateConfirmDialog open={confirmCreate} title="Crear permiso de acceso" description={`Confirma la asignación para ${personId ? selectedPerson?.full_name ?? `persona #${personId}` : 'la persona seleccionada'} en el cuarto indicado. La vigencia puede ser ilimitada si dejaste las fechas vacías.`} loading={saving} onCancel={() => { setConfirmCreate(false); pendingPermission.current = null }} onConfirm={() => void confirmPermission()} />

    <section className="overflow-hidden rounded-2xl border border-[#e5edf0] bg-white shadow-[0_8px_24px_rgba(18,49,66,0.04)]">
      <div className="flex items-center justify-between border-b border-[#edf2f3] px-5 py-4"><div><h2 className="font-semibold text-[#163542]">Permisos registrados</h2><p className="mt-1 text-xs text-[#5a6f78]">{visiblePermissions.length} resultados</p></div><button type="button" aria-label="Actualizar permisos" onClick={() => void Promise.all([mutatePermissions(), mutatePeople(), mutateRooms()])} className="rounded-lg p-2 text-[#58727c] hover:bg-[#f3f8f8]"><RefreshCw className="size-4" /></button></div>
      <AdminFilterBar className="m-4">
        <AdminField label="Buscar persona o cuarto" className="min-w-[14rem] flex-1"><span className="relative flex items-center"><Search aria-hidden="true" className="absolute left-3 size-4 text-muted-foreground" /><input className={`${adminInputClass} pl-9`} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} placeholder="Nombre, correo o código" /></span></AdminField>
        {!personId && <AdminField label="Cuarto" className="sm:min-w-52"><select className={adminInputClass} value={filterRoom} onChange={(event) => { setFilterRoom(event.target.value); setPage(1) }}><option value="">Todos los cuartos</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.code} · {room.name}</option>)}</select></AdminField>}
        <AdminField label="Vigencia y estado" className="sm:min-w-48"><select className={adminInputClass} value={filterStatus} onChange={(event) => { setFilterStatus(event.target.value); setPage(1) }}><option value="ALL">Todos</option><option value="ACTIVE">Vigente y activo</option><option value="SCHEDULED">Programado</option><option value="EXPIRED">Vencido</option><option value="INACTIVE">Deshabilitado</option></select></AdminField>
      </AdminFilterBar>
      {!loading && !loadError && visiblePermissions.length > 0 && <div className="flex items-center justify-between px-5 pb-3 text-xs text-muted-foreground"><span>Mostrando <strong className="font-semibold text-foreground">{Math.min((currentPage - 1) * PAGE_SIZE + 1, visiblePermissions.length)}–{Math.min(currentPage * PAGE_SIZE, visiblePermissions.length)}</strong> de <strong className="font-semibold text-foreground">{visiblePermissions.length}</strong></span>{pageCount > 1 && <span>Página {currentPage} de {pageCount}</span>}</div>}
      {loading ? <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin text-primary" />Cargando permisos…</div> : loadError ? <div className="m-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">No se pudo cargar el directorio. Revisa la conexión e inténtalo de nuevo.</div> : visiblePermissions.length === 0 ? <div className="flex min-h-44 flex-col items-center justify-center px-6 py-8 text-center"><span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground"><ShieldCheck className="size-5" /></span><p className="mt-3 font-semibold text-card-foreground">No hay permisos que coincidan</p><p className="mt-1 text-sm text-muted-foreground">Ajusta la búsqueda o los filtros, o crea un permiso nuevo.</p></div> : <ul className="grid gap-2 px-4 pb-4 sm:px-5">{pagePermissions.map((permission) => <PermissionRow key={permission.id} permission={permission} personName={personName(permission.user_id)} roomName={roomName(permission.cleanroom_id)} saving={saving} onSave={(patch) => void updatePermission(permission.id, patch)} />)}</ul>}
      {!loading && !loadError && pageCount > 1 && <nav aria-label="Paginación de permisos" className="flex flex-col gap-3 border-t border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-5"><span>Permisos <strong className="font-semibold text-foreground">{currentPage} / {pageCount}</strong></span><div className="flex items-center gap-2"><button type="button" disabled={currentPage === 1} onClick={() => setPage(Math.max(1, currentPage - 1))} className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-border bg-card px-3 font-semibold text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45"><ChevronLeft className="size-4" />Anterior</button><button type="button" disabled={currentPage === pageCount} onClick={() => setPage(Math.min(pageCount, currentPage + 1))} className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-border bg-card px-3 font-semibold text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45">Siguiente<ChevronRight className="size-4" /></button></div></nav>}
    </section>
  </div>
}

function PermissionRow({ permission, personName, roomName, saving, onSave }: { permission: Permission; personName: string; roomName: string; saving: boolean; onSave: (patch: Record<string, unknown>) => void }) {
  const [editing, setEditing] = useState(false)
  const [validFrom, setValidFrom] = useState(dateForInput(permission.valid_from))
  const [validUntil, setValidUntil] = useState(dateForInput(permission.valid_until))
  const [validationError, setValidationError] = useState('')
  const status = !permission.enabled ? 'INACTIVE' : permission.valid_until && new Date(permission.valid_until) <= new Date() ? 'EXPIRED' : permission.valid_from && new Date(permission.valid_from) > new Date() ? 'SCHEDULED' : 'ACTIVE'

  const save = () => {
    const start = validFrom ? new Date(validFrom) : null
    const end = validUntil ? new Date(validUntil) : null
    if (start && end && end <= start) {
      setValidationError('La fecha final debe ser posterior a la fecha inicial.')
      return
    }
    setValidationError('')
    onSave({ valid_from: dateForApi(validFrom), valid_until: dateForApi(validUntil) })
    setEditing(false)
  }

  return <li className="min-w-0 rounded-xl border border-border bg-card p-4 transition-colors hover:bg-muted/25">
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center">
      <div className="flex min-w-0 items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"><UserRound className="size-4" /></span><div className="min-w-0"><p className="truncate text-sm font-semibold text-card-foreground" title={personName}>{personName}</p><p className="mt-1 flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground"><DoorOpen className="size-3.5 shrink-0 text-primary" />{roomName}</p></div></div>
      <div className="min-w-0 rounded-lg bg-muted/60 px-3 py-2"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Vigencia</p><p className="mt-1 truncate text-xs font-medium text-foreground">{!permission.valid_from && !permission.valid_until ? 'Sin límite' : <>{displayDate(permission.valid_from)} <span className="text-muted-foreground">hasta</span> {displayDate(permission.valid_until)}</>}</p></div>
      <div className="flex flex-wrap items-center gap-2"><AdminStatusBadge value={status} /><button type="button" disabled={saving} onClick={() => setEditing((current) => !current)} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50">{editing ? 'Cerrar' : 'Editar fechas'}</button><button type="button" role="switch" aria-checked={permission.enabled} aria-label={`${permission.enabled ? 'Deshabilitar' : 'Habilitar'} permiso de ${personName} en ${roomName}`} disabled={saving} onClick={() => onSave({ enabled: !permission.enabled })} className="group inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-xs font-semibold text-foreground transition hover:bg-muted disabled:cursor-wait disabled:opacity-50"><span aria-hidden="true" className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${permission.enabled ? 'bg-primary' : 'bg-slate-300 dark:bg-slate-600'}`}><span className={`inline-block size-4 rounded-full bg-white shadow-sm transition-transform ${permission.enabled ? 'translate-x-6' : 'translate-x-1'}`} /></span><span className="min-w-[4.5rem] text-left">{saving ? 'Guardando…' : permission.enabled ? 'Habilitado' : 'Deshabilitado'}</span></button></div>
    </div>
    {editing && <div className="mt-4 grid gap-3 rounded-xl border border-border bg-muted/30 p-4 sm:grid-cols-2"><label className="flex min-w-0 flex-col gap-2 text-xs font-semibold text-foreground">Vigente desde<input className={adminInputClass} type="datetime-local" value={validFrom} onChange={(event) => setValidFrom(event.target.value)} /></label><label className="flex min-w-0 flex-col gap-2 text-xs font-semibold text-foreground">Vigente hasta<input className={adminInputClass} type="datetime-local" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} /></label>{validationError && <p role="alert" className="text-xs text-red-700 sm:col-span-2">{validationError}</p>}<div className="flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => { setEditing(false); setValidationError(''); setValidFrom(dateForInput(permission.valid_from)); setValidUntil(dateForInput(permission.valid_until)) }} className="inline-flex min-h-10 items-center justify-center rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground">Cancelar</button><button type="button" disabled={saving} onClick={save} className={buttonClass}>{saving && <LoaderCircle className="size-4 animate-spin" />}Guardar vigencia</button></div></div>}
  </li>
}
