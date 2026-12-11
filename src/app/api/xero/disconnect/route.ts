import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

import { requireAdmin } from '@/lib/require-admin'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (await requireAdmin()) return NextResponse.json({ error: 'Not allowed.' }, { status: 401 })
  const supabase = createAdminClient()

  // Delete all xero token rows (singleton table)
  const { error } = await (supabase as any)
    .from('xero_tokens')
    .delete()
    .neq('id', '00000000-0000-0000-0000-000000000000')

  if (error) {
    console.error('Xero disconnect error:', error)
    return NextResponse.redirect(
      new URL('/dashboard?xero=disconnect_error', request.url)
    )
  }

  return NextResponse.redirect(
    new URL('/dashboard?xero=disconnected', request.url)
  )
}
