'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { LiveApiList, PendingIntegration, liveLoaders } from '@/components/live-api-list'
import { RoomManagement } from '@/components/room-management'
import { AdminParameterManagement } from '@/components/admin-parameter-management'
import { AccessPermissionManagement } from '@/components/access-management'
import { AlertsManagement } from '@/components/alerts-management'
import { DeviceManagement } from '@/components/device-management'
import { FacialEnrollment } from '@/components/facial-enrollment'
import { PeopleManagement } from '@/components/people-management'
import { SupervisorDashboard } from '@/components/supervisor-dashboard'
import { SupervisorMonitoring } from '@/components/supervisor-monitoring'
import { SupervisorReadingHistory } from '@/components/supervisor-reading-history'
import { AdminDashboard } from '@/components/admin-dashboard'
import { AccessZoneMonitor } from '@/components/access-zone-monitor'
import { EcbdAnalytics } from '@/components/ecbd-analytics'
import { AgentDrawer } from '@/components/agent-drawer'
import { api, clearSession, getCurrentUserFromToken } from '@/lib/api'
import { LiveDeviceForm, LivePersonForm } from '@/components/live-admin-forms'
import { ADMIN_NAV_GROUPS, routeMatchesNavigation } from '@/lib/admin-navigation.mjs'
import {
  Activity,
  Bell,
  Bot,
  Building2,
  ClipboardList,
  DoorOpen,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  ScanFace,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  TabletSmartphone,
  Users,
  X,
} from 'lucide-react'

const adminIconMap: Record<string, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  rooms: Building2,
  devices: TabletSmartphone,
  people: Users,
  permissions: ShieldCheck,
  facial: ScanFace,
  parameters: SlidersHorizontal,
  analytics: Gauge,
}
const adminSections = ADMIN_NAV_GROUPS.map((group) => ({
  label: group.label,
  items: group.items.map((item) => ({ ...item, icon: adminIconMap[item.icon] })),
}))
const adminItems = adminSections.flatMap((section) => section.items)
const supervisorSections = [
  {
    label: 'Inicio',
    items: [{ href: '/supervisor/dashboard', label: 'Resumen', icon: LayoutDashboard }],
  },
  {
    label: 'Control físico',
    items: [
      { href: '/supervisor/accesos', label: 'Accesos y esclusas', icon: DoorOpen },
      { href: '/supervisor/personas', label: 'Personas y altas', icon: Users },
      { href: '/supervisor/reconocimiento-facial', label: 'Reconocimiento facial', icon: ScanFace },
    ],
  },
  {
    label: 'Monitoreo y datos',
    items: [
      { href: '/supervisor/monitoreo', label: 'Monitoreo', icon: Activity },
      { href: '/supervisor/monitoreo/historico', label: 'Histórico', icon: ClipboardList },
      { href: '/supervisor/avisos', label: 'Avisos', icon: Bell },
      { href: '/supervisor/analisis', label: 'Análisis', icon: Gauge },
    ],
  },
]
const supervisorItems = supervisorSections.flatMap((section) => section.items)

type PortalNavItem = { href: string; label: string; icon: typeof LayoutDashboard }

function PortalNavigation({ role, items, pathname, onNavigate }: {
  role: 'admin' | 'supervisor'
  items: PortalNavItem[]
  pathname: string
  onNavigate?: () => void
}) {
  const renderItem = ({ href, label, icon: Icon }: PortalNavItem) => {
    const active = role === 'admin' ? routeMatchesNavigation(pathname, href) : pathname === href || pathname.startsWith(`${href}/`)
    return <Link key={href} href={href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
      className={`group relative flex items-center gap-3 rounded-xl px-3 transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${role === 'supervisor'
        ? `py-2.5 text-sm font-medium ${active ? 'bg-[#1c4b56] text-white' : 'text-slate-400 hover:bg-white/5 hover:text-white'}`
        : `min-h-11 text-sm ${active ? 'bg-[#1c4b56] font-semibold text-white shadow-[inset_3px_0_0_#5eead4]' : 'font-medium text-slate-400 hover:translate-x-0.5 hover:bg-white/[0.06] hover:text-white'}`
      }`}>
      <Icon aria-hidden="true" className={`size-[18px] shrink-0 ${role === 'supervisor' ? '' : active ? 'text-[#5eead4]' : 'text-slate-500 group-hover:text-slate-300'}`} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Link>
  }

  const sections = role === 'admin' ? adminSections : supervisorSections
  return <nav aria-label={role === 'admin' ? 'Navegación de administración' : 'Navegación de supervisión'} className="mt-6 flex flex-col gap-5">
    {sections.map((section) => <div key={section.label}>
      <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.17em] text-slate-400">{section.label}</p>
      <div className="flex flex-col gap-1">{section.items.map(renderItem)}</div>
    </div>)}
  </nav>
}

