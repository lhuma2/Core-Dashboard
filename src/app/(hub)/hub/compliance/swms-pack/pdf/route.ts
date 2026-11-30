import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/require-staff'
import { swmsJob, swmsOnly, swmsPackName } from '@/lib/hub/compliance-docs'
import { swmsPackPdf, pdfHeaders } from '@/lib/hub/compliance-pdf'

export const dynamic = 'force-dynamic'

/** The ticked SWMS as one PDF: /hub/compliance/swms-pack/pdf?job=post-construction&ids=swms-002,swms-012.
 *  SWMS only: any other document id is left out. */
export async function GET(req: Request) {
  if (await requireStaff()) return NextResponse.redirect(new URL('/login', req.url))
  const u = new URL(req.url)
  const job = u.searchParams.get('job') || ''
  const docs = swmsOnly((u.searchParams.get('ids') || '').split(',').filter(Boolean))
  if (!docs.length) return new NextResponse('Tick at least one SWMS', { status: 400 })
  const pdf = await swmsPackPdf(docs, swmsJob(job)?.label || 'Selected work')
  return new NextResponse(new Uint8Array(pdf), { headers: pdfHeaders(swmsPackName(job)) })
}
