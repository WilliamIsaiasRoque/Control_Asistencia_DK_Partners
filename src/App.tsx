import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Check,
  CheckCircle2,
  ExternalLink,
  Clock3,
  Calculator,
  Eye,
  EyeOff,
  History as HistoryIcon,
  LogOut,
  LocateFixed,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react'
import {
  isSupabaseConfigured,
  supabase,
  type AttendanceRecord,
  type Profile,
  type SyncLog,
} from './lib/supabase'

type Notice = { tone: 'success' | 'error' | 'info'; text: string }
type LocationSite = {
  id: string
  code: string
  name: string
  latitude: number | null
  longitude: number | null
  radius_m: number
  max_accuracy_m: number
  is_active: boolean
  is_visible: boolean
  updated_at: string | null
}

const PERU_ZONE = 'America/Lima'
const GOOGLE_SHEETS_URL = 'https://docs.google.com/spreadsheets/d/1qtxU2ZZEraO4h07jq0SD3mXlUhCMcltmuIhxw7sOetE/edit'

function localDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PERU_ZONE }).format(date)
}

function formatDate(date: Date, options: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat('es-PE', { timeZone: PERU_ZONE, ...options }).format(date)
}

function formatTime(value: string | null | undefined) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: PERU_ZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
}

function peruMinuteIndex(value: string | Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: PERU_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(typeof value === 'string' ? new Date(value) : value)
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0)
  return Math.floor(Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute')) / 60000)
}

function elapsedWholeMinutes(start: string | Date, end: string | Date) {
  return Math.max(0, peruMinuteIndex(end) - peruMinuteIndex(start))
}

function timeInputValue(value: string | null | undefined) {
  if (!value) return ''
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: PERU_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value))
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00'
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00'
  return `${hour}:${minute}`
}

function peruTimestamp(date: string, time: string) {
  return time ? new Date(`${date}T${time}:00-05:00`).toISOString() : null
}

function getErrorDetail(error: unknown) {
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message
  if (!error || typeof error !== 'object') return 'Error desconocido.'
  const value = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
  const detail = [value.message, value.details, value.hint]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' · ')
  if (detail) {
    if (value.code === 'PGRST202' || value.code === '42883') {
      return `${detail} Puede faltar aplicar en Supabase la migración que habilita esta función.`
    }
    return value.code ? `${value.code}: ${detail}` : detail
  }
  return typeof value.code === 'string' ? value.code : 'Error desconocido.'
}

function workedTime(record?: AttendanceRecord | null) {
  if (!record?.check_in_at) return '0 h 00 min'
  const end = record.check_out_at ?? new Date()
  const minutes = elapsedWholeMinutes(record.check_in_at, end)
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
}

function attendanceMinutes(record: AttendanceRecord, now = new Date()) {
  if (!record.check_in_at) return null
  if (!record.check_out_at && record.work_date !== localDateKey(now)) return null
  const end = record.check_out_at ?? now
  return elapsedWholeMinutes(record.check_in_at, end)
}

function formatDuration(minutes: number) {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
}