const THEME_STORAGE_KEY = 'cleanspace_theme'

type UserSummary = { name: string; role: string; initials: string }

function normalizeRole(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (Array.isArray(value)) {
    const resolved = value.map((entry) => normalizeRole(entry)).find(Boolean)
    return resolved ?? null
  }
  if (value && typeof value === 'object') {
    const nested = value as Record<string, unknown>
    return normalizeRole(nested.name ?? nested.label ?? nested.title ?? nested.role ?? nested.value) ?? null
  }
  return null
}

function readUserName(rawUser: Record<string, unknown> | null | undefined) {
  const candidate = rawUser && typeof rawUser === 'object' ? rawUser : null
  const nestedUser =
    candidate && 'user' in candidate && candidate.user && typeof candidate.user === 'object'
      ? (candidate.user as Record<string, unknown>)
      : null
  const nestedData =
    candidate && 'data' in candidate && candidate.data && typeof candidate.data === 'object'
      ? (candidate.data as Record<string, unknown>)
      : null
  const userRecord = nestedUser ?? nestedData ?? candidate

  const directName =
    typeof userRecord?.name === 'string'
      ? userRecord.name
      : typeof userRecord?.full_name === 'string'
        ? userRecord.full_name
        : typeof userRecord?.fullName === 'string'
          ? userRecord.fullName
          : typeof userRecord?.nombre === 'string'
            ? userRecord.nombre
            : null

  if (directName && directName.trim()) return directName.trim()

  const firstName = typeof userRecord?.first_name === 'string' ? userRecord.first_name : null
  const lastName = typeof userRecord?.last_name === 'string' ? userRecord.last_name : null
  if (firstName || lastName) return [firstName, lastName].filter(Boolean).join(' ').trim()

  const email = typeof userRecord?.email === 'string' ? userRecord.email : null
  if (email) {
    const localPart = email.split('@')[0]?.replace(/[._-]+/g, ' ').trim()
    if (localPart) return localPart
  }

  return 'Usuario'
}

function buildUserSummary(rawUser: Record<string, unknown> | null | undefined, fallbackRole: 'admin' | 'supervisor'): UserSummary {
  const name = readUserName(rawUser)
  const normalizedRole = normalizeRole(rawUser?.role) ?? (fallbackRole === 'admin' ? 'Administrador' : 'Supervisor')
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((segment) => segment[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'U'

  return { name, role: normalizedRole, initials }
}

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-3">
      <div className="flex size-10 items-center justify-center overflow-hidden rounded-xl bg-[#dff8f5]">
        <img src="/custodia-logo.png" alt="CleanSpace" className="size-full object-cover" />
      </div>
      <div>
        <div className="font-serif text-[19px] font-semibold tracking-[-0.03em] text-white">CleanSpace</div>
        <div className="text-[9px] font-semibold uppercase tracking-[0.24em] text-slate-400">operación crítica</div>
      </div>
    </Link>
  )
}

