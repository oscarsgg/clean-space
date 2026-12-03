'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Eye,
  LoaderCircle,
  ScanFace,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react'
import { api } from '@/lib/api'

type SampleType = 'full_face' | 'masked_cleanroom' | 'eyes_only'

type VerifyResult = {
  authorized: boolean
  reason: string
  employee_id?: number
  employee_name?: string
  department?: string
  confidence_score?: number
  match_mode?: string
  is_masked?: boolean
  low_light_enhanced?: boolean
  door_id: string
  door_unlocked?: boolean
  event_id?: number
}

const REASON_LABELS: Record<string, string> = {
  allowed: 'Identidad verificada y acceso autorizado',
  unknown_face: 'Rostro no reconocido en la base biométrica',
  no_face_detected: 'No se detectó ningún rostro ni zona ocular en el encuadre',
  no_enrolled_profiles: 'No hay perfiles faciales registrados todavía',
  no_permission_for_door: 'Persona identificada sin permiso activo para esta puerta',
}

const SAMPLE_TYPE_LABELS: Record<SampleType, string> = {
  full_face: 'Rostro completo (sin cubrebocas)',
  masked_cleanroom: 'Cuarto limpio con cubrebocas / cofia (periocular)',
  eyes_only: 'Solo zona ocular (EPP completo)',
}