function changeMonth(month: string, amount: number) {
  const [year, monthNumber] = month.split('-').map(Number)
  const date = new Date(year, monthNumber - 1 + amount, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function StatusPill({ record }: { record?: AttendanceRecord | null }) {
  if (!record?.check_in_at) return <span className="status-pill status-idle">Sin marcar</span>
  if (!record.check_out_at) return <span className="status-pill status-active"><span className="pulse-dot" /> En jornada</span>
  return <span className="status-pill status-done"><Check size={13} /> Completa</span>
}

function App() {
  const [sessionLoading, setSessionLoading] = useState(true)
  const [session, setSession] = useState<any>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberSession, setRememberSession] = useState(() => localStorage.getItem('dk_remember_session') !== 'false')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordChangeOpen, setPasswordChangeOpen] = useState(false)
  const [passwordSetup, setPasswordSetup] = useState(() => {
    const params = new URLSearchParams(window.location.hash.slice(1))
    return params.get('type') === 'invite' || params.get('type') === 'recovery'
  })
  const [authLinkError] = useState(() => {
    const params = new URLSearchParams(window.location.hash.slice(1))
    if (params.get('error_code') === 'otp_expired') return 'La invitación venció. Pídele al administrador que te envíe una nueva.'
    if (params.get('error')) return 'El enlace de acceso no es válido o ya venció. Pídele al administrador que te envíe uno nuevo.'
    return ''
  })
  const [busy, setBusy] = useState(false)
  const [todayRecords, setTodayRecords] = useState<AttendanceRecord[]>([])
  const [history, setHistory] = useState<AttendanceRecord[]>([])
  const [ownHistory, setOwnHistory] = useState<AttendanceRecord[]>([])
  const [syncLogs, setSyncLogs] = useState<SyncLog[]>([])
  const [scanDialog, setScanDialog] = useState<'confirm' | 'success' | null>(null)
  const [scanEvent, setScanEvent] = useState<'Entrada' | 'Salida'>('Entrada')
  const [resyncFrom, setResyncFrom] = useState(localDateKey())
  const [resyncTo, setResyncTo] = useState(localDateKey())
  const [adminSection, setAdminSection] = useState<'attendance' | 'correction' | 'history' | 'location' | 'payroll'>('attendance')
  const [lastMarked, setLastMarked] = useState<AttendanceRecord | null>(null)
  const [clock, setClock] = useState(new Date())

  useEffect(() => {
    // QR marking is retired; remove old QR query parameters without processing them.
    const url = new URL(window.location.href)
    if (url.searchParams.has('qr')) {
      url.searchParams.delete('qr')
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [])

  const loadProfile = useCallback(async (userId: string) => {
    if (!supabase) return
    const { data, error } = await supabase.from('profiles').select('id,full_name,role,is_active').eq('id', userId).maybeSingle()
    if (error) throw error
    setProfile(data as Profile | null)
  }, [])

  const loadData = useCallback(async (currentProfile: Profile) => {
    if (!supabase) return
    const today = localDateKey()
    if (currentProfile.role === 'admin') {
      const [records, sync, profiles, ownRecent] = await Promise.all([
        supabase.from('attendance_records').select('*,worker:profiles!attendance_records_worker_id_fkey(full_name)').eq('work_date', today).order('check_in_at', { ascending: true }),
        supabase.from('sync_log').select('attendance_id,status,error,intentos,updated_at').order('updated_at', { ascending: false }).limit(30),
        supabase.from('profiles').select('id,full_name,role,is_active').eq('role', 'worker').eq('is_active', true).order('full_name'),
        supabase.from('attendance_records').select('*').eq('worker_id', currentProfile.id).order('work_date', { ascending: false }).limit(7),
      ])
      if (records.error) throw records.error
      if (sync.error) throw sync.error
      if (profiles.error) throw profiles.error
      if (ownRecent.error) throw ownRecent.error
      setTodayRecords((records.data ?? []) as AttendanceRecord[])
      setSyncLogs((sync.data ?? []) as SyncLog[])
      setOwnHistory((ownRecent.data ?? []) as AttendanceRecord[])
      setHistory((profiles.data ?? []).map((worker: any) => ({
        id: worker.id,
        worker_id: worker.id,
        work_date: today,
        check_in_at: null,
        check_out_at: null,
        worker: { full_name: worker.full_name },
      })) as AttendanceRecord[])
    } else {
      const [todayRecord, recent] = await Promise.all([
        supabase.from('attendance_records').select('*').eq('worker_id', currentProfile.id).eq('work_date', today).maybeSingle(),
        supabase.from('attendance_records').select('*').eq('worker_id', currentProfile.id).order('work_date', { ascending: false }).limit(7),
      ])
      if (todayRecord.error) throw todayRecord.error
      if (recent.error) throw recent.error
      setTodayRecords(todayRecord.data ? [todayRecord.data as AttendanceRecord] : [])
      setHistory((recent.data ?? []) as AttendanceRecord[])
      setOwnHistory((recent.data ?? []) as AttendanceRecord[])
    }
  }, [])

  useEffect(() => {
    if (!supabase) {
      setSessionLoading(false)
      return
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setSessionLoading(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      setSession(currentSession)
      if (!currentSession) setProfile(null)
      setSessionLoading(false)
    })
    const timer = window.setInterval(() => setClock(new Date()), 30000)
    return () => {
      listener.subscription.unsubscribe()
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    if (!session?.user?.id) return
    let alive = true
    loadProfile(session.user.id)
      .then(() => { if (alive) setNotice(null) })
      .catch((error) => { if (alive) setNotice({ tone: 'error', text: error.message }) })
    return () => { alive = false }
  }, [session, loadProfile])

  useEffect(() => {
    if (!profile?.is_active) return
    loadData(profile).catch((error) => setNotice({ tone: 'error', text: error.message }))
  }, [profile, loadData])

  function openLocationConfirmation() {
    if (!profile || !profile.is_active) return
    const record = todayRecords.find((item) => item.worker_id === profile.id)
    setScanEvent(record?.check_in_at ? 'Salida' : 'Entrada')
    setNotice(null)
    setScanDialog('confirm')
  }

  async function confirmLocationAttendance() {
    if (!supabase || !profile || !profile.is_active) return
    setBusy(true)
    setNotice(null)
    try {
      if (!navigator.geolocation) throw new Error('Este dispositivo no ofrece ubicación en el navegador. Usa un teléfono e inténtalo nuevamente.')
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 20000,
        })
      })
      const { data, error } = await supabase.rpc('record_attendance_with_location', {
        p_latitude: position.coords.latitude,
        p_longitude: position.coords.longitude,
        p_accuracy_m: position.coords.accuracy,
      })
      if (error) throw error
      const result = data as { ok?: boolean; error?: string; reason?: string; event?: string; record?: AttendanceRecord }
      if (!result.ok || !result.record) {
        const publicError = result.reason === 'outside_radius' || result.reason === 'low_accuracy_and_outside_radius'
          ? 'La ubicación detectada está fuera del radio permitido de tus locales autorizados.'
          : result.error || 'No se pudo validar tu ubicación.'
        throw new Error(publicError)
      }
      const record = result.record
      setScanEvent(result.event === 'check_out' ? 'Salida' : 'Entrada')
      setLastMarked(record)
      setScanDialog('success')
      void loadData(profile).catch(() => undefined)
    } catch (error) {
      let message = getErrorDetail(error)
      if (error && typeof error === 'object' && 'code' in error) {
        const code = Number((error as GeolocationPositionError).code)
        if (code === 1) message = 'Permite el acceso a la ubicación para este sitio y vuelve a intentarlo.'
        if (code === 2) message = 'No se pudo obtener la ubicación. Activa el GPS y el Wi-Fi, espera unos segundos e inténtalo otra vez.'
        if (code === 3) message = 'La ubicación tardó demasiado. Acércate a una ventana o inténtalo otra vez.'
      }
      setScanDialog(null)
      setNotice({ tone: 'error', text: message })
    } finally {
      setBusy(false)
    }
  }

  async function signIn(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setNotice(null)
    localStorage.setItem('dk_remember_session', rememberSession ? 'true' : 'false')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setNotice({ tone: 'error', text: 'No se pudo iniciar sesión. Revisa tu correo y contraseña.' })
    setBusy(false)
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    if (newPassword.length < 8) {
      setNotice({ tone: 'error', text: 'La contraseña debe tener al menos 8 caracteres.' })
      return
    }
    if (newPassword !== confirmPassword) {
      setNotice({ tone: 'error', text: 'Las contraseñas no coinciden.' })
      return
    }
    setBusy(true)
    setNotice(null)
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (error) setNotice({ tone: 'error', text: 'No se pudo guardar la contraseña. Revisa tu sesión y vuelve a intentarlo.' })
    else {
      setPasswordSetup(false)
      setPasswordChangeOpen(false)
      setNewPassword('')
      setConfirmPassword('')
      window.history.replaceState({}, '', window.location.pathname)
      setNotice({ tone: 'success', text: passwordChangeOpen ? 'Contraseña actualizada correctamente.' : 'Contraseña configurada. Ya puedes ingresar a tu cuenta.' })
    }
    setBusy(false)
  }

  async function signOut() {
    if (!supabase) return
    await supabase.auth.signOut()
    setTodayRecords([])
    setHistory([])
    setSyncLogs([])
  }


  async function resync() {
    if (!supabase) return
    setBusy(true)
    setNotice(null)
    const { data, error } = await supabase.rpc('queue_attendance_resync', {
      p_from_date: resyncFrom,
      p_to_date: resyncTo,
    })
    if (error) setNotice({ tone: 'error', text: error.message })
    else {
      setNotice({ tone: 'success', text: `${data ?? 0} registro(s) puestos en cola para sincronizar.` })
      if (profile) await loadData(profile)
    }
    setBusy(false)
  }

  if (sessionLoading) return <div className="screen-center"><span className="loader" /> Cargando asistencia…</div>

  if (!isSupabaseConfigured) return <SetupNotice />

  if (session && passwordSetup) return (
    <main className="setup-page">
      <section className="setup-card password-setup-card">
        <img className="setup-brand-logo" src="/dkpartners-blue.svg" alt="DK Partners" />
        <span className="eyebrow">ACTIVA TU CUENTA</span>
        <h1>Define tu contraseña</h1>
        <p>Elige una contraseña para ingresar al control de asistencia.</p>
        <form onSubmit={savePassword} className="form-stack">
          <label>Nueva contraseña<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label>
          <label>Confirma la contraseña<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label>
          {notice && <Notice notice={notice} />}
          <button className="button button-primary button-wide" disabled={busy}>{busy ? 'Guardando…' : 'Guardar contraseña'}</button>
        </form>
      </section>
    </main>
  )

  if (!session) return (
    <main className="login-shell">
      <div className="login-visual">
        <div className="brand"><img className="brand-logo" src="/dkpartners-white.svg" alt="DK Partners" /></div>
        <div className="login-message">
          <span className="eyebrow">CONTROL DE ASISTENCIA</span>
          <h1>Tu jornada,<br /><em>en orden.</em></h1>
          <p>Un registro claro para empezar y cerrar cada día de trabajo.</p>
        </div>
        <div className="visual-footer"><span>ASISTENCIA · NOVIEMBRE 2026</span><span>01 — 30</span></div>
        <div className="visual-orbit orbit-one" /><div className="visual-orbit orbit-two" />
      </div>
      <section className="login-panel">
        <div className="login-mobile-brand"><img className="brand-logo" src="/dkpartners-blue.svg" alt="DK Partners" /></div>
        <div className="login-form-wrap">
          <span className="eyebrow">PORTAL DEL EQUIPO</span>
          <h2>Bienvenido</h2>
          <p className="muted">Ingresa con el correo y contraseña de tu cuenta.</p>
          {authLinkError && <div className="inline-notice notice-error"><span><X size={17} /></span><span>{authLinkError}</span></div>}
          <form onSubmit={signIn} className="form-stack">
            <label>Correo electrónico<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nombre@dkpartners.com" autoComplete="username" required /></label>
            <label>Contraseña<div className="password-input-wrap"><input type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Tu contraseña" autoComplete="current-password" required /><button className="password-visibility" type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
            <label className="remember-option"><input type="checkbox" checked={rememberSession} onChange={(event) => setRememberSession(event.target.checked)} /><span>Mantener sesión iniciada</span></label>
            {notice && <Notice notice={notice} />}
            <button className="button button-primary button-wide" disabled={busy}>{busy ? 'Ingresando…' : 'Ingresar'} <ArrowRight size={17} /></button>
            <p className="auth-help-note">¿Olvidaste tu contraseña? Pídele al administrador que te asigne una temporal.</p>
          </form>
          <p className="login-footnote"><ShieldCheck size={15} /> Acceso privado para el equipo DK Partners</p>
        </div>
        <div className="login-panel-footer">¿Necesitas acceso? Pídele una cuenta al administrador.</div>
      </section>
    </main>
  )

  if (!profile) return <div className="screen-center"><span className="loader" /> Preparando tu cuenta…</div>
  if (!profile.is_active) return <main className="screen-center"><div className="empty-state"><ShieldCheck size={28} /><h2>Cuenta desactivada</h2><p>Contacta al administrador de DK Partners.</p><button className="button button-secondary" onClick={signOut}>Cerrar sesión</button></div></main>

  if (passwordChangeOpen) return (
    <main className="setup-page">
      <section className="setup-card password-setup-card">
        <img className="setup-brand-logo" src="/dkpartners-blue.svg" alt="DK Partners" />
        <span className="eyebrow">SEGURIDAD DE LA CUENTA</span>
        <h1>Cambia tu contraseña</h1>
        <p>Actualiza tu clave de acceso. No se enviará ningún correo.</p>
        <form onSubmit={savePassword} className="form-stack">
          <label>Nueva contraseña<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label>
          <label>Confirma la contraseña<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label>
          {notice && <Notice notice={notice} />}
          <button className="button button-primary button-wide" disabled={busy}>{busy ? 'Guardando…' : 'Guardar contraseña'}</button>
          <button type="button" className="auth-help-button" onClick={() => { setPasswordChangeOpen(false); setNewPassword(''); setConfirmPassword(''); setNotice(null) }}>Volver a asistencia</button>
        </form>
      </section>
    </main>
  )

  const isAdmin = profile.role === 'admin'
  const ownRecord = todayRecords.find((record) => record.worker_id === profile.id)
  const displayDate = formatDate(clock, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand brand-dark"><img className="brand-logo" src="/dkpartners-white.svg" alt="DK Partners" /></div>
        <div className="side-nav-groups">
          <div className="sidebar-group">
            <div className="side-label">ESPACIO DE TRABAJO</div>
            <button type="button" className={`side-nav-item ${adminSection === 'attendance' ? 'active' : ''}`} onClick={() => setAdminSection('attendance')} title="Asistencia"><CalendarDays size={18} /><span>Asistencia</span></button>
            <button type="button" className={`side-nav-item ${adminSection === 'history' ? 'active' : ''}`} onClick={() => setAdminSection('history')} title={isAdmin ? 'Horarios del equipo' : 'Mi Registro de Horas'}>{isAdmin ? <Users size={18} /> : <HistoryIcon size={18} />}<span>{isAdmin ? 'Horarios del equipo' : 'Mi Registro de Horas'}</span></button>
            {isAdmin && <button type="button" className={`side-nav-item ${adminSection === 'payroll' ? 'active' : ''}`} onClick={() => setAdminSection('payroll')} title="Pago de trabajadores"><Calculator size={18} /><span>Pago de trabajadores</span></button>}
          </div>
          {isAdmin && <div className="sidebar-group">
            <div className="side-label side-label-admin">ADMINISTRACIÓN</div>
            <button type="button" className={`side-nav-item ${adminSection === 'correction' ? 'active' : ''}`} onClick={() => setAdminSection('correction')} title="Corregir asistencia"><Clock3 size={18} /><span>Corregir asistencia</span></button>
            <button type="button" className={`side-nav-item ${adminSection === 'location' ? 'active' : ''}`} onClick={() => setAdminSection('location')} title="Ubicación del local"><MapPin size={18} /><span>Ubicación del local</span></button>
          </div>}
        </div>
        <div className="sidebar-bottom"><div className="sidebar-stamp">DK<span>·</span>26</div><span>CONTROL INTERNO</span></div>
      </aside>
      <section className="main-column">
        <header className="topbar">
          <div className="breadcrumb"><span>{isAdmin ? adminSection === 'history' || adminSection === 'payroll' ? 'Espacio de trabajo' : 'Administración' : 'Espacio de trabajo'}</span><span className="crumb-slash">/</span><strong>{isAdmin && adminSection === 'correction' ? 'Corregir asistencia' : isAdmin && adminSection === 'location' ? 'Ubicación del local' : isAdmin && adminSection === 'payroll' ? 'Pago de trabajadores' : adminSection === 'history' ? isAdmin ? 'Horarios del equipo' : 'Mi Registro de Horas' : 'Asistencia'}</strong></div>
          <div className="topbar-user"><div className="avatar">{profile.full_name?.slice(0, 1).toUpperCase() || 'D'}</div><div className="user-copy"><strong>{profile.full_name}</strong><span>{isAdmin ? 'Administrador' : 'Trabajador'}</span></div><button className="text-button password-change-trigger" onClick={() => { setNotice(null); setPasswordChangeOpen(true) }}>Cambiar contraseña</button><button className="icon-button" aria-label="Cerrar sesión" title="Cerrar sesión" onClick={signOut}><LogOut size={17} /></button></div>
        </header>
        <div className="page-content">
          <div className="page-heading"><div><span className="eyebrow">{isAdmin ? adminSection === 'correction' || adminSection === 'location' ? 'ADMINISTRACIÓN' : adminSection === 'history' ? 'EQUIPO' : adminSection === 'payroll' ? 'PAGOS DEL EQUIPO' : 'PANEL DE CONTROL' : adminSection === 'history' ? 'MI REGISTRO DE HORAS' : 'MI ASISTENCIA'}</span><h1>{isAdmin && adminSection === 'correction' ? 'Corregir asistencia' : isAdmin && adminSection === 'location' ? 'Ubicación del local' : isAdmin && adminSection === 'payroll' ? 'Pago de trabajadores' : adminSection === 'history' ? isAdmin ? 'Horarios del equipo' : 'Mi Registro de Horas' : `Hola, ${profile.full_name?.split(' ')[0]}`}<span className="heading-period">.</span></h1><p>{isAdmin && adminSection === 'correction' ? 'Ajusta una marca y registra el motivo del cambio.' : isAdmin && adminSection === 'location' ? 'Define desde dónde se permiten las marcas del equipo.' : isAdmin && adminSection === 'payroll' ? 'Calcula el pago según las horas completas registradas en el mes.' : adminSection === 'history' ? isAdmin ? 'Consulta las horas y marcas de cada trabajador.' : 'Consulta tus entradas, salidas y horas registradas.' : displayDate}</p>{(!isAdmin || adminSection === 'attendance') && <a className="sheet-link sheet-link-prominent" href={GOOGLE_SHEETS_URL} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Ver hoja de asistencia</a>}</div><div className="live-clock"><span className="live-dot" /> HORA DE PERÚ <strong>{formatDate(clock, { hour: 'numeric', minute: '2-digit' })}</strong></div></div>
          {notice && <Notice notice={notice} dismiss={() => setNotice(null)} />}
          {scanDialog && <AttendanceScanDialog
            mode={scanDialog}
            event={scanEvent}
            isAdmin={isAdmin}
            busy={busy}
            onConfirm={confirmLocationAttendance}
            onCancel={() => setScanDialog(null)}
            onClose={() => setScanDialog(null)}
          />}

          {isAdmin && adminSection === 'payroll' ? (
            <AdminPayrollPanel workers={history} />
          ) : adminSection === 'history' ? (
            isAdmin ? <AdminTeamHistory workers={history} self={profile} clock={clock} /> : <WorkerHistoryDashboard workerId={profile.id} clock={clock} />
          ) : isAdmin && adminSection === 'correction' ? (
            <AttendanceCorrectionPanel workers={history} self={profile} onSaved={() => profile ? loadData(profile) : Promise.resolve()} />
          ) : isAdmin && adminSection === 'location' ? (
            <AttendanceLocationSettingsPanel />
          ) : isAdmin ? (
            <>
            <section className="admin-self-attendance">
              <div className="admin-self-attendance-heading"><div><span className="eyebrow">REGISTRO PERSONAL</span><strong>Tu asistencia como jefe</strong></div><span>Se guarda en el sistema y no se envía al Excel.</span></div>
              <WorkerDashboard
                record={ownRecord}
                history={ownHistory}
                lastMarked={lastMarked}
                onMark={openLocationConfirmation}
                busy={busy}
                clock={clock}
                onRefresh={() => loadData(profile).catch((error) => setNotice({ tone: 'error', text: error.message }))}
              />
            </section>
            <AdminDashboard
              records={todayRecords}
              workers={history}
              logs={syncLogs}
              busy={busy}
              from={resyncFrom}
              to={resyncTo}
              setFrom={setResyncFrom}
              setTo={setResyncTo}
              onResync={resync}
              clock={clock}
            />
            </>
          ) : (
            <WorkerDashboard
              record={ownRecord}
              history={history}
              lastMarked={lastMarked}
              onMark={openLocationConfirmation}
              busy={busy}
              clock={clock}
              onRefresh={() => loadData(profile).catch((error) => setNotice({ tone: 'error', text: error.message }))}
            />
          )}
          <footer className="app-footer"><span>DK PARTNERS <span className="footer-dot">·</span> CONTROL DE ASISTENCIA</span><span>Los registros oficiales se guardan en Supabase.</span></footer>
        </div>
      </section>
    </main>
  )
}