function Content({ path }: { path: string }) {
  const normalizedPath = path.replace('/supervisor', '').replace('/admin', '')
  if (path === '/admin/dashboard') {
    return <AdminDashboard />
  }
  if (path === '/admin/analisis') return <EcbdAnalytics variant="admin" />
  if (path === '/supervisor/analisis' || path === '/analisis') return <EcbdAnalytics variant="supervisor" />
  if (path === '/supervisor/dashboard') return <SupervisorDashboard />
  if (normalizedPath === '/dashboard') {
    return (
      <PendingIntegration
        title="Ruta no disponible"
        description="Usa /admin/dashboard o /supervisor/dashboard."
      />
    )
  }
  if (path.startsWith('/admin/cuartos')) return <RoomManagement />
  if (path === '/admin/dispositivos/nuevo') return <LiveDeviceForm />
  if (path === '/admin/dispositivos') return <DeviceManagement />
  if (path === '/admin/personas/nueva') return <LivePersonForm portalRole="admin" />
  if (path === '/supervisor/personas/nueva') return <LivePersonForm portalRole="supervisor" />
  if (path.startsWith('/admin/personas/') && path.endsWith('/permisos')) {
    return <AccessPermissionManagement personId={Number(path.split('/')[3])} portalRole="admin" />
  }
  if (path.startsWith('/supervisor/personas/') && path.endsWith('/permisos')) {
    return <AccessPermissionManagement personId={Number(path.split('/')[3])} portalRole="supervisor" />
  }
  if (path === '/admin/permisos') return <AccessPermissionManagement portalRole="admin" />
  if (path === '/admin/reconocimiento-facial') {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Administración · Biometría y Visión</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-foreground">Reconocimiento facial</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Registra plantillas faciales y perioculares (con o sin cubrebocas) y realiza pruebas de verificación en vivo contra las esclusas.
          </p>
        </header>
        <FacialEnrollment allowEnroll={true} portalRole="admin" />
      </div>
    )
  }
  if (path === '/supervisor/reconocimiento-facial') {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Supervisión · Biometría de Cuarto Limpio</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-foreground">Reconocimiento facial</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Registra rostros para el personal de tus cuartos limpios asignados (con o sin cubrebocas) y valida identidad en vivo en las puertas.
          </p>
        </header>
        <FacialEnrollment allowEnroll={true} initialTab="enroll" portalRole="supervisor" />
      </div>
    )
  }
  if (path === '/admin/personas') return <PeopleManagement portalRole="admin" />
  if (path === '/supervisor/personas') return <PeopleManagement portalRole="supervisor" />
  if (path === '/admin/monitoreo/parametros') return <AdminParameterManagement />
  if (path === '/monitoreo/parametros') return <RoomManagement />
  if (path === '/accesos' || path === '/supervisor/accesos') return <AccessZoneMonitor portalRole="supervisor" />
  if (path === '/supervisor/monitoreo') return <SupervisorMonitoring />
  if (path === '/monitoreo') {
    return (
      <LiveApiList
        title="Monitoreo ambiental"
        eyebrow="Supervisión"
        description="Lecturas e histórico ambiental de los cuartos supervisados."
        loader={liveLoaders.monitoring}
      />
    )
  }
  if (path === '/supervisor/monitoreo/historico') return <SupervisorReadingHistory />
  if (path === '/monitoreo/historico') {
    return (
      <LiveApiList
        title="Histórico"
        eyebrow="Supervisión"
        description="Consulta el historial de lecturas ambientales."
        loader={liveLoaders.monitoring}
      />
    )
  }
  if (path === '/avisos' || path === '/supervisor/avisos') return <AlertsManagement />
  return <EcbdAnalytics />
}


