import { NextRequest, NextResponse } from 'next/server'

export async function POST(request: NextRequest) {
  let body: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ detail: 'JSON inválido' }, { status: 400 })
  }

  const accessToken = typeof body.access_token === 'string' ? body.access_token.trim() : ''
  const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token.trim() : ''
  if (!accessToken) {
    return NextResponse.json({ detail: 'access_token requerido' }, { status: 400 })
  }

  const expiresIn =
    typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) && body.expires_in > 0
      ? Math.floor(body.expires_in)
      : 900
  const isHttps = request.nextUrl.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https'
  const common = {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax' as const,
    path: '/',
    domain: process.env.COOKIE_DOMAIN || undefined,
  }

  const response = NextResponse.json({ ok: true })
  response.cookies.set('cleanspace_route_session', accessToken, { ...common, maxAge: expiresIn })
  if (refreshToken) {
    response.cookies.set('refresh_token', refreshToken, { ...common, maxAge: 60 * 60 * 24 * 7 })
  }
  return response
}

export async function DELETE() {
  const response = new NextResponse(null, { status: 204 })
  const cookieOptions = { path: '/', domain: process.env.COOKIE_DOMAIN || undefined, maxAge: 0 }
  response.cookies.set('cleanspace_route_session', '', cookieOptions)
  response.cookies.set('refresh_token', '', cookieOptions)
  return response
}