function AdminTeamHistory({ workers, self, clock }: { workers: AttendanceRecord[]; self: Profile; clock: Date }) {
  const [workerId, setWorkerId] = useState('')
  const people = [...workers, { id: self.id, worker_id: self.id, work_date: localDateKey(clock), check_in_at: null, check_out_at: null, worker: { full_name: `${self.full_name} (jefe · solo sistema)` } } as AttendanceRecord]

  useEffect(() => {
    if (!people.some((worker) => worker.worker_id === workerId)) {
      setWorkerId(people[0]?.worker_id ?? '')
    }
  }, [workerId, workers, self, clock])

  return <div className="team-history-page">
    <section className="panel team-history-picker">
      <div className="team-history-picker-copy"><span className="eyebrow">REGISTROS DEL EQUIPO</span><strong>Selecciona a quién consultar</strong></div>
      <label>Persona<select value={workerId} onChange={(event) => setWorkerId(event.target.value)}>
        {people.map((worker) => <option key={worker.worker_id} value={worker.worker_id}>{worker.worker?.full_name || 'Trabajador'}</option>)}
      </select></label>
    </section>
    {workerId ? <WorkerHistoryDashboard key={workerId} workerId={workerId} clock={clock} /> : <section className="panel team-history-empty">No hay trabajadores activos para mostrar.</section>}
  </div>
}

const PEN = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const PEN_PRECISE = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN', minimumFractionDigits: 3, maximumFractionDigits: 3 })

function payrollMinutes(record: AttendanceRecord) {
  if (!record.check_in_at || !record.check_out_at) return 0
  return elapsedWholeMinutes(record.check_in_at, record.check_out_at)
}

