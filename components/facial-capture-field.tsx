'use client'

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Camera, CameraOff, CheckCircle2, ScanFace, Trash2, Upload } from 'lucide-react'

export type FacialSampleType = 'full_face' | 'masked_cleanroom' | 'eyes_only'

export type CapturedFaceSample = {
  imageBase64: string
  sampleType: FacialSampleType
  previewUrl: string
}

const SAMPLE_OPTIONS: Array<{ value: FacialSampleType; label: string }> = [
  { value: 'full_face', label: 'Rostro completo (sin cubrebocas)' },
  { value: 'masked_cleanroom', label: 'Con cubrebocas / cofia (periocular)' },
  { value: 'eyes_only', label: 'Solo zona ocular (EPP completo)' },
]

export function FacialCaptureField({
  value,
  onChange,
  title = 'Biometría facial para acceso a puerta',
  subtitle = 'Captura o sube una foto frontal para habilitar reconocimiento facial desde el primer ingreso.',
}: {
  value: CapturedFaceSample | null
  onChange: (next: CapturedFaceSample | null) => void
  title?: string
  subtitle?: string
}) {
  const [sampleType, setSampleType] = useState<FacialSampleType>(value?.sampleType ?? 'full_face')
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const stopCamera = useCallback(() => {
    const stream = videoRef.current?.srcObject
    if (stream instanceof MediaStream) {
      stream.getTracks().forEach((track) => track.stop())
    }
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraActive(false)
  }, [])

  useEffect(() => {
    return () => {
      const stream = videoRef.current?.srcObject
      if (stream instanceof MediaStream) {
        stream.getTracks().forEach((track) => track.stop())
      }
    }
  }, [])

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
    } catch {
      setCameraError('No se pudo acceder a la cámara. Puedes subir una fotografía frontal como alternativa.')
    }
  }

  const handleCapture = () => {
    const video = videoRef.current
    if (!video || !cameraActive) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth || 640
    canvas.height = video.videoHeight || 480
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const previewUrl = canvas.toDataURL('image/jpeg', 0.88)
    const imageBase64 = previewUrl.split(',')[1] ?? ''
    if (imageBase64) {
      onChange({ imageBase64, sampleType, previewUrl })
      stopCamera()
    }
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setCameraError('')
    const reader = new FileReader()
    reader.onload = () => {
      const previewUrl = typeof reader.result === 'string' ? reader.result : ''
      const imageBase64 = previewUrl.includes(',') ? previewUrl.split(',')[1] : previewUrl
      if (imageBase64) {
        onChange({ imageBase64, sampleType, previewUrl })
        stopCamera()
      }
    }
    reader.readAsDataURL(file)
  }

  const handleSampleTypeChange = (nextType: FacialSampleType) => {
    setSampleType(nextType)
    if (value) {
      onChange({ ...value, sampleType: nextType })
    }
  }

  return (
    <div className="rounded-2xl border border-[#dce8eb] bg-[#f8fbfa] p-4 dark:border-[#233a47] dark:bg-[#13222b]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#e4f6f3] text-[#067069] dark:bg-[#123337] dark:text-[#2dd4bf]">
            <ScanFace className="size-4" />
          </span>
          <div>
            <p className="text-sm font-semibold text-[#163542] dark:text-[#e6f0f2]">{title}</p>
            <p className="text-xs text-[#5a6f78] dark:text-[#94adb8]">{subtitle}</p>
          </div>
        </div>

        <label className="flex flex-col gap-1 text-xs font-semibold text-[#29434e] sm:min-w-60 dark:text-[#d7e6ea]">
          <span>Tipo de muestra</span>
          <select
            value={sampleType}
            onChange={(event) => handleSampleTypeChange(event.target.value as FacialSampleType)}
            className="min-h-10 rounded-xl border border-[#dce8eb] bg-white px-3 text-xs font-medium text-[#163542] outline-none focus:border-[#067069] dark:border-[#233a47] dark:bg-[#101e26] dark:text-[#e6f0f2]"
          >
            {SAMPLE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="mt-3 grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center">
        <div className="relative flex h-36 w-full items-center justify-center overflow-hidden rounded-xl border border-dashed border-[#067069]/35 bg-white dark:border-[#2dd4bf]/30 dark:bg-[#101e26]">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`size-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
          />
          {!cameraActive && value?.previewUrl && (
            <img
              src={value.previewUrl}
              alt="Vista previa facial"
              className="size-full object-cover"
            />
          )}
          {!cameraActive && !value?.previewUrl && (
            <div className="flex flex-col items-center gap-1.5 px-3 text-center text-[#5a6f78] dark:text-[#94adb8]">
              <ScanFace className="size-7 text-[#067069] dark:text-[#2dd4bf]" />
              <span className="text-[11px]">Sin foto capturada</span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2.5">
          {value && (
            <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 dark:border-emerald-500/30 dark:bg-[#0f2f25] dark:text-emerald-300">
              <CheckCircle2 className="size-3.5" />
              Rostro listo para guardarse al crear
            </div>
          )}

          {cameraError && (
            <p className="text-xs text-yellow-800 dark:text-yellow-300">{cameraError}</p>
          )}

          <div className="flex flex-wrap gap-2">
            {cameraActive ? (
              <>
                <button
                  type="button"
                  onClick={handleCapture}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#067069] px-3.5 text-xs font-semibold text-white transition hover:bg-[#055a55]"
                >
                  <Camera className="size-3.5" />
                  Capturar foto
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#dce8eb] bg-white px-3 text-xs font-semibold text-[#526c75] hover:bg-[#f4f9f8] dark:border-[#233a47] dark:bg-[#101e26] dark:text-[#d7e6ea]"
                >
                  <CameraOff className="size-3.5" />
                  Cerrar cámara
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void startCamera()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#067069] px-3.5 text-xs font-semibold text-white transition hover:bg-[#055a55]"
              >
                <Camera className="size-3.5" />
                {value ? 'Volver a capturar' : 'Activar cámara'}
              </button>
            )}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#dce8eb] bg-white px-3.5 text-xs font-semibold text-[#36515b] transition hover:bg-[#f4f9f8] dark:border-[#233a47] dark:bg-[#101e26] dark:text-[#d7e6ea]"
            >
              <Upload className="size-3.5" />
              Subir foto
            </button>

            {value && (
              <button
                type="button"
                onClick={() => onChange(null)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-[#3a1820] dark:text-rose-200"
              >
                <Trash2 className="size-3.5" />
                Quitar
              </button>
            )}
          </div>

          <p className="text-[11px] leading-4 text-[#5a6f78] dark:text-[#94adb8]">
            Puedes capturar con o sin cubrebocas. También podrás añadir muestras adicionales después desde Reconocimiento facial.
          </p>
        </div>
      </div>
    </div>
  )
}
