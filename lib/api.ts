import { userFacingApiError } from '@/lib/user-facing-errors.mjs'

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:8000/api/v1'

export type AuthSession = {
  access_token: string
  refresh_token?: string
  token_type?: string
  expires_in?: number
  user?: {
    id?: number
    email?: string
    full_name?: string
    status?: string
    roles?: string[]
  }
}

export type ApiPerson = {
  id: number
  name?: string
  full_name?: string
  email?: string
  role?: string
  status?: string
  rfid_card_id?: number | null
  [key: string]: unknown
}

export type ApiRoom = {
  id: number
  code: string
  name: string
  location: string
  description: string
  access_level: string
  status: string
  capacity?: number
  iso_class?: string
}

export type SupervisorRoomMetric = {
  value: number | null
  unit: string
  min_value: number | null
  max_value: number | null
  in_range: boolean
}

export type SupervisorOccupant = {
  user_id: number
  full_name: string
  uid_label: string
}

export type SupervisorRoomSummary = {
  id: number
  code: string
  name: string
  door_id?: string
  door_name?: string
  iso_class: string
  capacity: number
  current_occupancy: number
  device_id: number | null
  device_code: string | null
  device_status: string | null
  occupants: SupervisorOccupant[]
  metrics: Record<string, SupervisorRoomMetric>
}

export type SupervisorSummary = {
  total_events: number
  entries: number
  exits: number
  denied: number
  current_occupancy: number
  active_alerts: number
  rooms: SupervisorRoomSummary[]
  access_series?: { date: string; allowed: number; denied: number }[]
  environment_series?: { date: string; metric: string; unit: string; average: number; count: number }[]
  period?: { start_at: string | null; end_at: string | null }
}

export type AdminSummary = Omit<SupervisorSummary, 'environment_series'> & {
  cleanrooms: number
  active_people: number
  devices: number
  readings: number
  device_status: { status: string; count: number }[]
  alert_series: { date: string; by_severity: Record<string, number> }[]
  environment_series?: { date: string; cleanroom_id: number; room_code: string; metric: string; unit: string; average: number; count: number; in_range_count: number; in_range_percent: number | null; limits_sample_count: number; min_value: number | null; max_value: number | null }[]
}

export type SendCommandPayload = {
  device_id: number
  command: string
  payload?: Record<string, unknown>
}

export type ApiCommand = {
  id: number
  device_id: number
  command: string
  payload_json: string
  status: string
  created_at: string
  sent_at: string | null
  acknowledged_at: string | null
}

export type SimulateAccessPayload = {
  cleanroom_id: number
  device_id?: number
  uid: string
  direction: 'ENTRY' | 'EXIT'
}

export type SimulateAccessResponse = {
  allowed: boolean
  result: string
  reason: string | null
  event_id: number
  stay_minutes?: number | null
  current_occupancy?: number
  capacity?: number
  auto_locked?: boolean
}

export type AddReadingPayload = {
  device_id: number
  cleanroom_id: number
  metric: string
  value: number
  unit: string
}

export type AgentDecision = {
  id: number
  cleanroom_id: number | null
  cleanroom_code?: string | null
  device_id: number | null
  user_id?: number | null
  rule_code: string
  decision_type: string
  severity?: string
  summary: string
  details?: Record<string, unknown>
  title?: string
  detail?: string
  created_at: string
  [key: string]: unknown
}

export type AgentReference = {
  type: string
  id: number
  label: string
}

export type PendingAgentCommand = {
  device_id: number
  command: string
  payload?: Record<string, unknown>
}

export type AgentMessage = {
  id: number
  conversation_id?: number
  sender: string
  content: string
  intent?: string | null
  references?: AgentReference[]
  pending_command?: PendingAgentCommand | null
  confirmation_status: string
  created_at: string
}

export type AgentConversation = {
  id: number
  title?: string | null
  cleanroom_id?: number | null
  created_at: string
  updated_at?: string | null
  messages?: AgentMessage[]
}

export type AgentChatResponse = {
  conversation_id: number
  user_message: AgentMessage
  agent_message: AgentMessage
}

