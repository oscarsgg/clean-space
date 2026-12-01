const ADMIN = 'ADMINISTRADOR'
const SUPERVISOR = 'SUPERVISOR'
const OPERADOR = 'PERSONAL_AUTORIZADO'

export function requiredRoles(pathname) {
  if (pathname === '/analisis' || pathname === '/supervisor/analisis') return [ADMIN, SUPERVISOR]
  if (pathname === '/monitoreo/parametros') return [ADMIN]
  if (pathname === '/monitoreo' || pathname.startsWith('/monitoreo/') || pathname === '/avisos' || pathname === '/accesos') return [ADMIN, SUPERVISOR]
  if (pathname === '/app/admin' || pathname.startsWith('/app/admin/')) return [ADMIN]
  if (pathname === '/app/supervisor' || pathname.startsWith('/app/supervisor/')) return [ADMIN, SUPERVISOR]
  if (pathname === '/app/operador' || pathname.startsWith('/app/operador/')) return [OPERADOR, SUPERVISOR, ADMIN]
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return [ADMIN]
  if (pathname === '/supervisor' || pathname.startsWith('/supervisor/')) return [ADMIN, SUPERVISOR]
  return null
}

export function isForbidden(pathname, roles) {
  const required = requiredRoles(pathname)
  if (required === null) return false
  if (required.length === 0) return true
  const normalized = roles.map((role) => String(role).toUpperCase())
  return !required.some((role) => normalized.includes(role))
}