export default function CleanSpacePortal({ role = 'admin' }: { role?: 'admin' | 'supervisor' }) {
  const pathname = usePathname()
  const router = useRouter()
  const items = role === 'admin' ? adminItems : supervisorItems
  const [user, setUser] = useState<UserSummary>(() => buildUserSummary(null, role))
  const [isDark, setIsDark] = useState(false)
  const [agentOpen, setAgentOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
      const darkPreferred = saved === 'dark'
      setIsDark(darkPreferred)
      document.documentElement.classList.toggle('dark', darkPreferred)
    } catch {
      setIsDark(false)
    }
  }, [])

  const toggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev
      document.documentElement.classList.toggle('dark', next)
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next ? 'dark' : 'light')
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  useEffect(() => {
    let active = true

    const applyResolvedUser = (rawUser: Record<string, unknown> | null | undefined) => {
      setUser(buildUserSummary(rawUser, role))
    }

    const loadUser = async () => {
      try {
        const response = await api.me()
        if (!active) return
        applyResolvedUser(response as Record<string, unknown>)
      } catch {
        if (!active) return
        applyResolvedUser(getCurrentUserFromToken())
      }
    }

    void loadUser()
    return () => {
      active = false
    }
  }, [role, router])

  useEffect(() => {
    setMobileMenuOpen(false)
    window.scrollTo(0, 0)
  }, [pathname])

  const handleLogout = async () => {
    try {
      await api.logout()
    } catch {
      // limpiamos sesión local aunque la API falle
    }
    clearSession()
    router.push('/login')
  }

  return (
    <div className={`min-h-screen transition-colors ${role === 'admin' ? 'admin-console bg-background text-foreground' : 'bg-[#f6f9f9] text-[#163542] dark:bg-[#0b141a] dark:text-[#e6f0f2]'}`}>
      <a href="#contenido-principal" className="sr-only z-[60] rounded-lg bg-white px-4 py-3 font-semibold text-[#17313b] focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:outline-2 focus:outline-offset-2 focus:outline-[#067069]">
        Saltar al contenido
      </a>
      <aside aria-label="Barra lateral" className={`sidebar-scrollbar fixed inset-y-0 left-0 z-20 hidden min-h-0 flex-col overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-5 dark:bg-[#09151c] lg:flex ${role === 'admin' ? 'w-[280px] border-r border-white/[0.06] bg-[#102c3a]' : 'w-[252px] bg-[#102c3a]'}`}>
        <div className="px-3">
          <Logo />
        </div>
        <p className="mt-8 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
          {role === 'admin' ? 'Administración' : 'Supervisión'}
        </p>
        <PortalNavigation role={role} items={items} pathname={pathname} />
        <div className="mt-auto shrink-0 pt-4">
          <div className={`rounded-2xl border border-white/10 p-3 ${role === 'admin' ? 'bg-white/[0.04] sm:p-3.5' : 'bg-white/5'}`}>
            <div className="flex items-center gap-3">
              <div className="flex size-9 items-center justify-center rounded-full bg-[#d8efed] text-xs font-bold text-[#067069]">
                {user.initials}
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">{user.name}</p>
                <p className="truncate text-[10px] text-slate-400">{user.role}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="mt-4 flex items-center gap-2 text-xs text-slate-400 hover:text-white"
            >
              <LogOut className="size-3.5" /> Cerrar sesión
            </button>
          </div>
        </div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex min-h-0 lg:hidden">
          <button
            type="button"
            aria-label="Cerrar menú"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-[#102c3a]/50"
          />
          <aside aria-label="Menú de navegación" className={`sidebar-scrollbar relative z-10 flex h-dvh min-h-0 flex-col overflow-x-hidden overflow-y-auto overscroll-contain bg-[#102c3a] px-4 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] dark:bg-[#09151c] ${role === 'admin' ? 'w-[min(20rem,88vw)]' : 'w-[min(16rem,88vw)]'}`}>
            <div className="flex items-center justify-between px-2">
              <Logo />
              <button
                type="button"
                aria-label="Cerrar navegación"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <PortalNavigation role={role} items={items} pathname={pathname} onNavigate={() => setMobileMenuOpen(false)} />
            <button
              type="button"
              onClick={handleLogout}
              className="mt-auto flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs text-slate-400 hover:text-white"
            >
              <LogOut className="size-3.5" /> Cerrar sesión
            </button>
          </aside>
        </div>
      )}

      <div className={`min-w-0 ${role === 'admin' ? 'lg:pl-[280px]' : 'lg:pl-[252px]'}`}>
        <header className={`sticky top-0 z-30 flex h-[72px] items-center justify-between border-b bg-white px-5 sm:px-8 dark:bg-[#101e26] ${role === 'admin' ? 'border-border shadow-[0_6px_24px_rgba(16,44,58,0.035)]' : 'border-[#e5edf0] shadow-[0_4px_18px_rgba(18,49,66,0.04)] dark:border-[#1e3340]'}`}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Abrir menú"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-xl border border-[#dce8eb] p-2 text-[#29434e] lg:hidden dark:border-[#233a47] dark:text-[#e6f0f2]"
            >
              <Menu className="size-4" />
            </button>
            <div><p className="text-xs text-[#5a6f78] dark:text-[#94adb8]">CleanSpace / {role === 'admin' ? 'Administrador' : 'Supervisor'}</p><h2 className="text-sm font-semibold text-[#29434e] dark:text-[#e6f0f2]">{role === 'admin' ? items.find((item) => routeMatchesNavigation(pathname, item.href))?.label ?? 'Resumen' : items.find((item) => item.href === pathname)?.label ?? 'Resumen'}</h2></div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
            {role === 'supervisor' && <span className="hidden items-center gap-2 text-xs text-emerald-700 sm:flex dark:text-emerald-300"><span className="size-2 rounded-full bg-emerald-500" />Sistema conectado</span>}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              title={isDark ? 'Modo claro' : 'Modo oscuro'}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#dce8eb] bg-[#f7fbfa] px-3 py-2 text-xs font-semibold text-[#29434e] transition hover:bg-[#eff8f7] dark:border-[#233a47] dark:bg-[#13222b] dark:text-[#e6f0f2] dark:hover:bg-[#182b36]"
            >
              {isDark ? <Sun className="size-3.5 text-yellow-400" /> : <Moon className="size-3.5 text-[#067069]" />}
              <span className="hidden sm:inline">{isDark ? 'Modo Claro' : 'Modo Oscuro'}</span>
            </button>

            <button
              type="button"
              onClick={() => setAgentOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#067069] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#055a55]"
            >
              <Bot className="size-3.5" />
              <span>Agente IA</span>
            </button>

            {role === 'supervisor' && <Link
              href="/supervisor/avisos"
              aria-label="Ver avisos"
              className="rounded-xl p-1.5 text-[#607b85] transition hover:bg-[#f4f9f8] dark:text-[#94adb8] dark:hover:bg-[#182b36]"
            >
              <Bell className="size-5" />
            </Link>}

            <div className="flex size-8 items-center justify-center rounded-full bg-[#d8efed] text-[10px] font-bold text-[#067069] dark:bg-[#13313b] dark:text-[#5eead4]">
              {user.initials}
            </div>
          </div>
        </header>

        <main id="contenido-principal" tabIndex={-1} className={`mx-auto outline-none p-5 sm:p-8 ${role === 'admin' ? 'max-w-[1520px] lg:p-9' : 'max-w-[1440px]'}`}>
          <Content path={pathname} />
        </main>
      </div>

      <AgentDrawer open={agentOpen} onClose={() => setAgentOpen(false)} />
    </div>
  )
}