export type AgentConfirmResponse = {
  message_id: number
  confirmation_status: string
  command_id: number | null
  decision_id: number | null
}

export type EspClawStatus = {
  online: boolean
  url: string
  ip?: string | null
  wifi_connected?: boolean
  llm_model?: string | null
  llm_base_url?: string | null
  http_tool_enabled: boolean
  cleanspace_skills: string[]
  synced: boolean
  llm_warning?: string | null
  error?: string
}

export type EspClawSyncResponse = {
  ok: boolean
  esp_claw_url: string
  cleanspace_api_url: string
  uploaded_files: string[]
  capabilities_updated: boolean
}

export type AgentReport = {
  id: number
  created_by?: number
  title: string
  report_type?: string
  summary_text?: string | null
  summary?: string | null
  cleanroom_id?: number | null
  data?: unknown
  created_at: string
  [key: string]: unknown
}

export type CorrelationPoint = {
  timestamp: string
  occupancy: number
  pm25: number
}

export type CorrelationResponse = {
  coefficient_r: number | null
  strength: string
  pm25_max_threshold: number | null
  points: CorrelationPoint[]
}

export type AccessPatternCluster = {
  hour: number
  count: number
  cluster: string
  cluster_label: string
}

export type ApiAccessEvent = {
  id: number
  user_id: number | null
  employee_id?: number | null
  cleanroom_id: number
  rfid_card_id: number | null
  source_device_id: number | null
  rfid_uid?: string | null
  door_id?: string | null
  person_name?: string | null
  event_type: string
  direction: string
  result: string
  denial_reason: string | null
  occurred_at: string
  [key: string]: unknown
}

export type ApiSensorReading = {
  id: number
  device_id: number
  cleanroom_id: number
  metric: string
  value: number
  unit: string
  recorded_at: string
  received_at: string
}

export type ApiMonitoringAlert = {
  id: number
  cleanroom_id: number
  device_id: number | null
  reading_id: number | null
  type: string
  severity: string
  message: string
  status: string
  created_at: string
  acknowledged_at: string | null
}

export type ModelResultItem = {
  id: number
  cleanroom_id?: number | null
  analytics_run_id?: number | null
  model_type: string
  metric?: string | null
  score?: number | null
  result_json: string
  trained_at: string
}

export type AnalyticsEtlResult = {
  run_id: number
  status: 'completed'
  scope: { cleanroom_id: number | null; start_at: string; end_at: string }
  sources: Array<{ name: string; type: string; structure: string[]; source_rows: number; prepared_rows: number }>
  quality: {
    readings: { prepared: number; rejected: number; duplicate_candidates: number; rejected_by_reason: Record<string, number> }
    access_events: { prepared: number; rejected: number; duplicate_candidates: number; rejected_by_reason: Record<string, number> }
  }
  transformations: string[]
  completed_at: string
}

export type ApiRoomParameter = {
  id?: number
  cleanroom_id?: number
  metric: string
  min_value: number
  max_value: number
  unit: string
  enabled: boolean
}

const ACCESS_TOKEN_COOKIE = 'cleanspace_access_token'
const REFRESH_TOKEN_COOKIE = 'cleanspace_refresh_token'
const SESSION_EXPIRED_MESSAGE = 'Tu sesión expiró. Inicia sesión nuevamente.'

function getCookie(name: string) {
  if (typeof document === 'undefined') return null
  const cookie = document.cookie
    .split('; ')
    .find((entry) => entry.startsWith(`${name}=`))
  return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : null
}