function weekStartFor(dateKey: string) {
  const date = new Date(`${dateKey}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}

function dateAtPeruNoon(dateKey: string) {
  return new Date(`${dateKey}T12:00:00-05:00`)
}

function AdminPayrollPanel({ workers }: { workers: AttendanceRecord[] }) {
  const [month, setMonth] = useState(() => localDateKey().slice(0, 7))
  const [workerId, setWorkerId] = useState('')
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [hourlyRate, setHourlyRate] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [year, monthNumber] = month.split('-').map(Number)
  const monthLength = new Date(year, monthNumber, 0).getDate()
  const monthStart = `${month}-01`
  const monthEnd = `${month}-${String(monthLength).padStart(2, '0')}`
  const workerKey = workers.map((worker) => worker.worker_id).join(',')
  const monthDate = dateAtPeruNoon(monthStart)
  const todayMonth = localDateKey().slice(0, 7)

  useEffect(() => {
    if (!workers.some((worker) => worker.worker_id === workerId)) {
      setWorkerId(workers[0]?.worker_id ?? '')
    }
  }, [workers, workerId])

  useEffect(() => {
    let alive = true
    const client = supabase
    const ids = workerKey ? workerKey.split(',') : []
    setLoading(true)
    setError('')
    if (!client) {
      setError('Supabase no está configurado.')
      setLoading(false)
      return () => { alive = false }
    }
    if (ids.length === 0) {
      setRecords([])
      setHourlyRate(null)
      setLoading(false)
      return () => { alive = false }
    }
    void (async () => {
      try {
        const [settingsResult, attendanceResult] = await Promise.all([
          client.from('attendance_payroll_settings').select('hourly_rate').eq('id', true).single(),
          client.from('attendance_records').select('id,worker_id,work_date,check_in_at,check_out_at')
            .in('worker_id', ids).gte('work_date', monthStart).lte('work_date', monthEnd)
            .order('work_date', { ascending: true }),
        ])
        if (!alive) return
        if (settingsResult.error) {
          throw new Error(settingsResult.error.code === '42P01'
            ? 'Falta aplicar en Supabase la migración de configuración de pagos.'
            : settingsResult.error.message)
        }
        if (attendanceResult.error) throw new Error(attendanceResult.error.message)
        setHourlyRate(Number(settingsResult.data.hourly_rate))
        setRecords((attendanceResult.data ?? []) as AttendanceRecord[])
      } catch (loadError) {
        if (alive) {
          setError(getErrorDetail(loadError))
          setRecords([])
          setHourlyRate(null)
        }
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [monthStart, monthEnd, workerKey])

  const selectedRecords = records.filter((record) => record.worker_id === workerId)
  const openRecords = selectedRecords.filter((record) => record.check_in_at && !record.check_out_at)
  const checkoutOnlyRecords = selectedRecords.filter((record) => !record.check_in_at && record.check_out_at)
  const completeRecords = selectedRecords.filter((record) => record.check_in_at && record.check_out_at)
    .sort((a, b) => a.work_date.localeCompare(b.work_date))
  const totalMinutes = completeRecords.reduce((sum, record) => sum + payrollMinutes(record), 0)
  const weekMap = new Map<string, { minutes: number; records: AttendanceRecord[] }>()
  completeRecords.forEach((record) => {
    const weekStart = weekStartFor(record.work_date)
    const week = weekMap.get(weekStart) ?? { minutes: 0, records: [] }
    week.minutes += payrollMinutes(record)
    week.records.push(record)
    weekMap.set(weekStart, week)
  })
  const weeks = [...weekMap.entries()].sort(([a], [b]) => a.localeCompare(b))
  const rateInMills = Math.round((hourlyRate ?? 0) * 1000)
  const monthlyPayMills = Math.round(totalMinutes * rateInMills / 60)
  const weeklyPayouts = weeks.map(([weekStart, week]) => {
    const exactMills = week.minutes * rateInMills / 60
    const baseMills = Math.floor(exactMills)
    return { weekStart, mills: baseMills, fraction: exactMills - baseMills }
  })
  let millsToAllocate = monthlyPayMills - weeklyPayouts.reduce((sum, week) => sum + week.mills, 0)
  const payoutPriority = [...weeklyPayouts].sort((a, b) => b.fraction - a.fraction || a.weekStart.localeCompare(b.weekStart))
  for (const week of payoutPriority) {
    if (millsToAllocate <= 0) break
    week.mills += 1
    millsToAllocate -= 1
  }
  const weeklyPayoutMills = new Map(weeklyPayouts.map((week) => [week.weekStart, week.mills]))
  const monthlyPay = monthlyPayMills / 1000
  const selectedWorkerName = workers.find((worker) => worker.worker_id === workerId)?.worker?.full_name ?? 'Trabajador'

  return <div className="payroll-page">
    <section className="panel payroll-controls">
      <div className="payroll-controls-heading"><span className="eyebrow">CÁLCULO MENSUAL</span><strong>Tarifa configurada: {hourlyRate === null ? '—' : `${PEN.format(hourlyRate)} por hora`}</strong></div>
      <label>Trabajador<select value={workerId} onChange={(event) => setWorkerId(event.target.value)} disabled={!workers.length}>
        {workers.map((worker) => <option key={worker.worker_id} value={worker.worker_id}>{worker.worker?.full_name || 'Trabajador'}</option>)}
      </select></label>
      <div className="payroll-month-picker"><span>Mes consultado</span><div className="month-controls">
        <button className="icon-button icon-button-light" type="button" aria-label="Mes anterior" onClick={() => setMonth((current) => changeMonth(current, -1))}><ChevronLeft size={17} /></button>
        <strong>{formatDate(monthDate, { month: 'long', year: 'numeric' })}</strong>
        <button className="icon-button icon-button-light" type="button" aria-label="Mes siguiente" disabled={month >= todayMonth} onClick={() => setMonth((current) => changeMonth(current, 1))}><ChevronRight size={17} /></button>
      </div></div>
    </section>

    {error && <Notice notice={{ tone: 'error', text: `No se pudo preparar el cálculo: ${error}` }} />}
    {!loading && !error && workers.length === 0 && <section className="panel payroll-empty">No hay trabajadores activos para calcular.</section>}
    {loading && <div className="history-loading"><span className="loader loader-small" /> Cargando marcas del mes…</div>}

    {!loading && !error && workerId && openRecords.length > 0 && <section className="payroll-blocker" role="alert">
      <strong>No se puede calcular el pago de {selectedWorkerName} todavía.</strong>
      <span>Regulariza la hora de salida de {openRecords.map((record) => formatDate(dateAtPeruNoon(record.work_date), { weekday: 'long', day: 'numeric', month: 'long' })).join(', ')} en “Administración → Corregir asistencia” y vuelve a consultar.</span>
    </section>}

    {!loading && !error && workerId && openRecords.length === 0 && <>
      <section className="payroll-summary-grid">
        <article className="payroll-summary-card payroll-hours"><span>HORAS COMPLETAS DEL MES</span><strong>{formatDuration(totalMinutes)}</strong><small>{completeRecords.length} jornadas completas</small></article>
        <article className="payroll-summary-card payroll-days"><span>DÍAS PAGABLES</span><strong>{String(completeRecords.length).padStart(2, '0')}</strong><small>Solo entrada y salida registradas</small></article>
        <article className="payroll-summary-card payroll-total"><span>PAGO ESTIMADO DEL MES</span><strong>{PEN_PRECISE.format(monthlyPay)}</strong><small>Minutos totales del mes; redondeo a tres decimales</small></article>
      </section>

      {checkoutOnlyRecords.length > 0 && <div className="payroll-info" role="status">No se contaron estas salidas porque falta su entrada: {checkoutOnlyRecords.map((record) => formatDate(dateAtPeruNoon(record.work_date), { day: 'numeric', month: 'short' })).join(', ')}.</div>}

      <section className="panel payroll-weekly-panel">
        <div className="panel-heading"><div><span className="eyebrow">DESGLOSE SEMANAL</span><h2>Pago por semana</h2></div><Calculator size={19} className="muted-icon" /></div>
        {weeks.length === 0 ? <div className="payroll-empty-inline">No hay jornadas completas para este mes.</div> : <div className="payroll-week-list">{weeks.map(([weekStart, week]) => {
          const weekEnd = new Date(`${weekStart}T00:00:00Z`)
          weekEnd.setUTCDate(weekEnd.getUTCDate() + 6)
          const weekEndKey = weekEnd.toISOString().slice(0, 10)
          return <article className="payroll-week-row" key={weekStart}>
            <div><strong>{formatDate(dateAtPeruNoon(weekStart), { day: 'numeric', month: 'short' })} – {formatDate(dateAtPeruNoon(weekEndKey), { day: 'numeric', month: 'short' })}</strong><small>{week.records.length} jornadas del mes</small></div>
            <span>{formatDuration(week.minutes)}</span><b>{PEN_PRECISE.format((weeklyPayoutMills.get(weekStart) ?? 0) / 1000)}</b>
          </article>
        })}</div>}
        <div className="payroll-panel-foot">Las semanas se agrupan de lunes a domingo; solo suman los días incluidos en el mes. El ajuste de milésimos hace que el desglose semanal coincida con el total mensual.</div>
      </section>

      <section className="panel payroll-daily-panel">
        <div className="panel-heading"><div><span className="eyebrow">DETALLE DIARIO</span><h2>{selectedWorkerName}</h2></div><CalendarDays size={19} className="muted-icon" /></div>
        <div className="payroll-day-list">
          {completeRecords.map((record) => <article className="payroll-day-row" key={record.id}>
            <div className="payroll-day-date"><strong>{formatDate(dateAtPeruNoon(record.work_date), { day: '2-digit' })}</strong><span>{formatDate(dateAtPeruNoon(record.work_date), { weekday: 'short', month: 'short' }).replace('.', '')}</span></div>
            <div className="payroll-day-times"><span>Entrada <b>{formatTime(record.check_in_at)}</b></span><span>Salida <b>{formatTime(record.check_out_at)}</b></span></div>
            <div className="payroll-day-result"><span>Horas trabajadas</span><strong>{formatDuration(payrollMinutes(record))}</strong></div>
          </article>)}
          {completeRecords.length === 0 && <div className="payroll-empty-inline">No hay jornadas completas registradas en {formatDate(monthDate, { month: 'long' })}.</div>}
        </div>
      </section>
    </>}
  </div>
}

function WorkerHistoryDashboard({ workerId, clock }: { workerId: string; clock: Date }) {
  const [month, setMonth] = useState(() => localDateKey().slice(0, 7))
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [year, monthNumber] = month.split('-').map(Number)
  const monthLength = new Date(year, monthNumber, 0).getDate()
  const monthStart = `${month}-01`
  const monthEnd = `${month}-${String(monthLength).padStart(2, '0')}`
  const todayMonth = localDateKey(clock).slice(0, 7)

  useEffect(() => {
    let alive = true
    const client = supabase
    if (!client) return
    setLoading(true)
    setError('')
    void (async () => {
      try {
        const { data, error: queryError } = await client.from('attendance_records').select('*')
          .eq('worker_id', workerId)
          .gte('work_date', monthStart)
          .lte('work_date', monthEnd)
          .order('work_date', { ascending: true })
        if (!alive) return
        if (queryError) {
          setError(queryError.message)
          setRecords([])
          return
        }
        setRecords((data ?? []) as AttendanceRecord[])
      } catch (error) {
        if (alive) {
          setError(getErrorDetail(error))
          setRecords([])
        }
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [workerId, monthStart, monthEnd])

  const recordByDate = new Map(records.map((record) => [record.work_date, record]))
  const markedDays = records.filter((record) => record.check_in_at).length
  const completeDays = records.filter((record) => record.check_in_at && record.check_out_at).length
  const totalMinutes = records.reduce((sum, record) => sum + (attendanceMinutes(record, clock) ?? 0), 0)
  const monthDate = new Date(`${month}-01T12:00:00-05:00`)

  return <div className="worker-history-page">
    <section className="history-summary-grid">
      <article className="history-summary-card"><span>DÍAS CON MARCA</span><strong>{String(markedDays).padStart(2, '0')}</strong><small>En este mes</small></article>
      <article className="history-summary-card"><span>JORNADAS COMPLETAS</span><strong>{String(completeDays).padStart(2, '0')}</strong><small>Con entrada y salida</small></article>
      <article className="history-summary-card history-summary-total"><span>HORAS REGISTRADAS</span><strong>{formatDuration(totalMinutes)}</strong><small>Incluye la jornada de hoy en curso</small></article>
    </section>
    <section className="panel month-history-panel">
      <div className="panel-heading month-history-heading">
        <div><span className="eyebrow">DETALLE DIARIO</span><h2>{formatDate(monthDate, { month: 'long', year: 'numeric' })}</h2></div>
        <div className="month-controls">
          <button className="icon-button icon-button-light" type="button" aria-label="Mes anterior" onClick={() => setMonth((current) => changeMonth(current, -1))}><ChevronLeft size={17} /></button>
          <button className="icon-button icon-button-light" type="button" aria-label="Mes siguiente" disabled={month >= todayMonth} onClick={() => setMonth((current) => changeMonth(current, 1))}><ChevronRight size={17} /></button>
        </div>
      </div>
      {error && <div className="history-load-error"><Notice notice={{ tone: 'error', text: `No se pudo cargar tu historial: ${error}` }} /></div>}
      {loading ? <div className="history-loading"><span className="loader loader-small" /> Cargando historial…</div> : <>
        <div className="month-history-grid">
          {Array.from({ length: monthLength }, (_, index) => {
            const day = index + 1
            const dateKey = `${month}-${String(day).padStart(2, '0')}`
            const date = new Date(`${dateKey}T12:00:00-05:00`)
            const record = recordByDate.get(dateKey)
            const elapsed = record ? attendanceMinutes(record, clock) : null
            const status = record?.check_out_at ? 'complete' : record?.check_in_at ? 'open' : 'empty'
            return <article className={`month-day-card month-day-${status}`} key={dateKey}>
              <div className="month-day-heading"><div><span>{formatDate(date, { weekday: 'short' }).replace('.', '')}</span><strong>{String(day).padStart(2, '0')}</strong></div><span className={`month-day-status status-${status}`}>{status === 'complete' ? <><CheckCircle2 size={13} /> Jornada completa</> : status === 'open' ? <><span className="month-status-pulse" /> EN CURSO</> : 'Sin marca'}</span></div>
              <div className="month-day-times"><div><span>ENTRADA</span><strong>{formatTime(record?.check_in_at)}</strong></div><div><span>SALIDA</span><strong>{formatTime(record?.check_out_at)}</strong></div></div>
              <div className="month-day-total"><span>HORAS</span><strong>{elapsed === null ? record?.check_in_at ? 'Pendiente' : '—' : formatDuration(elapsed)}</strong></div>
            </article>
          })}
        </div>
        {records.length === 0 && <div className="month-history-empty"><CalendarDays size={18} /> Aún no tienes marcas registradas en este mes.</div>}
      </>}
      <div className="month-history-foot"><span>Horario mostrado en hora de Perú</span><span>Solo tú puedes ver este historial</span></div>
    </section>
  </div>
}

function AttendanceScanDialog(props: {
  mode: 'confirm' | 'success'
  event: 'Entrada' | 'Salida'
  isAdmin: boolean
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
  onClose: () => void
}) {
  const { mode, event, isAdmin, busy, onConfirm, onCancel, onClose } = props
  return <div className="scan-modal-backdrop">
    <section className="scan-modal" role="dialog" aria-modal="true" aria-labelledby="scan-modal-title">
      <div className={`scan-modal-icon ${mode === 'success' ? 'scan-modal-icon-success' : ''}`}>
        {mode === 'success' ? <CheckCircle2 size={25} /> : <ShieldCheck size={25} />}
      </div>
      <span className="eyebrow">CONTROL DE ASISTENCIA</span>
      <h2 id="scan-modal-title">{mode === 'success' ? '¡Marca registrada!' : `¿Confirmas tu ${event.toLowerCase()}?`}</h2>
      <p>{mode === 'success'
        ? isAdmin ? `Tu asistencia de ${event.toLowerCase()} quedó guardada en el sistema. No se envía a Google Sheets.` : `Tu asistencia de ${event.toLowerCase()} quedó guardada en Supabase. La copia de Google Sheets se sincroniza en segundo plano.`
        : `Se validará tu ubicación y, si estás en el área del local, se registrará tu ${event.toLowerCase()} con la hora actual. La ubicación solo se consulta al marcar.`}</p>
      {mode === 'confirm' ? <div className="scan-modal-actions">
        <button className="button button-secondary" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button className="button button-primary" onClick={onConfirm} disabled={busy}>{busy ? 'Validando ubicación…' : 'Validar y marcar'}</button>
      </div> : <button className="button button-primary button-wide" onClick={onClose}>Aceptar</button>}
    </section>
  </div>
}

function Notice({ notice, dismiss }: { notice: Notice; dismiss?: () => void }) {
  return <div className={`inline-notice notice-${notice.tone}`}><span>{notice.tone === 'success' ? <CheckCircle2 size={17} /> : notice.tone === 'error' ? <X size={17} /> : <ShieldCheck size={17} />}</span><span>{notice.text}</span>{dismiss && <button onClick={dismiss} aria-label="Cerrar aviso"><X size={15} /></button>}</div>
}

function SetupNotice() {
  return <main className="setup-page"><div className="setup-card"><img className="setup-brand-logo" src="/dkpartners-blue.svg" alt="DK Partners" /><span className="eyebrow">PRIMERA CONFIGURACIÓN</span><h1>Conecta el proyecto</h1><p>La interfaz ya está lista. Para guardar marcas de forma segura, agrega las credenciales públicas de tu proyecto Supabase en el archivo local <code>.env.local</code>.</p><pre>VITE_SUPABASE_URL=https://…supabase.co<br />VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…</pre><p className="small-muted">Las credenciales privadas de Google Sheets y Supabase nunca van en este archivo del navegador.</p></div></main>
}

function AdminDashboard(props: {
  records: AttendanceRecord[]; workers: AttendanceRecord[]; logs: SyncLog[]; busy: boolean; from: string; to: string;
  setFrom: (value: string) => void; setTo: (value: string) => void; onResync: () => void; clock: Date;
}) {
  const { records, workers, logs, busy, from, to, setFrom, setTo, onResync, clock } = props
  const workersWithRecord = workers.map((worker) => ({ ...worker, ...(records.find((record) => record.worker_id === worker.worker_id) ?? {}) }))
  const workerIds = new Set(workers.map((worker) => worker.worker_id))
  const workerRecords = records.filter((record) => workerIds.has(record.worker_id))
  const present = workerRecords.filter((record) => record.check_in_at).length
  const completed = workerRecords.filter((record) => record.check_out_at).length
  const pendingSync = logs.filter((log) => log.status === 'pending' || log.status === 'processing' || log.status === 'error').length

  return <>
    <section className="metric-grid">
      <Metric icon={<Users size={18} />} label="TRABAJADORES" value={String(workers.length).padStart(2, '0')} note="Cuentas activas" tone="mint" />
      <Metric icon={<ArrowDownToLine size={18} />} label="PRESENTES HOY" value={`${String(present).padStart(2, '0')} / ${String(workers.length).padStart(2, '0')}`} note="Han marcado entrada" tone="blue" />
      <Metric icon={<CheckCircle2 size={18} />} label="JORNADAS CERRADAS" value={String(completed).padStart(2, '0')} note="Con entrada y salida" tone="lavender" />
      <Metric icon={<RefreshCw size={18} />} label="POR SINCRONIZAR" value={String(pendingSync).padStart(2, '0')} note="En la cola de Sheets" tone={pendingSync ? 'amber' : 'mint'} />
    </section>

    <div className="dashboard-grid">
      <section className="panel attendance-panel">
        <div className="panel-heading"><div><span className="eyebrow">HOY · {formatDate(clock, { day: '2-digit', month: 'short' }).toUpperCase()}</span><h2>Equipo en jornada</h2></div><button className="text-button" onClick={() => window.location.reload()}>Actualizar <RefreshCw size={14} /></button></div>
        <div className="table-wrap"><table><thead><tr><th>TRABAJADOR</th><th>ENTRADA</th><th>SALIDA</th><th>HORAS</th><th>ESTADO</th></tr></thead><tbody>
          {workersWithRecord.map((record) => <tr key={record.worker_id}><td><div className="person-cell"><div className="avatar avatar-small">{record.worker?.full_name?.slice(0, 1) || '?'}</div><strong>{record.worker?.full_name || 'Trabajador'}</strong></div></td><td>{formatTime(record.check_in_at)}</td><td>{formatTime(record.check_out_at)}</td><td className="hours-cell">{workedTime(record)}</td><td><StatusPill record={record} /></td></tr>)}
          {workersWithRecord.length === 0 && <tr><td colSpan={5}><div className="table-empty"><Users size={20} /><span>Aún no hay trabajadores activos.</span></div></td></tr>}
        </tbody></table></div>
        <div className="panel-foot"><span><span className="live-dot" /> Actualizado en tiempo real al cargar</span><span>{present} de {workers.length} presentes</span></div>
      </section>

      <section className="panel sync-panel">
        <div className="panel-heading"><div><span className="eyebrow">GOOGLE SHEETS</span><h2>Sincronización</h2></div><div className="sync-indicator"><span className={pendingSync ? 'sync-dot sync-warn' : 'sync-dot'} />{pendingSync ? 'Revisar cola' : 'Operativa'}</div></div>
        <p className="panel-description">Supabase guarda cada marca primero. Los registros pendientes vuelven a intentarse automáticamente.</p>
        <div className="date-range-row"><label>Desde<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><ArrowRight size={16} /><label>Hasta<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label></div>
        <button className="button button-secondary button-wide" onClick={onResync} disabled={busy || !from || !to || from > to}><RefreshCw size={16} /> Re-sincronizar con Google Sheets</button>
        <div className="sync-history"><div className="sync-history-title"><span>ÚLTIMOS EVENTOS</span><button className="icon-button icon-button-light" aria-label="Actualizar eventos" onClick={() => window.location.reload()}><RefreshCw size={14} /></button></div>
          {logs.slice(0, 3).map((log) => <div className="sync-row" key={log.attendance_id}><span className={`sync-state state-${log.status}`} /><span className="sync-row-label">{log.status === 'synced' ? 'Sincronizado' : log.status === 'error' ? log.error || 'Error de sincronización' : log.status === 'processing' ? 'Enviando a Google Sheets' : 'Pendiente de envío'}</span><span className="sync-row-time">{formatTime(log.updated_at)}</span></div>)}
          {logs.length === 0 && <div className="sync-empty">Todavía no hay registros en la cola.</div>}
        </div>
      </section>

    </div>
  </>
}

type AttendanceAdjustment = {
  id: string
  worker_id: string
  work_date: string
  reason: string
  old_check_in_at: string | null
  old_check_out_at: string | null
  new_check_in_at: string | null
  new_check_out_at: string | null
  created_at: string
}

function AttendanceCorrectionPanel({ workers, self, onSaved }: { workers: AttendanceRecord[]; self: Profile; onSaved: () => Promise<void> }) {
  const [workerId, setWorkerId] = useState('')
  const [workDate, setWorkDate] = useState(localDateKey())
  const [checkIn, setCheckIn] = useState('')
  const [checkOut, setCheckOut] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [loadingRecord, setLoadingRecord] = useState(false)
  const [adjustments, setAdjustments] = useState<AttendanceAdjustment[]>([])
  const [message, setMessage] = useState<Notice | null>(null)
  const workerName = (id: string) => id === self.id ? `${self.full_name} (administrador)` : workers.find((worker) => worker.worker_id === id)?.worker?.full_name || 'Trabajador'
  const correctingSelf = workerId === self.id

  useEffect(() => {
    if (!workerId || (workerId !== self.id && !workers.some((worker) => worker.worker_id === workerId))) setWorkerId(self.id)
  }, [workerId, workers, self.id])

  const loadAdjustments = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase.from('attendance_adjustments')
      .select('id,worker_id,work_date,reason,old_check_in_at,old_check_out_at,new_check_in_at,new_check_out_at,created_at')
      .order('created_at', { ascending: false })
      .limit(5)
    if (error) throw error
    setAdjustments((data ?? []) as AttendanceAdjustment[])
  }, [])

  useEffect(() => {
    let alive = true
    const client = supabase
    if (!client || !workerId || !workDate) return
    setLoadingRecord(true)
    setMessage(null)
    void (async () => {
      try {
        const { data, error } = await client.from('attendance_records').select('check_in_at,check_out_at')
          .eq('worker_id', workerId).eq('work_date', workDate).maybeSingle()
        if (!alive) return
        if (error) {
          setMessage({ tone: 'error', text: `No se pudo cargar la marca: ${error.message}` })
          return
        }
        setCheckIn(timeInputValue(data?.check_in_at))
        setCheckOut(timeInputValue(data?.check_out_at))
      } catch (error) {
        if (alive) setMessage({ tone: 'error', text: `No se pudo cargar la marca: ${getErrorDetail(error)}` })
      } finally {
        if (alive) setLoadingRecord(false)
      }
    })()
    return () => { alive = false }
  }, [workerId, workDate])

  useEffect(() => {
    void loadAdjustments().catch((error) => {
      const detail = getErrorDetail(error)
      setMessage({ tone: 'error', text: `No se pudo cargar la auditoría: ${detail}` })
    })
  }, [loadAdjustments])

  async function submitCorrection(event: FormEvent) {
    event.preventDefault()
    if (!supabase || !workerId || !workDate) return
    if (reason.trim().length < 5) {
      setMessage({ tone: 'error', text: 'Escribe el motivo de la corrección (mínimo 5 caracteres).' })
      return
    }
    if (checkOut && !checkIn) {
      setMessage({ tone: 'error', text: 'Para registrar una salida también debes indicar la entrada.' })
      return
    }
    const checkInAt = peruTimestamp(workDate, checkIn)
    const checkOutAt = peruTimestamp(workDate, checkOut)
    if (checkInAt && checkOutAt && new Date(checkOutAt) < new Date(checkInAt)) {
      setMessage({ tone: 'error', text: 'La salida no puede ser anterior a la entrada.' })
      return
    }
    setSaving(true)
    setMessage(null)
    try {
      const { error } = await supabase.rpc('admin_correct_attendance', {
        p_worker_id: workerId,
        p_work_date: workDate,
        p_check_in_at: checkInAt,
        p_check_out_at: checkOutAt,
        p_reason: reason.trim(),
      })
      if (error) throw error
      setReason('')
      setMessage({ tone: 'success', text: correctingSelf ? 'Tu corrección se guardó en el sistema. Los registros del administrador no se envían a Google Sheets.' : 'Corrección guardada en Supabase y puesta en cola para Google Sheets.' })
      const refreshes = await Promise.allSettled([onSaved(), loadAdjustments()])
      if (refreshes.some((result) => result.status === 'rejected')) {
        setMessage({ tone: 'info', text: correctingSelf ? 'La corrección sí se guardó. Actualiza el panel para ver los datos más recientes.' : 'La corrección sí se guardó y quedó en cola. Actualiza el panel para ver los datos más recientes.' })
      }
    } catch (error) {
      const detail = getErrorDetail(error)
      setMessage({ tone: 'error', text: `No se pudo guardar la corrección: ${detail}` })
    } finally {
      setSaving(false)
    }
  }

  return <section className="panel correction-panel">
    <div className="panel-heading"><div><span className="eyebrow">ADMINISTRACIÓN</span><h2>Corregir asistencia</h2></div><ShieldCheck size={18} className="muted-icon" /></div>
    <p className="panel-description">Las correcciones exigen un motivo. Las marcas de trabajadores se sincronizan con Google Sheets; las del administrador quedan solo en el sistema.</p>
    <form className="correction-form" onSubmit={submitCorrection}>
      <label>Persona<select value={workerId} onChange={(event) => setWorkerId(event.target.value)} required disabled={saving}>
        <option value={self.id}>{self.full_name} (mi asistencia)</option>
        <optgroup label="Trabajadores">
          {workers.map((worker) => <option key={worker.worker_id} value={worker.worker_id}>{worker.worker?.full_name || 'Trabajador'}</option>)}
        </optgroup>
      </select></label>
      <label>Fecha<input type="date" value={workDate} onChange={(event) => setWorkDate(event.target.value)} required disabled={saving} /></label>
      <label>Entrada<input type="time" value={checkIn} onChange={(event) => setCheckIn(event.target.value)} disabled={saving || loadingRecord} /></label>
      <label>Salida<input type="time" value={checkOut} onChange={(event) => setCheckOut(event.target.value)} disabled={saving || loadingRecord} /></label>
      <label className="correction-reason">Motivo de la corrección<input type="text" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ej.: marcó tarde por una emergencia" minLength={5} maxLength={300} required disabled={saving} /></label>
      <button className="button button-primary correction-submit" type="submit" disabled={saving || loadingRecord || !workerId}>{saving ? 'Guardando…' : 'Guardar corrección'}</button>
    </form>
    <div className="correction-footnote">Los horarios se interpretan como hora de Perú (UTC−5). Dejar ambos horarios vacíos limpia las marcas de ese día.</div>
    {message && <div className="correction-message"><Notice notice={message} /></div>}
    <div className="adjustment-history"><strong>Últimas correcciones</strong>
      {adjustments.map((adjustment) => <div className="adjustment-row" key={adjustment.id}>
        <span><b>{workerName(adjustment.worker_id)}</b> · {formatDate(new Date(`${adjustment.work_date}T12:00:00`), { day: '2-digit', month: 'short' })}</span>
        <span>{timeInputValue(adjustment.old_check_in_at) || '—'} / {timeInputValue(adjustment.old_check_out_at) || '—'} → {timeInputValue(adjustment.new_check_in_at) || '—'} / {timeInputValue(adjustment.new_check_out_at) || '—'}</span>
        <small>{adjustment.reason}</small>
      </div>)}
      {adjustments.length === 0 && <span className="adjustment-empty">Aún no hay correcciones.</span>}
    </div>
  </section>
}

function Metric({ icon, label, value, note, tone }: { icon: ReactNode; label: string; value: string; note: string; tone: string }) {
  return <article className="metric-card"><div className={`metric-icon tone-${tone}`}>{icon}</div><span className="metric-label">{label}</span><strong className="metric-value">{value}</strong><span className="metric-note">{note}</span><ArrowUpRight size={15} className="metric-arrow" /></article>
}

function AttendanceLocationSettingsPanel() {
  const [sites, setSites] = useState<LocationSite[]>([])
  const [workers, setWorkers] = useState<Profile[]>([])
  const [siteWorkers, setSiteWorkers] = useState<{ site_id: string; worker_id: string }[]>([])
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null)
  const [creatingSite, setCreatingSite] = useState(false)
  const [siteName, setSiteName] = useState('')
  const [latitude, setLatitude] = useState('')
  const [longitude, setLongitude] = useState('')
  const [radius, setRadius] = useState('25')
  const [maxAccuracy, setMaxAccuracy] = useState('25')
  const [isActive, setIsActive] = useState(true)
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Notice | null>(null)

  const loadLocationData = useCallback(async () => {
    if (!supabase) return
    const [siteResult, workerResult, assignmentResult] = await Promise.all([
      supabase.from('attendance_location_sites').select('id,code,name,latitude,longitude,radius_m,max_accuracy_m,is_active,is_visible,updated_at').eq('is_visible', true).order('name'),
      supabase.from('profiles').select('id,full_name,role,is_active').eq('role', 'worker').eq('is_active', true).order('full_name'),
      supabase.from('attendance_location_site_workers').select('site_id,worker_id'),
    ])
    if (siteResult.error) throw siteResult.error
    if (workerResult.error) throw workerResult.error
    if (assignmentResult.error) throw assignmentResult.error
    setSites((siteResult.data ?? []) as LocationSite[])
    setWorkers((workerResult.data ?? []) as Profile[])
    setSiteWorkers((assignmentResult.data ?? []) as { site_id: string; worker_id: string }[])
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        await loadLocationData()
      } catch (error) {
        if (alive) setMessage({ tone: 'error', text: `No se pudieron cargar los puntos autorizados. Aplica la migración de ubicaciones múltiples en Supabase. ${getErrorDetail(error)}` })
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [loadLocationData])

  useEffect(() => {
    if (!creatingSite && sites.length && !selectedSiteId) setSelectedSiteId(sites[0].id)
    const selected = sites.find((site) => site.id === selectedSiteId)
    if (!creatingSite && selected) {
      setSiteName(selected.name)
      setLatitude(selected.latitude === null ? '' : String(selected.latitude))
      setLongitude(selected.longitude === null ? '' : String(selected.longitude))
      setRadius(String(selected.radius_m))
      setMaxAccuracy(String(selected.max_accuracy_m))
      setIsActive(selected.is_active)
      setSelectedWorkerIds(siteWorkers.filter((assignment) => assignment.site_id === selected.id).map((assignment) => assignment.worker_id))
    }
  }, [sites, siteWorkers, selectedSiteId, creatingSite])

  function chooseSite(site: LocationSite) {
    setCreatingSite(false)
    setSelectedSiteId(site.id)
    setMessage(null)
  }

  function startNewSite() {
    setCreatingSite(true)
    setSelectedSiteId(null)
    setSiteName('')
    setLatitude('')
    setLongitude('')
    setRadius('25')
    setMaxAccuracy('25')
    setIsActive(true)
    setSelectedWorkerIds([])
    setMessage(null)
  }

  async function captureCurrentLocation() {
    setBusy(true)
    setMessage(null)
    try {
      if (!navigator.geolocation) throw new Error('Este dispositivo no ofrece ubicación en el navegador. Usa un teléfono.')
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 })
      })
      setLatitude(position.coords.latitude.toFixed(7))
      setLongitude(position.coords.longitude.toFixed(7))
      setMessage({ tone: 'success', text: `Ubicación capturada con precisión aproximada de ${Math.round(position.coords.accuracy)} m. Confirma que estás en el punto del local y guarda.` })
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? Number((error as GeolocationPositionError).code) : 0
      const detail = code === 1
        ? 'Permite el acceso a la ubicación para este sitio e inténtalo otra vez.'
        : code === 2
          ? 'No se pudo obtener tu ubicación. Activa el GPS y el Wi-Fi e inténtalo otra vez.'
          : code === 3
            ? 'La ubicación tardó demasiado. Acércate a una ventana e inténtalo otra vez.'
            : getErrorDetail(error)
      setMessage({ tone: 'error', text: detail })
    } finally {
      setBusy(false)
    }
  }

  async function saveLocation(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    const lat = Number(latitude)
    const lng = Number(longitude)
    const radiusMeters = Number(radius)
    const accuracyMeters = Number(maxAccuracy)
    if (siteName.trim().length < 3 || !selectedWorkerIds.length || ![lat, lng, radiusMeters, accuracyMeters].every(Number.isFinite)) {
      setMessage({ tone: 'error', text: 'Completa el nombre, coordenadas, límites y al menos un trabajador autorizado.' })
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const { data, error } = await supabase.rpc('save_attendance_location_site', {
        p_site_id: selectedSiteId,
        p_name: siteName.trim(),
        p_latitude: lat,
        p_longitude: lng,
        p_radius_m: radiusMeters,
        p_max_accuracy_m: accuracyMeters,
        p_is_active: isActive,
        p_worker_ids: selectedWorkerIds,
      })
      if (error) throw error
      setSelectedSiteId(data as string)
      setCreatingSite(false)
      await loadLocationData()
      setMessage({ tone: 'success', text: 'Punto y trabajadores autorizados guardados correctamente.' })
    } catch (error) {
      setMessage({ tone: 'error', text: `No se pudo guardar la ubicación: ${getErrorDetail(error)}` })
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel location-settings-panel">
    <div className="panel-heading"><div><span className="eyebrow">VALIDACIÓN DE MARCAS</span><h2>Puntos autorizados</h2></div><MapPin size={19} className="muted-icon" /></div>
    <p className="panel-description">Cada trabajador puede marcar si está dentro del radio de cualquiera de sus puntos asignados. La ubicación se consulta solo al marcar.</p>
    <div className="location-sites-layout">
      <div className="location-site-list">
        <div className="location-site-list-heading"><strong>Ubicaciones</strong><button type="button" className="button button-secondary" onClick={startNewSite} disabled={busy || loading}>Agregar punto</button></div>
        {sites.map((site) => <button type="button" key={site.id} className={`location-site-card ${selectedSiteId === site.id && !creatingSite ? 'location-site-card-active' : ''}`} onClick={() => chooseSite(site)}>
          <span className={`location-site-status ${site.is_active ? 'location-site-status-active' : ''}`} />
          <span><strong>{site.name}</strong><small>{site.radius_m} m radio · {site.max_accuracy_m} m precisión · {siteWorkers.filter((row) => row.site_id === site.id).length} trabajadores</small></span>
        </button>)}
        {!sites.length && !loading && <div className="adjustment-empty">No hay puntos. Aplica la migración en Supabase.</div>}
      </div>
      <div className="location-site-editor">
        <h3>{creatingSite ? 'Agregar ubicación' : 'Editar ubicación'}</h3>
        <form className="location-settings-form" onSubmit={saveLocation}>
          <label className="location-name-field">Nombre del punto<input type="text" value={siteName} onChange={(event) => setSiteName(event.target.value)} placeholder="Ej.: Calle Puno 564" minLength={3} maxLength={100} required disabled={busy || loading} /></label>
          <button type="button" className="button button-secondary location-capture-button" onClick={captureCurrentLocation} disabled={busy || loading}><LocateFixed size={16} />{busy ? 'Obteniendo…' : 'Capturar ubicación actual'}</button>
          <label>Latitud<input type="number" step="any" min="-90" max="90" value={latitude} onChange={(event) => setLatitude(event.target.value)} placeholder="-16.3976273" required disabled={busy || loading} /></label>
          <label>Longitud<input type="number" step="any" min="-180" max="180" value={longitude} onChange={(event) => setLongitude(event.target.value)} placeholder="-71.5207275" required disabled={busy || loading} /></label>
          <label>Radio permitido (m)<input type="number" min="10" max="2000" value={radius} onChange={(event) => setRadius(event.target.value)} required disabled={busy || loading} /></label>
          <label>Precisión máxima (m)<input type="number" min="10" max="1000" value={maxAccuracy} onChange={(event) => setMaxAccuracy(event.target.value)} required disabled={busy || loading} /></label>
          <div className="location-worker-assignments"><strong>Trabajadores autorizados</strong><div className="location-worker-options">{workers.map((worker) => <label key={worker.id}><input type="checkbox" checked={selectedWorkerIds.includes(worker.id)} onChange={(event) => setSelectedWorkerIds((current) => event.target.checked ? [...current, worker.id] : current.filter((id) => id !== worker.id))} disabled={busy || loading} /><span>{worker.full_name}</span></label>)}</div></div>
          <label className="location-active-toggle"><input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} disabled={busy || loading} /><span>Punto activo para marcar</span></label>
          <button className="button button-primary location-save-button" type="submit" disabled={busy || loading || !latitude || !longitude || !workers.length}>{busy ? 'Guardando…' : 'Guardar punto y permisos'}</button>
        </form>
      </div>
    </div>
    <div className="location-settings-footnote">La marca pasa si la distancia estimada está dentro del radio y la precisión GPS es igual o mejor que el límite. Los intentos registran el punto evaluado y la razón del rechazo.</div>
    {message && <div className="location-settings-message"><Notice notice={message} /></div>}
  </section>
}

function WorkerDashboard({ record, history, lastMarked, onMark, busy, clock, onRefresh }: { record?: AttendanceRecord; history: AttendanceRecord[]; lastMarked: AttendanceRecord | null; onMark: () => void; busy: boolean; clock: Date; onRefresh: () => void }) {
  const hasStarted = Boolean(record?.check_in_at)
  const hasFinished = Boolean(record?.check_out_at)
  return <div className="worker-grid">
    <section className="panel worker-status-panel">
      <div className="panel-heading"><div><span className="eyebrow">MI JORNADA · {formatDate(clock, { day: '2-digit', month: 'short' }).toUpperCase()}</span><h2>Estado de hoy</h2></div><button className="icon-button icon-button-light" aria-label="Actualizar" onClick={onRefresh}><RefreshCw size={16} /></button></div>
      {lastMarked && <div className="mark-success"><CheckCircle2 size={19} /><div><strong>Marca registrada</strong><span>{lastMarked.check_out_at ? 'Salida' : 'Entrada'} · {formatTime(lastMarked.check_out_at || lastMarked.check_in_at)}</span></div></div>}
      <div className="work-summary"><div className="work-summary-icon"><Clock3 size={20} /></div><div><span>TIEMPO TRABAJADO</span><strong>{workedTime(record)}</strong></div><StatusPill record={record} /></div>
      <div className="timeline"><div className={`timeline-item ${hasStarted ? 'timeline-complete' : 'timeline-next'}`}><span className="timeline-marker">{hasStarted ? <Check size={13} /> : <ArrowDownToLine size={13} />}</span><div><span>ENTRADA</span><strong>{formatTime(record?.check_in_at)}</strong></div><small>{hasStarted ? 'Registrada' : 'Pendiente'}</small></div><div className="timeline-divider" /><div className={`timeline-item ${hasFinished ? 'timeline-complete' : hasStarted ? 'timeline-next' : ''}`}><span className="timeline-marker">{hasFinished ? <Check size={13} /> : <ArrowUpRight size={13} />}</span><div><span>SALIDA</span><strong>{formatTime(record?.check_out_at)}</strong></div><small>{hasFinished ? 'Registrada' : hasStarted ? 'Pendiente de salida' : 'Pendiente'}</small></div></div>
      <div className="scan-hint"><MapPin size={16} /><p>Tu ubicación se validará al marcar. Debes estar dentro del área configurada del local.</p></div>
      <button className="button button-primary button-wide location-mark-button" onClick={onMark} disabled={busy || hasFinished}><LocateFixed size={17} />{hasFinished ? 'Jornada completa' : `Marcar ${hasStarted ? 'salida' : 'entrada'}`}</button>
      <div className="location-privacy-note">La app no rastrea tu ubicación continuamente; solo la consulta cuando marcas.</div>
      {busy && <div className="loading-line"><span className="loader loader-small" /> Procesando marca…</div>}
    </section>
    <section className="panel history-panel"><div className="panel-heading"><div><span className="eyebrow">TU REGISTRO</span><h2>Últimos días</h2></div><CalendarDays size={19} className="muted-icon" /></div><div className="history-list">{history.map((item) => <div className="history-item" key={item.id}><div className="history-day"><strong>{formatDate(new Date(`${item.work_date}T12:00:00`), { day: '2-digit' })}</strong><span>{formatDate(new Date(`${item.work_date}T12:00:00`), { month: 'short' }).replace('.', '')}</span></div><div className="history-date"><strong>{formatDate(new Date(`${item.work_date}T12:00:00`), { weekday: 'long' })}</strong><span>{formatTime(item.check_in_at)} — {formatTime(item.check_out_at)}</span></div><div className="history-hours">{workedTime(item)}</div></div>)}{history.length === 0 && <div className="history-empty">Tus marcas aparecerán aquí.</div>}</div><div className="history-foot"><span>Zona horaria</span><strong>Perú · UTC−5</strong></div></section>
  </div>
}

export default App