export function FacialEnrollment({
  allowEnroll = true,
  initialTab,
  portalRole = 'admin',
}: {
  allowEnroll?: boolean
  initialTab?: 'enroll' | 'verify'
  portalRole?: 'admin' | 'supervisor'
}) {
  const peopleHref = portalRole === 'supervisor' ? '/supervisor/personas' : '/admin/personas'
  const { mutate: globalMutate } = useSWRConfig()
  const { data: employeesData } = useSWR('facial-employees', api.employees)
  const { data: roomsData } = useSWR('facial-rooms', api.rooms)
  const { data: summaryData, mutate: mutateSummary } = useSWR('facial-biometrics-summary', api.facialBiometricsSummary)

  const [tab, setTab] = useState<'enroll' | 'verify'>(initialTab ?? (allowEnroll ? 'enroll' : 'verify'))
  const [employeeId, setEmployeeId] = useState('')
  const [sampleType, setSampleType] = useState<SampleType>('full_face')
  const [doorId, setDoorId] = useState('')
  const [autoVerify, setAutoVerify] = useState(false)

  const { data: profiles, mutate } = useSWR(
    employeeId ? ['facial-biometrics', employeeId] : null,
    () => api.facialBiometrics(Number(employeeId)),
  )

  const [cameraActive, setCameraActive] = useState(false)
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const employees = Array.isArray(employeesData) ? employeesData.filter((employee) => employee.isActive) : []
  const rooms = Array.isArray(roomsData) ? roomsData : []
  const includeLegacyMainDoor = portalRole === 'admin' || rooms.some((room) => room.id === 1)
  const doorOptions = [
    ...rooms.map((room) => ({ value: room.code, label: `${room.code} · ${room.name}` })),
    ...(includeLegacyMainDoor
      ? [
          { value: 'entrada-principal', label: 'entrada-principal · Entrada Principal' },
          { value: 'cuarto-01', label: 'cuarto-01 · Esclusa Cuarto 01' },
        ]
      : []),
  ]
  const activeDoorId = doorOptions.some((opt) => opt.value === doorId)
    ? doorId
    : (doorOptions[0]?.value ?? 'entrada-principal')
  const profileCountByEmployee = new Map<number, number>(
    (summaryData?.employees ?? []).map((item) => [item.employee_id, item.total]),
  )

  useEffect(() => {
    if (!doorId && doorOptions.length > 0) {
      setDoorId(doorOptions[0].value)
    }
  }, [doorId, doorOptions])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const empParam = params.get('employeeId')
    if (empParam && !employeeId) {
      setEmployeeId(empParam)
    }
    const modeParam = params.get('modo')
    if (modeParam === 'verify') {
      setTab('verify')
    }
  }, [employeeId])

  useEffect(() => {
    if (!allowEnroll && tab === 'enroll') {
      setTab('verify')
    }
  }, [allowEnroll, tab])

  const stopCamera = useCallback(() => {
    setAutoVerify(false)
    const stream = videoRef.current?.srcObject
    if (stream instanceof MediaStream) stream.getTracks().forEach((track) => track.stop())
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraActive(false)
  }, [])

  useEffect(() => () => {
    const stream = videoRef.current?.srcObject
    if (stream instanceof MediaStream) stream.getTracks().forEach((track) => track.stop())
  }, [])

  const startCamera = async () => {
    setMessage('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      })
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        setCameraActive(true)
      }
    } catch {
      setMessage('No se pudo abrir la cámara. Verifica permisos del navegador o sube una imagen de prueba.')
    }
  }

  const captureBase64FromVideo = (): string | null => {
    const video = videoRef.current
    if (!video || !cameraActive) return null
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth || 640
    canvas.height = video.videoHeight || 480
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.88).split(',')[1]
  }

  const processImage = async (image_base64: string) => {
    setWorking(true)
    setMessage('')
    try {
      if (tab === 'enroll' && allowEnroll) {
        if (!employeeId) {
          setMessage('Selecciona primero a un trabajador para registrar su rostro.')
          return
        }
        const result = await api.facialEnroll({
          employee_id: Number(employeeId),
          image_base64,
          sample_type: sampleType,
        })
        await Promise.all([mutate(), mutateSummary()])
        setMessage(result.message)
      } else {
        const selectedRoom = rooms.find((room) => room.code === activeDoorId)
        const result = await api.facialVerify({
          image_base64,
          door_id: activeDoorId,
          cleanroom_id: selectedRoom?.id,
        })
        setVerifyResult(result)
        void globalMutate('access-events')
        void globalMutate('supervisor-summary')
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo procesar la imagen facial.')
    } finally {
      setWorking(false)
    }
  }

  const handleCaptureAction = async () => {
    const image_base64 = captureBase64FromVideo()
    if (!image_base64) {
      setMessage('Activa la cámara web o selecciona una imagen primero.')
      return
    }
    await processImage(image_base64)
  }

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : ''
      const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl
      if (b64) {
        await processImage(b64)
      }
    }
    reader.readAsDataURL(file)
  }

  useEffect(() => {
    if (!autoVerify || !cameraActive || tab !== 'verify') return
    const timer = window.setInterval(() => {
      if (working) return
      const b64 = captureBase64FromVideo()
      if (b64) void processImage(b64)
    }, 2500)
    return () => window.clearInterval(timer)
  })

  const remove = async (id: number) => {
    setWorking(true)
    setMessage('')
    try {
      await api.deleteFacialBiometric(id)
      await Promise.all([mutate(), mutateSummary()])
      setMessage('Perfil biométrico eliminado.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo eliminar el perfil.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--admin-panel-shadow)]">
      <div className="flex flex-col gap-3 border-b border-border bg-muted/40 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <ScanFace className="size-5 text-primary" />
            <h2 className="font-semibold text-foreground">Reconocimiento facial y biometría periocular</h2>
            <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
              {summaryData ? `${summaryData.total_profiles} plantillas activas` : 'YuNet + SFace'}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Compatible con cubrebocas/cofia (análisis periocular) y realce automático en baja iluminación.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowEnroll && (
            <div className="inline-flex rounded-xl border border-border bg-background p-1">
              <button
                type="button"
                onClick={() => {
                  setTab('enroll')
                  setAutoVerify(false)
                  setVerifyResult(null)
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === 'enroll' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Registrar rostro
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('verify')
                  setMessage('')
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === 'verify' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Verificar en vivo
              </button>
            </div>
          )}
          <Link
            href={peopleHref}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <UserCheck className="size-3.5 text-primary" />
            Personas
          </Link>
          <Link
            href={`/acceso/${encodeURIComponent(activeDoorId)}?modo=facial`}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <ScanFace className="size-3.5 text-primary" />
            Abrir terminal de puerta
          </Link>
        </div>
      </div>

      <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(16rem,0.85fr)]">
        <div className="space-y-4">
          {tab === 'enroll' && allowEnroll ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-foreground">
                Personal activo
                <select
                  value={employeeId}
                  onChange={(event) => setEmployeeId(event.target.value)}
                  className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm"
                >
                  <option value="">Selecciona personal</option>
                  {employees.map((employee) => {
                    const count = profileCountByEmployee.get(employee.id) ?? 0
                    return (
                      <option key={employee.id} value={employee.id}>
                        {employee.firstName} {employee.lastName} · {employee.department} ({count} perfil{count === 1 ? '' : 'es'})
                      </option>
                    )
                  })}
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-xs font-semibold text-foreground">
                Tipo de muestra biométrica
                <select
                  value={sampleType}
                  onChange={(event) => setSampleType(event.target.value as SampleType)}
                  className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm"
                >
                  <option value="full_face">{SAMPLE_TYPE_LABELS.full_face}</option>
                  <option value="masked_cleanroom">{SAMPLE_TYPE_LABELS.masked_cleanroom}</option>
                  <option value="eyes_only">{SAMPLE_TYPE_LABELS.eyes_only}</option>
                </select>
              </label>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-foreground">
                Puerta / Cuarto a verificar
                <select
                  value={activeDoorId}
                  onChange={(event) => setDoorId(event.target.value)}
                  className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {doorOptions.length === 0 ? (
                    <option value="">Sin puertas asignadas</option>
                  ) : (
                    doorOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))
                  )}
                </select>
              </label>

              <div className="flex items-end">
                <label className="inline-flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground">
                  <input
                    type="checkbox"
                    checked={autoVerify}
                    disabled={!cameraActive}
                    onChange={(event) => setAutoVerify(event.target.checked)}
                    className="size-4 accent-[#067069]"
                  />
                  Auto-verificación continua (cada 2.5s)
                </label>
              </div>
            </div>
          )}

          <div className="relative flex min-h-56 items-center justify-center overflow-hidden rounded-2xl border border-border bg-muted/20">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`h-64 w-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
            />
            {!cameraActive && (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
                <ScanFace className="size-10 text-primary/70" />
                <p className="text-sm font-medium text-foreground">Cámara en espera</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Activa tu cámara web o sube una fotografía frontal (con o sin cubrebocas) para procesarla.
                </p>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(event) => void handleFileUpload(event)}
            className="hidden"
          />

          <div className="flex flex-wrap gap-2">
            {cameraActive ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleCaptureAction()}
                  disabled={working || (tab === 'enroll' && allowEnroll && !employeeId)}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60"
                >
                  {working ? <LoaderCircle className="size-4 animate-spin" /> : <Camera className="size-4" />}
                  {tab === 'enroll' && allowEnroll ? 'Capturar y registrar rostro' : 'Verificar identidad ahora'}
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm text-foreground hover:bg-muted"
                >
                  <CameraOff className="size-4" />
                  Detener cámara
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void startCamera()}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground"
              >
                <Camera className="size-4" />
                Activar cámara
              </button>
            )}

            <button
              type="button"
              disabled={working || (tab === 'enroll' && allowEnroll && !employeeId)}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-background px-3.5 text-sm font-medium text-foreground transition hover:bg-muted disabled:opacity-60"
            >
              <Upload className="size-4" />
              Subir foto
            </button>
          </div>

          {message && (
            <p role="status" className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-foreground">
              {message}
            </p>
          )}
        </div>

        <div className="rounded-2xl border border-border bg-muted/20 p-4">
          {tab === 'enroll' && allowEnroll ? (
            <>
              <h3 className="text-sm font-semibold text-foreground">Plantillas biométricas registradas</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Se recomienda registrar una muestra sin cubrebocas y otra con cubrebocas para máxima precisión.
              </p>
              {!employeeId ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  Selecciona una persona del listado para ver o eliminar sus plantillas faciales.
                </p>
              ) : (profiles ?? []).length === 0 ? (
                <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                  Aún no hay plantillas faciales registradas para esta persona.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card px-3">
                  {profiles?.map((profile) => (
                    <li key={profile.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">
                          {profile.is_masked ? 'Con cubrebocas / EPP' : 'Rostro completo'}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {profile.sample_type} {profile.notes ? `· ${profile.notes}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label="Eliminar plantilla biométrica"
                        disabled={working}
                        onClick={() => void remove(profile.id)}
                        className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-50"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <h3 className="text-sm font-semibold text-foreground">Resultado de verificación biométrica</h3>
              {!verifyResult ? (
                <div className="mt-4 rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
                  Captura un cuadro desde la cámara o sube una imagen para identificar al trabajador y validar el acceso a la puerta.
                </div>
              ) : (
                <div
                  role="status"
                  className={`mt-4 rounded-xl border p-4 ${
                    verifyResult.authorized
                      ? 'border-emerald-300 bg-emerald-50/80 text-emerald-950 dark:border-emerald-700/40 dark:bg-emerald-950/30 dark:text-emerald-100'
                      : 'border-rose-300 bg-rose-50/80 text-rose-950 dark:border-rose-700/40 dark:bg-rose-950/30 dark:text-rose-100'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {verifyResult.authorized ? (
                      <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <ShieldAlert className="mt-0.5 size-5 shrink-0 text-rose-600 dark:text-rose-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">
                        {verifyResult.authorized ? 'Acceso Autorizado' : 'Acceso Denegado'}
                      </p>
                      <p className="mt-0.5 text-xs opacity-90">
                        {REASON_LABELS[verifyResult.reason] ?? verifyResult.reason}
                      </p>
                    </div>
                  </div>

                  {verifyResult.employee_name && (
                    <div className="mt-3 rounded-lg bg-white/70 p-3 text-xs dark:bg-black/20">
                      <p className="flex items-center gap-1.5 font-semibold">
                        <UserCheck className="size-3.5" />
                        {verifyResult.employee_name}
                      </p>
                      {verifyResult.department && (
                        <p className="mt-0.5 opacity-80">{verifyResult.department}</p>
                      )}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                    {typeof verifyResult.confidence_score === 'number' && verifyResult.confidence_score > 0 && (
                      <span className="rounded-md bg-black/10 px-2 py-0.5 dark:bg-white/10">
                        Similitud: {Math.round(verifyResult.confidence_score * 100)}%
                      </span>
                    )}
                    {verifyResult.match_mode && verifyResult.match_mode !== 'NONE' && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-black/10 px-2 py-0.5 dark:bg-white/10">
                        <Eye className="size-3" />
                        {verifyResult.match_mode === 'PERIOCULAR_EYES' ? 'Modo Periocular (Ojos)' : 'Rostro Completo'}
                      </span>
                    )}
                    {verifyResult.is_masked && (
                      <span className="rounded-md bg-black/10 px-2 py-0.5 dark:bg-white/10">
                        Cubrebocas detectado
                      </span>
                    )}
                    {verifyResult.low_light_enhanced && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-black/10 px-2 py-0.5 dark:bg-white/10">
                        <Sparkles className="size-3" />
                        Realce nocturno activo
                      </span>
                    )}
                    {verifyResult.door_unlocked && (
                      <span className="rounded-md bg-emerald-600/20 px-2 py-0.5">
                        Puerta desbloqueada ({verifyResult.door_id})
                      </span>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
