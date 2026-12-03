import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/require-admin'

export const dynamic = 'force-dynamic'

const XERO_AUTH_URL = 'https://login.xero.com/identity/connect/authorize'

// Scopes for custom/web app (app.connections is App Store only — excluded)
const SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'accounting.settings.read',
  'accounting.invoices',      // make draft invoices and read their status (hub Invoices)
  'accounting.contacts',      // find or add the client as a Xero contact
  'accounting.banktransactions.read',
  'accounting.reports.profitandloss.read',
].join(' ')

export async function GET(request: Request) {
  // only a signed-in admin can (re)connect, so nobody else can point the hub at their own Xero
  if (await requireAdmin()) return NextResponse.redirect(new URL('/login?redirectTo=/hub/invoices', request.url))
  const clientId = process.env.XERO_CLIENT_ID
  // back to this same site (portal.corecleaningqld.com), so the sign-in and the state cookie are there on return.
  // It must be listed as a redirect URI on the Xero app.
  const redirectUri = new URL('/api/xero/callback', request.url).toString()

  if (!clientId || !process.env.XERO_CLIENT_SECRET) {
    return NextResponse.redirect(new URL('/hub/invoices?xero=error&reason=not_configured', request.url))
  }

  const state = crypto.randomUUID()

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
  })

  const authorizeUrl = `${XERO_AUTH_URL}?${params}`

  // Set the state cookie ON the redirect response — not on cookieStore separately
  const response = NextResponse.redirect(authorizeUrl)
  response.cookies.set('xero_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    maxAge: 600, // 10 minutes
    path: '/',
    sameSite: 'lax',
  })

  return response
}