function deleteCookie(name: string) {
  if (typeof document === 'undefined') return
  document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0`
}

function getRefreshToken() {
  if (typeof window === 'undefined') return null
  return getCookie(REFRESH_TOKEN_COOKIE) ?? window.localStorage.getItem(REFRESH_TOKEN_COOKIE)
}

export function getAccessToken() {
  if (typeof window === 'undefined') return null
  return getCookie(ACCESS_TOKEN_COOKIE) ?? window.localStorage.getItem(ACCESS_TOKEN_COOKIE)
}

export function redirectToLogin(message = SESSION_EXPIRED_MESSAGE) {
  if (typeof window === 'undefined') return
  clearSession()
  if (typeof window.sessionStorage !== 'undefined') {
    window.sessionStorage.setItem('auth_session_message', message)
  }
  const here = window.location.pathname + window.location.search
  window.location.assign(here && here !== '/login' ? `/login?next=${encodeURIComponent(here)}` : '/login')
}

/** Devuelve una ruta interna segura para regresar tras el login, o null. */
export function safeNextPath(value: string | null | undefined) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\') || value.startsWith('/login')) return null
  return value
}

export function decodeJwtPayload(token: string | null): Record<string, unknown> | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length < 2) return null
  try {
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')
    const json = decodeURIComponent(
      atob(padded)
        .split('')
        .map((char) => `%${(`00${char.charCodeAt(0).toString(16)}`).slice(-2)}`)
        .join(''),
    )
    return JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }
}

export function getJwtExpiration(token: string | null): number | null {
  const payload = decodeJwtPayload(token)
  const exp = payload?.exp
  if (typeof exp === 'number') return exp
  if (typeof exp === 'string') {
    const parsed = Number(exp)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function hasValidAccessToken(token: string | null = getAccessToken()) {
  if (!token) return false
  const exp = getJwtExpiration(token)
  if (exp === null) return true
  return Date.now() / 1000 < exp - 30
}

export function getCurrentUserFromToken() {
  return decodeJwtPayload(getAccessToken())
}

export function saveSession(session: AuthSession) {
  const accessToken = session.access_token
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(ACCESS_TOKEN_COOKIE, accessToken)
    if (session.refresh_token) window.localStorage.setItem(REFRESH_TOKEN_COOKIE, session.refresh_token)
  }
}

export async function syncRouteSession(session: AuthSession) {
  if (typeof window === 'undefined' || !session.access_token) return
  try {
    await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_in: session.expires_in,
      }),
    })
  } catch {
    // Non-fatal: browser cookie from API origin still applies when origins share host.
  }
}

export function clearSession() {
  deleteCookie(ACCESS_TOKEN_COOKIE)
  deleteCookie(REFRESH_TOKEN_COOKIE)
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(ACCESS_TOKEN_COOKIE)
    window.localStorage.removeItem(REFRESH_TOKEN_COOKIE)
    void fetch('/api/session', { method: 'DELETE', credentials: 'same-origin' }).catch(() => undefined)
  }
}

let inflightRefresh: Promise<string | null> | null = null

async function refreshAccessToken(): Promise<string | null> {
  if (inflightRefresh) return inflightRefresh
  const refreshToken = getRefreshToken()
  if (!refreshToken) return null

  inflightRefresh = (async () => {
    try {
      const refreshed = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
        credentials: 'include',
      })

      if (!refreshed.ok) return null

      const payload = (await refreshed.json()) as AuthSession
      if (!payload.access_token) return null

      saveSession(payload)
      await syncRouteSession(payload)
      return payload.access_token
    } catch {
      return null
    } finally {
      inflightRefresh = null
    }
  })()

  return inflightRefresh
}

export async function ensureFreshAccessToken(): Promise<string | null> {
  const token = getAccessToken()
  if (token && hasValidAccessToken(token)) return token
  return refreshAccessToken()
}

async function requestRaw(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type') && init.body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }

  const isPublicAuthRequest = path === '/auth/login' || path === '/auth/refresh'

  if (!isPublicAuthRequest) {
    let token = getAccessToken()
    if (!token) {
      if (typeof window !== 'undefined') redirectToLogin()
      throw new Error(SESSION_EXPIRED_MESSAGE)
    }

    if (!hasValidAccessToken(token)) {
      const refreshedToken = await refreshAccessToken()
      if (!refreshedToken) {
        if (typeof window !== 'undefined') redirectToLogin()
        throw new Error(SESSION_EXPIRED_MESSAGE)
      }
      token = refreshedToken
    }

    headers.set('Authorization', `Bearer ${token}`)
  }

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers, credentials: 'include' })
  } catch {
    throw new Error('No pudimos conectar con el servicio. Revisa tu conexión e inténtalo de nuevo.')
  }

  if (isPublicAuthRequest) {
    if (!response.ok) {
      const detail = await response.text()
      throw new Error(response.status === 401 ? 'El correo o la contraseña no coinciden. Verifica tus datos e inténtalo de nuevo.' : userFacingApiError(response.status, detail))
    }
    return response
  }

  if (response.status === 401 && retry && typeof window !== 'undefined') {
    const refreshedToken = await refreshAccessToken()
    if (refreshedToken) {
      headers.set('Authorization', `Bearer ${refreshedToken}`)
      let retried: Response
      try {
        retried = await fetch(`${API_BASE_URL}${path}`, { ...init, headers, credentials: 'include' })
      } catch {
        throw new Error('No pudimos conectar con el servicio. Revisa tu conexión e inténtalo de nuevo.')
      }
      if (retried.ok) {
        return retried
      }
      if (retried.status === 401) {
        redirectToLogin()
        throw new Error(SESSION_EXPIRED_MESSAGE)
      }
    }

    redirectToLogin()
    throw new Error(SESSION_EXPIRED_MESSAGE)
  }

  if (!response.ok) {
    const detail = await response.text()
    if (response.status === 401) {
      redirectToLogin()
    }
    throw new Error(userFacingApiError(response.status, detail))
  }
  return response
}

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await requestRaw(path, { ...init, headers }, retry)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  login: (email: string, password: string) => request<AuthSession>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  me: () => request<Record<string, unknown>>('/auth/me'),
  logout: () => request<void>('/auth/logout', { method: 'POST', body: JSON.stringify({ refresh_token: getRefreshToken() }) }),
  people: (params = '') => request<ApiPerson[] | { items?: ApiPerson[]; data?: ApiPerson[] }>(`/personas${params}`),
  createPerson: (data: Record<string, unknown>) => request<ApiPerson & { employee_id?: number }>('/personas', { method: 'POST', body: JSON.stringify(data) }),
  updatePerson: (id: number, data: Record<string, unknown>) => request<ApiPerson>(`/personas/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deletePerson: (id: number) => request<void>(`/personas/${id}`, { method: 'DELETE' }),
  roles: () => request<unknown>('/roles'),
  rooms: () => request<ApiRoom[]>('/cuartos'),
  room: (id: number) => request<ApiRoom>(`/cuartos/${id}`),
  createRoom: (data: Omit<ApiRoom, 'id'>) => request<ApiRoom>('/cuartos', { method: 'POST', body: JSON.stringify(data) }),
  updateRoom: (id: number, data: Partial<Omit<ApiRoom, 'id' | 'code'>>) => request<ApiRoom>(`/cuartos/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteRoom: (id: number) => request<void>(`/cuartos/${id}`, { method: 'DELETE' }),
  roomParameters: (id: number) => request<ApiRoomParameter[]>(`/cuartos/${id}/parametros`),
  saveRoomParameters: (id: number, data: ApiRoomParameter[]) => request<ApiRoomParameter[]>(`/cuartos/${id}/parametros`, { method: 'PUT', body: JSON.stringify(data) }),
  devices: () => request<unknown>('/dispositivos'),
  device: (id: number) => request<unknown>(`/dispositivos/${id}`),
  createDevice: (data: Record<string, unknown>) => request<unknown>('/dispositivos', { method: 'POST', body: JSON.stringify(data) }),
  updateDevice: (id: number, data: Record<string, unknown>) => request<unknown>(`/dispositivos/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteDevice: (id: number) => request<void>(`/dispositivos/${id}`, { method: 'DELETE' }),
  regenerateDeviceKey: (id: number) => request<{ device_id: number; api_key: string }>(`/dispositivos/${id}/llave`, { method: 'POST' }),
  cards: () => request<unknown>('/tarjetas'),
  addCard: (personId: number, data: Omit<Record<string, unknown>, 'user_id'>) => request<unknown>(`/personas/${personId}/tarjetas`, { method: 'POST', body: JSON.stringify({ ...data, user_id: personId }) }),
  permissions: () => request<unknown>('/permisos'),
  createPermission: (data: Record<string, unknown>) => request<unknown>('/permisos', { method: 'POST', body: JSON.stringify(data) }),
  updatePermission: (id: number, data: Record<string, unknown>) => request<unknown>(`/permisos/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  // IoT Hardware & Access Device Endpoints
  employees: () => request<Array<{ id: number; firstName: string; lastName: string; department: string; cleanroom_id?: number | null; isActive: boolean }>>('/employees/'),
  createEmployee: (data: { firstName: string; lastName: string; department: string; cleanroom_id?: number | null; isActive?: boolean }) => request<{ id: number; firstName: string; lastName: string; department: string; cleanroom_id?: number | null; isActive: boolean }>('/employees/', { method: 'POST', body: JSON.stringify(data) }),
  updateEmployee: (id: number, data: Partial<{ firstName: string; lastName: string; department: string; cleanroom_id?: number | null; isActive: boolean }>) =>
    request<{ id: number; firstName: string; lastName: string; department: string; cleanroom_id?: number | null; isActive: boolean }>(`/employees/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteEmployee: (id: number) => request<void>(`/employees/${id}`, { method: 'DELETE' }),
  rfidTags: () => request<Array<{ uid: string; isActive: boolean; assigned_date: string; employee_id: number | null }>>('/rfid-tags/'),
  createRfidTag: (data: { uid: string; employee_id?: number | null; isActive?: boolean }) => request('/rfid-tags/', { method: 'POST', body: JSON.stringify(data) }),
  lastScannedCard: () => request<{ uid: string | null; door_id: string | null; scanned_at: string | null; authorized: boolean | null; reason: string | null; person_name: string | null }>('/rfid-tags/last-scanned'),
  doorPermissions: (doorId?: string) => request<Array<{ id: number; rfid_uid: string; door_id: string; is_active: boolean; created_at: string; employee_id?: number | null; employee_name?: string | null; department?: string | null }>>(`/permissions/${doorId ? `?door_id=${doorId}` : ''}`),
  createDoorPermission: (data: { rfid_uid: string; door_id: string; is_active?: boolean; employee_id?: number | null }) => request('/permissions/', { method: 'POST', body: JSON.stringify(data) }),
  deleteDoorPermission: (id: number) => request<void>(`/permissions/${id}`, { method: 'DELETE' }),
  facialVerify: (data: { image_base64: string; door_id: string; cleanroom_id?: number }) =>
    request<{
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
    }>('/facial/verify', { method: 'POST', body: JSON.stringify(data) }),
  simulateFacialAccess: (data: { door_id?: string; mode?: 'grant' | 'deny'; employee_id?: number }) =>
    request<{
      authorized: boolean
      reason: string
      employee_id?: number
      employee_name?: string
      department?: string
      door_id: string
    }>('/facial/simulate', { method: 'POST', body: JSON.stringify(data) }),
  facialEnroll: (data: { employee_id: number; image_base64: string; sample_type?: 'full_face' | 'masked_cleanroom' | 'eyes_only'; notes?: string }) =>
    request<{ success: boolean; biometric_id: number; employee_id: number; sample_type: string; is_masked: boolean; detection_confidence: number; message: string }>('/facial/enroll', { method: 'POST', body: JSON.stringify(data) }),
  facialBiometricsSummary: () =>
    request<{ total_profiles: number; employees: Array<{ employee_id: number; total: number; full_face: number; masked: number }> }>('/facial/biometrics'),
  facialBiometrics: (employeeId: number) => request<Array<{ id: number; employee_id: number; sample_type: string; is_masked: boolean; is_active: boolean; created_at: string; notes?: string | null }>>(`/facial/biometrics/${employeeId}`),
  deleteFacialBiometric: (id: number) => request<void>(`/facial/biometrics/${id}`, { method: 'DELETE' }),
  accessLogs: (limit = 100) => request<Array<{ id: number; rfid_uid: string; render_id: string; access_status: string; created_at: string }>>(`/access-logs/?limit=${limit}`),
  accesses: (params = '') => request<ApiAccessEvent[]>(`/accesos${params}`),
  commands: () => request<ApiCommand[]>('/comandos'),
  sendCommand: (data: SendCommandPayload) => request<ApiCommand>('/comandos', { method: 'POST', body: JSON.stringify(data) }),
  simulateAccess: (data: SimulateAccessPayload) => request<SimulateAccessResponse>('/iot/simular-acceso', { method: 'POST', body: JSON.stringify(data) }),
  addReading: (data: AddReadingPayload) => request<{ accepted: number; readings: unknown[] }>('/monitoreo/lecturas', { method: 'POST', body: JSON.stringify(data) }),
  monitoringHistory: (params = '') => request<ApiSensorReading[]>(`/monitoreo/historico${params}`),
  notices: (params = '') => request<ApiMonitoringAlert[]>(`/avisos${params}`),
  acknowledgeNotice: (id: number) => request<unknown>(`/avisos/${id}/acknowledge`, { method: 'PATCH' }),
  agent: {
    decisions: (params = '') => request<AgentDecision[] | { items?: AgentDecision[] }>(`/agente/decisiones${params}`),
    conversations: () => request<AgentConversation[]>('/agente/conversaciones'),
    conversation: (id: number) => request<AgentConversation>(`/agente/conversaciones/${id}`),
    chat: (data: { message: string; conversation_id?: number; cleanroom_id?: number }) =>
      request<AgentChatResponse>('/agente/chat', { method: 'POST', body: JSON.stringify(data) }),
    confirmMessage: (id: number, action: 'CONFIRM' | 'CANCEL') =>
      request<AgentConfirmResponse>(`/agente/mensajes/${id}/confirmar`, { method: 'POST', body: JSON.stringify({ action }) }),
    reports: () => request<AgentReport[]>('/agente/reportes'),
    createReport: (data?: { title?: string; cleanroom_id?: number | null }) =>
      request<AgentReport>('/agente/reportes', { method: 'POST', body: JSON.stringify(data ?? {}) }),
    exportReport: async (id: number, format: 'json' | 'md' | 'csv') => {
      const response = await requestRaw(`/agente/reportes/${id}/export?format=${format}`)
      const content = await response.text()
      const contentType = response.headers.get('content-type') ?? (
        format === 'json' ? 'application/json' : format === 'csv' ? 'text/csv' : 'text/markdown'
      )
      const ext = format === 'md' ? 'md' : format
      return { content, contentType, filename: `reporte-cleanspace-${id}.${ext}` }
    },
    espClawStatus: () => request<EspClawStatus>('/agente/esp-claw/estado'),
    espClawSync: () => request<EspClawSyncResponse>('/agente/esp-claw/sincronizar', { method: 'POST' }),
    espClawChat: (data: { message: string; session?: string }) =>
      request<{ session: string; sent: boolean; response: unknown }>('/agente/esp-claw/chat', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
  analytics: {
    anomalies: (params = '') => request<unknown>(`/analitica/anomalias${params}`),
    indicators: (params = '') => request<unknown>(`/analitica/indicadores${params}`),
    series: (params = '') => request<unknown>(`/analitica/series${params}`),
    accessPatterns: (params = '') => request<AccessPatternCluster[]>(`/analitica/patrones-acceso${params}`),
    metrics: (params = '') => request<ModelResultItem[]>(`/analitica/modelo/metricas${params}`),
    correlation: (cleanroomId?: number) =>
      request<CorrelationResponse>(`/analitica/correlacion${cleanroomId ? `?cleanroom_id=${cleanroomId}` : ''}`),
    runEtl: (params = '') =>
      request<AnalyticsEtlResult>(`/analitica/etl/ejecutar${params}`, { method: 'POST' }),
    trainModel: (runId: number) => request<ModelResultItem>(`/analitica/modelo/entrenar?run_id=${runId}`, { method: 'POST' }),
  },
  adminSummary: (params = '') => request<AdminSummary>(`/dashboard/admin/summary${params}`),
  supervisorRoomSummary: (roomId: number, params = '') =>
    request<AdminSummary>(`/dashboard/supervisor/cuartos/${roomId}/summary${params}`),
  supervisorSummary: (params = '') => request<SupervisorSummary>(`/dashboard/supervisor/summary${params}`),
}
