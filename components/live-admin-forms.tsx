'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import useSWR from 'swr'
import { Cpu, Fingerprint, KeyRound, Mail, MapPin, ShieldCheck, UserRound, Building2, Hash, Tag, Wifi, Copy, Check, ScanFace } from 'lucide-react'
import type { ApiRoom } from '@/lib/api'
import { api } from '@/lib/api'
import { userFacingClientError } from '@/lib/user-facing-errors.mjs'
import { CreationActions, CreationAside, CreationCard, CreationLayout, CreationNotice, CreateConfirmDialog, creationInputClass, creationLabelClass } from '@/components/admin-creation-ui'
import { FacialCaptureField, type CapturedFaceSample } from '@/components/facial-capture-field'

type ConfirmState = { open: boolean; title: string; description: string }
const closedConfirm: ConfirmState = { open: false, title: '', description: '' }

function Field({ label, hint, icon, children, className = '' }: { label: string; hint?: string; icon?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={`${creationLabelClass} ${className}`}><span className="flex items-center gap-2">{icon && <span className="text-[#067069] dark:text-[#2dd4bf]">{icon}</span>}{label}</span>{children}{hint && <span className="text-xs font-normal leading-5 text-[#5a6f78] dark:text-[#94adb8]">{hint}</span>}</label>
}

export function LivePersonForm({ portalRole = 'admin' }: { portalRole?: 'admin' | 'supervisor' } = {}) {
  const basePath = portalRole === 'supervisor' ? '/supervisor/personas' : '/admin/personas'
  const facialPath = portalRole === 'supervisor' ? '/supervisor/reconocimiento-facial' : '/admin/reconocimiento-facial'
  const formRef = useRef<HTMLFormElement>(null)
  const [error, setError] = useState('')
  const [successInfo, setSuccessInfo] = useState<{ employeeId?: number; faceWarning?: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState(closedConfirm)
  const [selectedRoomIds, setSelectedRoomIds] = useState<number[]>([])
  const [selectedRoleCode, setSelectedRoleCode] = useState<string>('')
  const [faceSample, setFaceSample] = useState<CapturedFaceSample | null>(null)

  const { data: roleData, isLoading: rolesLoading, error: rolesError } = useSWR('person-form-roles', () => api.roles())
  const { data: roomData, isLoading: roomsLoading } = useSWR<ApiRoom[]>('person-form-rooms', () => api.rooms())
  const roles = Array.isArray(roleData) ? roleData.filter((role): role is Record<string, unknown> => Boolean(role && typeof role === 'object' && 'code' in role)) : []
  const visibleRoles = portalRole === 'supervisor'
    ? roles.filter((role) => ['PERSONAL_AUTORIZADO', 'SUPERVISOR'].includes(String(role.code)))
    : roles
  const rooms = Array.isArray(roomData) ? roomData : []

  useEffect(() => {
    if (selectedRoomIds.length === 0 && rooms.length > 0 && portalRole === 'supervisor') {
      setSelectedRoomIds([rooms[0].id])
    }
  }, [rooms, selectedRoomIds.length, portalRole])

  const toggleRoom = (roomId: number) => {
    setSelectedRoomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId],
    )
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setSuccessInfo(null)
    if (portalRole === 'supervisor' && selectedRoomIds.length === 0) {
      setError('Selecciona al menos un cuarto limpio asignado para este usuario.')
      return
    }
    setConfirm({
      open: true,
      title: 'Crear usuario autorizado',
      description: 'Confirma que el nombre, correo, rol, cuartos asignados y datos biométricos sean correctos.',
    })
  }

  const create = async () => {
    const form = formRef.current
    if (!form) return
    const data = new FormData(form)
    const uid = String(data.get('rfid_uid') ?? '').trim().toUpperCase()
    const roleCode = String(data.get('role_code') || 'PERSONAL_AUTORIZADO')
    const department = String(data.get('department') ?? '').trim()
    const shouldSyncEmployee = Boolean(faceSample) || selectedRoomIds.length > 0 || roleCode === 'PERSONAL_AUTORIZADO'

    setSaving(true)
    setError('')
    try {
      const created = await api.createPerson({
        email: String(data.get('email') ?? '').trim(),
        password: String(data.get('password') ?? ''),
        full_name: String(data.get('full_name') ?? '').trim(),
        role_codes: [roleCode],
        ...(selectedRoomIds.length > 0 ? { cleanroom_ids: selectedRoomIds } : {}),
        ...(department ? { department } : {}),
        sync_employee: shouldSyncEmployee,
        ...(uid ? { rfid_uid: uid, card_label: String(data.get('card_label') ?? '').trim() } : {}),
      })

      let faceWarning = ''
      if (faceSample && created.employee_id) {
        try {
          await api.facialEnroll({
            employee_id: created.employee_id,
            image_base64: faceSample.imageBase64,
            sample_type: faceSample.sampleType,
          })
        } catch (faceErr) {
          faceWarning = faceErr instanceof Error ? faceErr.message : 'No se pudo procesar la foto facial.'
        }
      }

      setConfirm(closedConfirm)
      setSuccessInfo({ employeeId: created.employee_id, faceWarning: faceWarning || undefined })
      form.reset()
      setFaceSample(null)
      setSelectedRoleCode('')
      if (portalRole === 'supervisor' && rooms.length > 0) {
        setSelectedRoomIds([rooms[0].id])
      } else {
        setSelectedRoomIds([])
      }
    } catch (cause) {
      setConfirm(closedConfirm)
      setError(userFacingClientError(cause))
    } finally {
      setSaving(false)
    }
  }

  return <CreationLayout eyebrow={portalRole === 'supervisor' ? 'Supervisión · identidad' : 'Administración · identidad'} title="Registrar usuario" description="Crea un usuario (personal autorizado o supervisor), asigna su cuarto limpio y registra su tarjeta RFID y rostro para acceso en puerta." backHref={basePath}>
    <CreationCard title="Datos del usuario" description="Los campos marcados son necesarios. Tarjeta RFID y rostro aplican únicamente para el acceso físico en puertas." icon={<UserRound className="size-5" />}>
      {successInfo && <div className="mb-5"><CreationNotice tone={successInfo.faceWarning ? 'info' : 'success'} title="Usuario creado correctamente">{successInfo.faceWarning ? `La cuenta se creó con acceso al cuarto limpio, pero la captura facial necesita repetirse: ${successInfo.faceWarning}` : 'La cuenta, permisos del cuarto y biometría facial quedaron registrados.'}</CreationNotice><div className="mt-3 flex flex-wrap gap-2"><Link href={basePath} className="inline-flex min-h-10 items-center rounded-xl bg-[#067069] px-4 text-sm font-semibold text-white">Ver personas</Link>{successInfo.employeeId && <Link href={`${facialPath}?employeeId=${successInfo.employeeId}`} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#dce8eb] bg-white px-4 text-sm font-semibold text-[#067069] dark:border-[#233a47] dark:bg-[#13222b] dark:text-[#2dd4bf]"><ScanFace className="size-4" />{successInfo.faceWarning ? 'Reintentar rostro' : 'Ver biometría facial'}</Link>}</div></div>}
      {error && <div className="mb-5"><CreationNotice title="No se pudo crear el usuario">{error}</CreationNotice></div>}
      <form ref={formRef} onSubmit={submit} className="grid min-w-0 gap-x-5 gap-y-5 md:grid-cols-2">
        <div className="md:col-span-2 border-b border-[#edf2f3] pb-2 dark:border-[#1e3340]">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#067069] dark:text-[#2dd4bf]">1. Cuenta y rol</p>
        </div>
        <Field label="Nombre completo" icon={<UserRound className="size-4" />} className="md:col-span-2"><input required name="full_name" minLength={2} maxLength={150} autoComplete="name" placeholder="Ej. Daniela López García" className={creationInputClass} /></Field>
        <Field label="Correo institucional" icon={<Mail className="size-4" />} hint="Se utilizará únicamente para iniciar sesión web (cuando el rol lo permita)."><input required name="email" type="email" maxLength={254} autoComplete="email" placeholder="nombre@institucion.edu" className={creationInputClass} /></Field>
        <Field label="Contraseña" icon={<KeyRound className="size-4" />} hint="Mínimo 12 caracteres."><input required name="password" minLength={12} maxLength={128} type="password" autoComplete="new-password" placeholder="Define una contraseña segura" className={creationInputClass} /></Field>
        <Field label="Rol" icon={<ShieldCheck className="size-4" />} hint={portalRole === 'supervisor' ? 'Como supervisor puedes crear Personal autorizado o más Supervisores.' : undefined}>
          <select required name="role_code" value={selectedRoleCode} onChange={(e) => setSelectedRoleCode(e.target.value)} disabled={rolesLoading || Boolean(rolesError) || visibleRoles.length === 0} className={creationInputClass}>
            <option value="" disabled>{rolesLoading ? 'Cargando roles…' : 'Selecciona un rol'}</option>
            {visibleRoles.map((role) => <option key={String(role.code)} value={String(role.code)}>{String(role.name ?? role.code)}</option>)}
          </select>
          {rolesError && <span role="alert" className="text-xs font-normal text-rose-700 dark:text-rose-300">No se pudieron consultar los roles. Actualiza la página e inténtalo de nuevo.</span>}
          {!rolesLoading && !rolesError && visibleRoles.length === 0 && <span className="text-xs font-normal text-yellow-800 dark:text-yellow-300">No hay roles disponibles para asignar.</span>}
        </Field>
        <Field label="Área / Departamento" icon={<Building2 className="size-4" />} hint="Opcional · útil para identificar al personal en puerta."><input name="department" maxLength={100} placeholder="Ej. Control de Calidad" className={creationInputClass} /></Field>

        <div className="md:col-span-2 border-b border-[#edf2f3] pb-2 pt-2 dark:border-[#1e3340]">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#067069] dark:text-[#2dd4bf]">2. Cuarto limpio asignado</p>
        </div>

        <div className="md:col-span-2 flex flex-col gap-2">
          <span className="flex items-center gap-2 text-sm font-semibold text-[#29434e] dark:text-[#e6f0f2]">
            <Building2 className="size-4 text-[#067069] dark:text-[#2dd4bf]" />
            Cuarto(s) limpio(s) asignado(s)
          </span>
          {roomsLoading ? (
            <p className="text-xs text-[#5a6f78] dark:text-[#94adb8]">Cargando cuartos asignados…</p>
          ) : rooms.length === 0 ? (
            <p className="rounded-xl border border-yellow-200 bg-yellow-50 px-3.5 py-2.5 text-xs text-yellow-900 dark:border-yellow-500/30 dark:bg-[#2e2608] dark:text-yellow-200">No hay cuartos limpios disponibles en tu alcance.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {rooms.map((room) => {
                const checked = selectedRoomIds.includes(room.id)
                return (
                  <label key={room.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition ${checked ? 'border-[#067069] bg-[#eff8f7] text-[#102d3b] dark:border-[#2dd4bf] dark:bg-[#123337] dark:text-[#e6f0f2]' : 'border-[#dce7e8] bg-white text-[#526c75] hover:bg-[#f8fbfa] dark:border-[#233a47] dark:bg-[#13222b] dark:text-[#d7e6ea]'}`}>
                    <input type="checkbox" checked={checked} onChange={() => toggleRoom(room.id)} className="size-4 accent-[#067069]" />
                    <span className="min-w-0 truncate font-medium">{room.code} · {room.name}</span>
                  </label>
                )
              })}
            </div>
          )}
        </div>

        <div className="md:col-span-2 border-b border-[#edf2f3] pb-2 pt-2 dark:border-[#1e3340]">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#067069] dark:text-[#2dd4bf]">3. Credenciales de puerta física (RFID y rostro)</p>
        </div>

        <Field label="UID de tarjeta RFID" icon={<Fingerprint className="size-4" />} hint="Opcional · solo para puertas físicas."><input name="rfid_uid" minLength={4} maxLength={64} autoCapitalize="characters" placeholder="04-A1-B2-C3" className={`${creationInputClass} font-mono`} /></Field>
        <Field label="Etiqueta de tarjeta" icon={<Tag className="size-4" />} hint="Solo se guarda si se indicó un UID."><input name="card_label" maxLength={80} placeholder="Credencial principal" className={creationInputClass} /></Field>

        <div className="md:col-span-2">
          <FacialCaptureField value={faceSample} onChange={setFaceSample} />
        </div>

        <div className="md:col-span-2"><CreationActions cancelHref={basePath} submitLabel="Crear usuario" saving={saving} disabled={rolesLoading || Boolean(rolesError) || visibleRoles.length === 0 || (portalRole === 'supervisor' && rooms.length === 0)} /></div>
      </form>
    </CreationCard>
    <CreationAside title="Antes de crear el usuario">
      <p>{portalRole === 'supervisor' ? 'Puedes dar de alta empleados (Personal autorizado) u otros supervisores dentro de tu cuarto limpio asignado.' : 'Verifica que el correo pertenezca a la persona y que el rol corresponda a su responsabilidad.'}</p>
      <div className="rounded-xl border border-[#dce7e8] bg-white p-4 dark:border-[#233a47] dark:bg-[#13222b]">
        <p className="flex items-center gap-2 font-semibold text-[#36515b] dark:text-[#e6f0f2]"><ScanFace className="size-4 text-[#067069] dark:text-[#2dd4bf]" />Acceso físico vs. portal web</p>
        <p className="mt-2 text-xs leading-5">Las tarjetas RFID y el reconocimiento facial funcionan exclusivamente en las puertas físicas de los cuartos limpios. Al portal web solo se ingresa con correo y contraseña.</p>
      </div>
    </CreationAside>
    <CreateConfirmDialog open={confirm.open} title={confirm.title} description={confirm.description} loading={saving} onCancel={() => setConfirm(closedConfirm)} onConfirm={() => void create()} />
  </CreationLayout>
}

export function LiveRoomForm() {
  const formRef = useRef<HTMLFormElement>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [createdRoom, setCreatedRoom] = useState<{ id: number; name: string; code: string } | null>(null)
  const [confirm, setConfirm] = useState(closedConfirm)
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setError(''); setCreatedRoom(null); setConfirm({ open: true, title: 'Registrar cuarto limpio', description: 'Confirma los datos base y el nivel de acceso antes de guardar el nuevo espacio.' }) }
  const create = async () => { const form = formRef.current; if (!form) return; const data = new FormData(form); setSaving(true); setError(''); try { const room = await api.createRoom({ code: String(data.get('code') ?? '').trim(), name: String(data.get('name') ?? '').trim(), location: String(data.get('location') ?? '').trim(), description: String(data.get('description') ?? '').trim(), access_level: String(data.get('access_level') ?? 'STANDARD'), status: String(data.get('status') ?? 'ACTIVE') }); setConfirm(closedConfirm); setCreatedRoom({ id: room.id, name: room.name, code: room.code }); form.reset() } catch (cause) { setConfirm(closedConfirm); setError(userFacingClientError(cause)) } finally { setSaving(false) } }
  return <CreationLayout eyebrow="Administración · espacios" title="Registrar cuarto" description="Da de alta un espacio y define su ubicación, clasificación de acceso y estado inicial." backHref="/admin/cuartos"><CreationCard title="Información del espacio" description="Los datos pueden completarse o actualizarse desde la ficha del cuarto." icon={<Building2 className="size-5" />}>
    {createdRoom && <div className="mb-5"><CreationNotice tone="success" title={`Cuarto ${createdRoom.code} creado`}>{createdRoom.name} ya está registrado. Puedes abrir su ficha para configurar parámetros y dispositivos.</CreationNotice><div className="mt-3 flex flex-wrap gap-2"><Link href={`/admin/cuartos/${createdRoom.id}`} className="inline-flex min-h-10 items-center rounded-xl bg-[#067069] px-4 text-sm font-semibold text-white">Abrir ficha</Link><Link href="/admin/cuartos" className="inline-flex min-h-10 items-center rounded-xl border border-[#dce7e8] px-4 text-sm font-semibold text-[#526c75] dark:border-[#233a47] dark:text-[#d7e6ea]">Ver inventario</Link></div></div>}{error && <div className="mb-5"><CreationNotice title="No se pudo crear el cuarto">{error}</CreationNotice></div>}
    <form ref={formRef} onSubmit={submit} className="grid min-w-0 gap-x-5 gap-y-5 md:grid-cols-2"><Field label="Código del cuarto" icon={<Hash className="size-4" />} hint="Identificador único y corto."><input required name="code" minLength={1} maxLength={50} autoComplete="off" placeholder="Ej. CL-01" className={`${creationInputClass} font-mono`} /></Field><Field label="Nombre" icon={<Building2 className="size-4" />}><input required name="name" minLength={2} maxLength={120} placeholder="Ej. Producción estéril" className={creationInputClass} /></Field><Field label="Ubicación" icon={<MapPin className="size-4" />} hint="Edificio, piso o zona."><input name="location" maxLength={150} placeholder="Edificio A · Planta baja" className={creationInputClass} /></Field><Field label="Nivel de acceso" icon={<ShieldCheck className="size-4" />}><select name="access_level" defaultValue="STANDARD" className={creationInputClass}><option value="STANDARD">Estándar</option><option value="RESTRICTED">Restringido</option><option value="HIGH_SECURITY">Alta seguridad</option></select></Field><Field label="Descripción" hint="Contexto útil para quienes administran el espacio." className="md:col-span-2"><textarea name="description" maxLength={1000} rows={3} placeholder="Uso, condiciones o notas del cuarto" className={`${creationInputClass} min-h-28 resize-y py-3`} /></Field><Field label="Estado inicial" icon={<Wifi className="size-4" />}><select name="status" defaultValue="ACTIVE" className={creationInputClass}><option value="ACTIVE">Activo</option><option value="INACTIVE">Inactivo</option></select></Field><div className="md:col-span-2"><CreationActions cancelHref="/admin/cuartos" submitLabel="Crear cuarto" saving={saving} /></div></form>
  </CreationCard><CreationAside title="Configuración del espacio"><p>El cuarto aparecerá en el inventario y podrá recibir permisos, dispositivos y lecturas.</p><div className="rounded-xl border border-[#dce7e8] bg-white p-4 dark:border-[#233a47] dark:bg-[#13222b]"><p className="font-semibold text-[#36515b] dark:text-[#e6f0f2]">Después del registro</p><p className="mt-2 text-xs leading-5">Abre su ficha para definir rangos ambientales y consultar actividad vinculada.</p></div><p>El código y el nombre son obligatorios; la ubicación y descripción pueden añadirse después.</p></CreationAside><CreateConfirmDialog open={confirm.open} title={confirm.title} description={confirm.description} loading={saving} onCancel={() => setConfirm(closedConfirm)} onConfirm={() => void create()} /></CreationLayout>
}

export function LiveDeviceForm() {
  const formRef = useRef<HTMLFormElement>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [created, setCreated] = useState<{ code: string; key: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState(closedConfirm)
  const { data: roomData, isLoading: roomsLoading, error: roomsError } = useSWR<ApiRoom[]>('new-device-rooms', () => api.rooms())
  const rooms = Array.isArray(roomData) ? roomData : []
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setError(''); setCreated(null); setConfirm({ open: true, title: 'Registrar dispositivo', description: 'Verifica el cuarto asignado, el código y el número de serie. La llave de API solo se mostrará al finalizar.' }) }
  const create = async () => { const form = formRef.current; if (!form) return; const data = new FormData(form); setSaving(true); setError(''); setCreated(null); try { const result = await api.createDevice({ cleanroom_id: Number(data.get('cleanroom_id')), code: String(data.get('code') ?? '').trim(), type: String(data.get('type') ?? '').trim(), serial_number: String(data.get('serial_number') ?? '').trim() }) as { code?: string; api_key?: string }; if (!result.api_key) throw new Error('El dispositivo se creó, pero la API no devolvió su llave. Regenera una desde el inventario.'); setCreated({ code: result.code ?? String(data.get('code')), key: result.api_key }); setConfirm(closedConfirm); form.reset() } catch (cause) { setConfirm(closedConfirm); setError(userFacingClientError(cause)) } finally { setSaving(false) } }
  const copyKey = async () => { if (!created) return; try { await navigator.clipboard.writeText(created.key); setCopied(true); window.setTimeout(() => setCopied(false), 1800) } catch { setError('No se pudo copiar la llave. Selecciónala y cópiala manualmente.') } }
  return <CreationLayout eyebrow="Administración · hardware" title="Registrar dispositivo" description="Vincula un equipo al cuarto donde operará. Su llave de API aparecerá una sola vez al crearlo." backHref="/admin/dispositivos"><CreationCard title="Datos del dispositivo" description="Usa los identificadores impresos en el equipo para evitar errores de vinculación." icon={<Cpu className="size-5" />}>
    {created && <div className="mb-5 space-y-3"><CreationNotice tone="success" title={`Dispositivo ${created.code} registrado`}>Guarda la llave ahora: no volverá a mostrarse en esta pantalla.</CreationNotice><div className="rounded-xl border border-yellow-200 bg-yellow-50 p-4 dark:border-yellow-500/30 dark:bg-[#2e2608]"><p className="text-xs font-bold uppercase tracking-wide text-yellow-900 dark:text-yellow-200">Llave de API · visible una sola vez</p><div className="mt-2 flex flex-col gap-2 sm:flex-row"><code className="min-w-0 flex-1 break-all rounded-lg border border-yellow-200 bg-white p-3 text-xs text-[#163542] dark:border-yellow-500/30 dark:bg-[#13222b] dark:text-[#e6f0f2]">{created.key}</code><button type="button" onClick={() => void copyKey()} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-yellow-300 bg-white px-3 text-sm font-semibold text-yellow-950 hover:bg-yellow-100 dark:border-yellow-500/40 dark:bg-[#13222b] dark:text-yellow-200 dark:hover:bg-[#182b36]">{copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? 'Copiada' : 'Copiar llave'}</button></div></div><Link href="/admin/dispositivos" className="inline-flex min-h-10 items-center rounded-xl bg-[#067069] px-4 text-sm font-semibold text-white">Ir al inventario</Link></div>}{error && <div className="mb-5"><CreationNotice title="No se pudo crear el dispositivo">{error}</CreationNotice></div>}
    <form ref={formRef} onSubmit={submit} className="grid min-w-0 gap-x-5 gap-y-5 md:grid-cols-2"><Field label="Cuarto asignado" icon={<Building2 className="size-4" />}><select required name="cleanroom_id" defaultValue="" disabled={roomsLoading || Boolean(roomsError) || rooms.length === 0} className={creationInputClass}><option value="" disabled>{roomsLoading ? 'Cargando cuartos…' : 'Selecciona un cuarto'}</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.name} · {room.code}</option>)}</select>{roomsError && <span role="alert" className="text-xs font-normal text-rose-700 dark:text-rose-300">No se pudieron cargar los cuartos. Actualiza la página.</span>}{!roomsLoading && !roomsError && rooms.length === 0 && <span className="text-xs font-normal text-yellow-800 dark:text-yellow-300">Registra un cuarto antes de vincular un dispositivo.</span>}</Field><Field label="Código del dispositivo" icon={<Hash className="size-4" />}><input required name="code" maxLength={80} autoComplete="off" placeholder="Ej. ESP32-CL01" className={`${creationInputClass} font-mono`} /></Field><Field label="Tipo de equipo" icon={<Cpu className="size-4" />}><input required name="type" maxLength={100} placeholder="Ej. ESP32" className={creationInputClass} /></Field><Field label="Número de serie" icon={<Tag className="size-4" />}><input required name="serial_number" maxLength={120} autoComplete="off" placeholder="Número impreso en el equipo" className={`${creationInputClass} font-mono`} /></Field><div className="md:col-span-2"><CreationActions cancelHref="/admin/dispositivos" submitLabel="Crear dispositivo" saving={saving} disabled={roomsLoading || Boolean(roomsError) || rooms.length === 0} /></div></form>
  </CreationCard><CreationAside title="Vinculación y credenciales"><p>El dispositivo quedará asociado al cuarto que selecciones y usará su código para autenticarse.</p><div className="rounded-xl border border-[#dce7e8] bg-white p-4 dark:border-[#233a47] dark:bg-[#13222b]"><p className="flex items-center gap-2 font-semibold text-[#36515b] dark:text-[#e6f0f2]"><KeyRound className="size-4 text-[#067069] dark:text-[#2dd4bf]" />Protege la llave</p><p className="mt-2 text-xs leading-5">Cópiala al entorno del firmware y guárdala en un gestor seguro. No la compartas en capturas o chats.</p></div><div className="rounded-xl border border-[#dce7e8] bg-white p-4 dark:border-[#233a47] dark:bg-[#13222b]"><p className="font-semibold text-[#36515b] dark:text-[#e6f0f2]">API del dispositivo</p><p className="mt-2 text-xs leading-5">La autenticación y el envío de lecturas se realizan con los endpoints de IoT disponibles.</p></div></CreationAside><CreateConfirmDialog open={confirm.open} title={confirm.title} description={confirm.description} loading={saving} onCancel={() => setConfirm(closedConfirm)} onConfirm={() => void create()} /></CreationLayout>
}
