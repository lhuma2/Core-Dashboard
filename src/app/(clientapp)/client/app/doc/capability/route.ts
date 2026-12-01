import { NextResponse } from 'next/server'
import { clientMe } from '@/lib/clientapp/data'
import { capabilityStatement } from '@/lib/hub/capability'

export const dynamic = 'force-dynamic'

/** Our capability statement (the 2-page PDF, the same one Prospecting emails), for signed-in clients. */
export async function GET(req: Request) {
  if (!(await clientMe())) return NextResponse.redirect(new URL('/client/login', req.url))
  const pdf = await capabilityStatement()
  if (!pdf) return new NextResponse('Not found', { status: 404 })
  return new NextResponse(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="Core-Cleaning-Capability-Statement.pdf"', 'cache-control': 'private, no-store' } })
}
