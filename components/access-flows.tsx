'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import useSWR from 'swr'
import { api, clearSession, getAccessToken, getCurrentUserFromToken, safeNextPath, saveSession, syncRouteSession } from '@/lib/api'
import { userFacingClientError } from '@/lib/user-facing-errors.mjs'
import {
  ArrowRight,
  Camera,
  CameraOff,
  Check,
  CreditCard,
  LoaderCircle,
  LockKeyhole,
  Mail,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserCheck,
  UserRound,
} from 'lucide-react'

function Brand({ light = false }: { light?: boolean }) {
  return <Link href="/" className="flex items-center gap-3"><div className="flex size-10 items-center justify-center overflow-hidden rounded-xl bg-[#dff8f5]"><img src="/custodia-logo.png" alt="Símbolo de CleanSpace" className="size-full object-cover" /></div><div><div className={`font-serif text-[19px] font-semibold tracking-[-0.03em] ${light ? 'text-white' : 'text-[#102d3b]'}`}>CleanSpace</div><div className={`text-[9px] font-semibold uppercase tracking-[0.24em] ${light ? 'text-slate-300' : 'text-[#5a6f78]'}`}>CleanSpace</div></div></Link>
}

function Shell({ children, eyebrow }: { children: React.ReactNode; eyebrow: string }) {
  return <main className="min-h-screen bg-[#f4faf9] text-[#102d3b]"><div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-5 py-6 sm:px-10 lg:grid lg:grid-cols-[0.85fr_1.15fr] lg:gap-10 lg:px-14"><section className="hidden flex-col justify-between rounded-[2rem] bg-[#102c3a] p-10 lg:flex xl:p-14"><div><Brand light /><div className="mt-28 max-w-md"><p className="text-xs font-bold uppercase tracking-[0.24em] text-[#83d5cc]">{eyebrow}</p><p className="mt-5 font-serif text-5xl leading-[1.05] tracking-[-0.04em] text-white xl:text-6xl">El control empieza con una identidad.</p><p className="mt-6 text-base leading-relaxed text-slate-300">Accesos claros, trazables y pensados para proteger cada operación dentro del cuarto limpio.</p></div></div><p className="text-xs text-slate-400">CleanSpace protege la operación crítica · v1.0</p></section><section className="flex flex-1 flex-col"><div className="flex items-center justify-between"><Brand /><span className="hidden text-xs font-medium text-[#5a6f78] sm:block">¿Necesitas ayuda? Contacta a soporte</span></div><div className="mx-auto flex w-full max-w-[480px] flex-1 flex-col justify-center py-12">{children}</div></section></div></main>
}

export function LoginPage() {
  const router = useRouter()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [sessionMessage, setSessionMessage] = useState('')
  const [nextPath, setNextPath] = useState<string | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const message = window.sessionStorage.getItem('auth_session_message')
    if (message) {
      setSessionMessage(message)
      window.sessionStorage.removeItem('auth_session_message')
    }
    setNextPath(safeNextPath(new URLSearchParams(window.location.search).get('next')))
    if (window.history.replaceState && window.location.pathname === '/login') {
      const nextUrl = new URL(window.location.href)
      nextUrl.search = ''
      window.history.replaceState({}, '', nextUrl)
    }
  }, [])

  const resolveDefaultRoute = (rolesInput: unknown) => {
    const roles = Array.isArray(rolesInput) ? rolesInput.map((item) => String(item).toUpperCase()) : []
    if (roles.includes('ADMINISTRADOR')) return '/admin/dashboard'
    if (roles.includes('SUPERVISOR')) return '/supervisor/dashboard'
    return null
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setLoading(true)
    if (typeof window !== 'undefined') window.sessionStorage.removeItem('auth_session_message')
    const form = new FormData(event.currentTarget)
    try {
      const session = await api.login(String(form.get('email')), String(form.get('password')))
      const roles = session.user?.roles ?? getCurrentUserFromToken()?.roles
      const destination = resolveDefaultRoute(roles)
      if (!destination) {
        clearSession()
        setError('Tu cuenta no tiene acceso al portal web. Las credenciales RFID y faciales son exclusivas para las puertas físicas.')
        return
      }
      saveSession(session)
      await syncRouteSession(session)
      router.push(nextPath ?? destination)
    } catch (cause) {
      setError(userFacingClientError(cause))
    } finally {
      setLoading(false)
    }
  }

  return <Shell eyebrow="Acceso institucional"><div><p className="text-sm font-semibold text-[#067069]">Bienvenido a CleanSpace</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">Ingresa con tus credenciales</h1><p className="mt-2 text-sm leading-relaxed text-[#5a6f78]">Usa tu correo institucional y contraseña para entrar al portal web.</p></div>{sessionMessage && <div className="mt-6 rounded-xl border border-yellow-200 bg-yellow-50 px-4 py-3 text-sm text-yellow-900 shadow-sm">{sessionMessage}</div>}<div className="mt-8 rounded-3xl border border-[#dcebea] bg-white p-5 shadow-[0_14px_36px_rgba(18,49,66,0.06)] sm:p-6"><div className="mb-5 flex items-center gap-3"><div className="flex size-9 items-center justify-center rounded-xl bg-[#e4f6f3] text-[#067069]"><LockKeyhole className="size-4" /></div><div><p className="text-sm font-semibold text-[#29434e]">Acceso seguro al portal</p><p className="text-xs text-[#5a6f78]">Inicio de sesión exclusivo con correo y contraseña</p></div></div><form onSubmit={submit} className="flex flex-col gap-5"><label className="flex flex-col gap-2 text-sm font-semibold text-[#36515b]">Correo institucional<div className="relative"><Mail className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-[#5a6f78]" /><input required type="email" name="email" placeholder="nombre@organizacion.com" className="w-full rounded-xl border border-[#d8e6e6] bg-white py-3.5 pl-11 pr-4 font-normal outline-none focus:border-[#067069] focus:ring-4 focus:ring-[#067069]/10" /></div></label><label className="flex flex-col gap-2 text-sm font-semibold text-[#36515b]">Contraseña<div className="relative"><LockKeyhole className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-[#5a6f78]" /><input required name="password" type="password" placeholder="••••••••" className="w-full rounded-xl border border-[#d8e6e6] bg-white py-3.5 pl-11 pr-4 font-normal outline-none focus:border-[#067069] focus:ring-4 focus:ring-[#067069]/10" /></div></label>{error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm leading-5 text-red-800" aria-live="polite">{error}</p>}<button type="submit" disabled={loading} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#067069] px-4 py-3.5 text-sm font-semibold text-white shadow-[0_6px_16px_rgba(8,127,123,0.22)] transition hover:bg-[#055a55] disabled:cursor-wait disabled:opacity-70">{loading ? 'Conectando...' : 'Ingresar al sistema'} <ArrowRight className="size-4" /></button></form></div><div className="mt-8 flex items-start gap-3 rounded-xl border border-[#dcebea] bg-white/70 p-4"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-[#067069]" /><p className="text-xs leading-relaxed text-[#5a6f78]">Tu sesión web queda protegida con JWT. El acceso con tarjeta RFID y reconocimiento facial se utiliza únicamente en las puertas físicas de los cuartos limpios.</p></div></Shell>
}

const FACIAL_DENIAL_REASONS: Record<string, string> = {
  unknown_face: 'Rostro no reconocido en la base biométrica',
  no_face_detected: 'No se detectó ningún rostro ni zona ocular en el encuadre',
  no_enrolled_profiles: 'No hay perfiles faciales registrados todavía',
  no_permission_for_door: 'Sin permiso activo para esta puerta',
}

export function RfidAccessPage({ cuartoId }: { cuartoId: string }) {
  const router = useRouter()
  // La terminal RFID consulta endpoints protegidos; el reconocimiento facial funciona directo en la terminal.
  const [hasSession, setHasSession] = useState<boolean | null>(null)
  const [mode, setMode] = useState<'rfid' | 'facial'>('rfid')
  useEffect(() => {
    setHasSession(Boolean(getAccessToken()))
    if (typeof window !== 'undefined') {
      const modo = new URLSearchParams(window.location.search).get('modo')
      if (modo === 'facial') setMode('facial')
    }
  }, [])
  const [reading, setReading] = useState(false)
  const [manualUid, setManualUid] = useState('')
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; message: string } | null>(null)

  // Camera stream state for Facial Recognition
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState('')

  // Watch for recent card swipe
  const { data: lastScanned } = useSWR(hasSession ? 'rfid-last-scanned' : null, api.lastScannedCard, {
    refreshInterval: 1800,
  })

  // Start webcam
  const startCamera = async () => {
    setCameraError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      })
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        setCameraActive(true)
      }
    } catch (err) {
      setCameraError('No se pudo acceder a la cámara. Puedes usar las opciones de verificación directa.')
    }
  }

  // Stop webcam
  const stopCamera = () => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream
      stream.getTracks().forEach((track) => track.stop())
      videoRef.current.srcObject = null
    }
    setCameraActive(false)
  }

  useEffect(() => {
    return () => {
      stopCamera()
    }
  }, [])

  // Auto-redirect if hardware ESP32 scanned an authorized card
  useEffect(() => {
    if (lastScanned?.authorized && lastScanned.door_id === 'entrada-principal') {
      router.push(`/acceso/${cuartoId}/confirmado`)
    }
  }, [lastScanned, cuartoId, router])

  // Process RFID access
  const handleValidateRfid = async (targetUid: string) => {
    const cleanUid = targetUid.trim()
    if (!cleanUid) return
    setReading(true)
    setFeedback(null)
    try {
      const res = await api.simulateAccess({
        cleanroom_id: 1,
        uid: cleanUid,
        direction: 'ENTRY',
      })
      if (res.allowed) {
        setFeedback({ tone: 'ok', message: `Acceso concedido para tarjeta ${cleanUid}` })
        window.setTimeout(() => router.push(`/acceso/${cuartoId}/confirmado`), 900)
      } else {
        setFeedback({
          tone: 'err',
          message: `Acceso denegado: Tarjeta ${cleanUid} no autorizada (${res.reason || 'Sin permiso'})`,
        })
      }
    } catch {
      setFeedback({ tone: 'err', message: 'No se pudo conectar con el servicio de acceso.' })
    } finally {
      setReading(false)
    }
  }

  // Process Facial Verification via Base64 frame (camera or uploaded photo)
  const verifyFacialFrame = async (base64: string) => {
    setReading(true)
    setFeedback(null)
    try {
      const result = await api.facialVerify({ image_base64: base64, door_id: cuartoId })
      const extras = [
        typeof result.confidence_score === 'number' && result.confidence_score > 0
          ? `similitud ${Math.round(result.confidence_score * 100)}%`
          : null,
        result.match_mode === 'PERIOCULAR_EYES' ? 'modo periocular (ojos)' : result.match_mode === 'FULL_FACE' ? 'rostro completo' : null,
        result.is_masked ? 'cubrebocas detectado' : null,
        result.low_light_enhanced ? 'realce nocturno' : null,
      ]
        .filter(Boolean)
        .join(' · ')
      if (result.authorized) {
        setFeedback({
          tone: 'ok',
          message: `Identidad confirmada: ${result.employee_name || 'Personal autorizado'}${extras ? ` (${extras})` : ''}`,
        })
        if (hasSession) {
          window.setTimeout(() => router.push(`/acceso/${cuartoId}/confirmado`), 1200)
        }
      } else {
        const reasonText = FACIAL_DENIAL_REASONS[result.reason] ?? result.reason
        setFeedback({
          tone: 'err',
          message: `Acceso facial denegado: ${reasonText}${extras ? ` (${extras})` : ''}.`,
        })
      }
    } catch (cause) {
      setFeedback({
        tone: 'err',
        message: cause instanceof Error ? cause.message : 'Error al procesar la captura facial.',
      })
    } finally {
      setReading(false)
    }
  }

  const handleCaptureAndVerify = async () => {
    if (!videoRef.current) return
    const canvas = document.createElement('canvas')
    canvas.width = videoRef.current.videoWidth || 640
    canvas.height = videoRef.current.videoHeight || 480
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height)
    const base64 = canvas.toDataURL('image/jpeg', 0.88).split(',')[1]
    await verifyFacialFrame(base64)
  }

  const handleFacialFileUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : ''
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl
      if (base64) void verifyFacialFrame(base64)
    }
    reader.readAsDataURL(file)
  }

  // Fast Simulation of Facial Access (Granted or Denied/Alert)
  const handleFacialSimulation = async (simMode: 'grant' | 'deny') => {
    setReading(true)
    setFeedback(null)
    try {
      const res = await api.simulateFacialAccess({ mode: simMode, door_id: cuartoId })
      if (res.authorized) {
        setFeedback({ tone: 'ok', message: `Identidad confirmada: ${res.employee_name || 'Carlos Mendez'}` })
        if (hasSession) {
          window.setTimeout(() => router.push(`/acceso/${cuartoId}/confirmado`), 1100)
        }
      } else {
        setFeedback({
          tone: 'err',
          message: 'Alerta de seguridad: Rostro no reconocido en el cuarto limpio. Evento reportado a supervisión.',
        })
      }
    } catch {
      setFeedback({ tone: 'err', message: 'Error de conexión con el servicio biométrico.' })
    } finally {
      setReading(false)
    }
  }

  return (
    <Shell eyebrow="Terminal de puerta física">
      <div>
        <p className="text-sm font-semibold text-[#067069]">Esclusa de acceso · {cuartoId}</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Validación de puerta</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#5a6f78]">
          Usa tarjeta RFID o reconocimiento facial exclusivamente para autorizar el paso por la puerta del cuarto limpio.
        </p>
      </div>

      {/* Selector de método: Tarjeta vs Rostro */}
      <div className="mt-6 grid grid-cols-2 gap-2 rounded-2xl border border-[#dcebea] bg-white p-1.5 shadow-sm">
        <button
          type="button"
          onClick={() => {
            setMode('rfid')
            stopCamera()
            setFeedback(null)
          }}
          className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition ${
            mode === 'rfid'
              ? 'bg-[#067069] text-white shadow'
              : 'text-[#58727c] hover:bg-[#f3f8f8]'
          }`}
        >
          <CreditCard className="size-4" />
          Tarjeta RFID
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('facial')
            setFeedback(null)
          }}
          className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition ${
            mode === 'facial'
              ? 'bg-[#067069] text-white shadow'
              : 'text-[#58727c] hover:bg-[#f3f8f8]'
          }`}
        >
          <ScanFace className="size-4" />
          Reconocimiento Facial
        </button>
      </div>

      {/* Alerta de acceso o error */}
      {feedback && (
        <div
          role="alert"
          className={`mt-4 flex items-center gap-2.5 rounded-2xl border p-4 text-xs font-semibold shadow-md ${
            feedback.tone === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-rose-400 bg-rose-50 text-rose-900 animate-bounce'
          }`}
        >
          {feedback.tone === 'ok' ? (
            <Check className="size-5 shrink-0 text-emerald-700" />
          ) : (
            <ShieldAlert className="size-5 shrink-0 text-rose-600" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* MODO 1: TARJETA RFID */}
      {mode === 'rfid' && (
        hasSession === false ? (
          <div className="mt-6 rounded-3xl border border-[#dcebea] bg-white p-6 shadow-[0_12px_30px_rgba(18,49,66,0.05)]">
            <div role="note" className="flex items-start gap-3 text-sm text-[#36515b]">
              <ShieldAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-[#8b6904]" />
              <div>
                <p className="font-semibold text-[#102d3b]">Terminal RFID sin sesión web activa</p>
                <p className="mt-1 text-xs leading-relaxed text-[#5a6f78]">
                  La simulación manual de tarjetas RFID requiere iniciar sesión como supervisor o administrador. Puedes cambiar a la pestaña <strong>Reconocimiento Facial</strong> para validar rostros directamente.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link
                href={`/login?next=${encodeURIComponent(`/acceso/${cuartoId}`)}`}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#067069] px-4 text-xs font-semibold text-white hover:bg-[#055a55]"
              >
                Iniciar sesión <ArrowRight aria-hidden="true" className="size-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMode('facial')
                  setFeedback(null)
                }}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[#dce8eb] px-4 text-xs font-semibold text-[#067069] hover:bg-[#f4faf9]"
              >
                <ScanFace className="size-4" />
                Ir a Reconocimiento Facial
              </button>
            </div>
          </div>
        ) : (
        <div className="mt-6 flex flex-col items-center rounded-3xl border border-[#dcebea] bg-white p-6 text-center shadow-[0_12px_30px_rgba(18,49,66,0.05)]">
          <div
            className={`flex size-24 items-center justify-center rounded-full border-8 ${
              reading ? 'animate-pulse border-[#83d5cc] bg-[#e7f7f5]' : 'border-[#dff1ef] bg-[#f4faf9]'
            }`}
          >
            <CreditCard className="size-10 text-[#067069]" />
          </div>

          <p className="mt-4 font-semibold text-[#163542]">Lector de proximidad listo</p>
          <p className="mt-1 text-xs text-[#5a6f78]">
            Acerca tu tarjeta física al lector o ingresa tu código para validar.
          </p>

          <div className="mt-5 flex w-full max-w-xs flex-col gap-2">
            <div className="flex gap-2">
              <input
                value={manualUid}
                onChange={(e) => setManualUid(e.target.value)}
                placeholder="Código de tarjeta (ej: CARD-EMP-001)"
                className="w-full rounded-xl border border-[#dce8eb] bg-[#fbfefe] px-3 py-2 text-xs outline-none focus:border-[#067069]"
              />
              <button
                type="button"
                disabled={reading || !manualUid.trim()}
                onClick={() => handleValidateRfid(manualUid)}
                className="rounded-xl bg-[#067069] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#055a55] disabled:opacity-50"
              >
                Validar
              </button>
            </div>

            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                disabled={reading}
                onClick={() => handleValidateRfid('CARD-EMP-001')}
                className="rounded-lg border border-[#dce8eb] px-3 py-1.5 text-[11px] font-semibold text-[#58727c] hover:bg-[#f7fbfa]"
              >
                Probar tarjeta autorizada
              </button>
              <button
                type="button"
                disabled={reading}
                onClick={() => handleValidateRfid('TAG-DESCONOCIDA')}
                className="rounded-lg border border-red-200 px-3 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
              >
                Probar denegada
              </button>
            </div>
          </div>
        </div>
        )
      )}

      {/* MODO 2: RECONOCIMIENTO FACIAL */}
      {mode === 'facial' && (
        <div className="mt-6 flex flex-col items-center rounded-3xl border border-[#dcebea] bg-white p-6 text-center shadow-[0_12px_30px_rgba(18,49,66,0.05)]">
          <div className="relative flex size-52 items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-[#067069]/40 bg-[#f4faf9]">
            <video ref={videoRef} autoPlay playsInline muted className={`size-full object-cover ${cameraActive ? 'block' : 'hidden'}`} />
            {!cameraActive && (
              <div className="flex flex-col items-center gap-2 text-[#5a6f78]">
                <ScanFace className="size-12 text-[#067069]" />
                <span className="text-xs">Cámara en espera</span>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFacialFileUpload}
            className="hidden"
          />

          {cameraError && <p className="mt-2 text-xs text-yellow-700">{cameraError}</p>}

          <div className="mt-4 flex flex-col items-center gap-2">
            <div className="flex flex-wrap items-center justify-center gap-2">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startCamera}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#067069] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#055a55]"
                >
                  <Camera className="size-4" />
                  Activar cámara web
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={reading}
                    onClick={handleCaptureAndVerify}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {reading ? <LoaderCircle className="size-4 animate-spin" /> : <ScanFace className="size-4" />}
                    Verificar rostro
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="rounded-xl border border-[#dce8eb] px-3 py-2 text-xs font-semibold text-[#58727c]"
                    aria-label="Detener cámara"
                  >
                    <CameraOff className="size-4" />
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={reading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#dce8eb] px-3.5 py-2.5 text-xs font-semibold text-[#36515b] transition hover:bg-[#f4faf9] disabled:opacity-50"
              >
                <Upload className="size-3.5" />
                Subir foto
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                type="button"
                disabled={reading}
                onClick={() => handleFacialSimulation('grant')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <UserCheck className="size-3.5" />
                Validar rostro autorizado
              </button>
              <button
                type="button"
                disabled={reading}
                onClick={() => handleFacialSimulation('deny')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-800 hover:bg-red-100"
              >
                <ShieldAlert className="size-3.5" />
                Validar rostro no reconocido (Alerta)
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="mt-6 text-center text-xs text-[#5a6f78]">
        Terminal exclusiva para apertura física de puertas del cuarto limpio · no inicia sesión en el portal web.
      </p>
    </Shell>
  )
}

export function RfidConfirmedPage({ cuartoId }: { cuartoId: string }) {
  return <Shell eyebrow="Acceso físico"><div className="text-center"><div className="mx-auto flex size-16 items-center justify-center rounded-full bg-yellow-100 text-yellow-700"><CreditCard className="size-7" /></div><p className="mt-6 text-sm font-semibold text-yellow-700">Sin lectura asociada</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">No se confirmó el acceso</h1><p className="mt-2 text-sm leading-relaxed text-[#5a6f78]">Esta ruta no representa una autorización. El resultado válido se genera y registra únicamente al validar el UID mediante el dispositivo autenticado del cuarto {cuartoId}.</p></div><Link href={`/acceso/${encodeURIComponent(cuartoId)}`} className="mt-6 flex items-center justify-center gap-2 rounded-xl bg-[#067069] px-4 py-3.5 text-sm font-semibold text-white hover:bg-[#055a55]">Volver al estado del lector <ArrowRight className="size-4" /></Link></Shell>
}
