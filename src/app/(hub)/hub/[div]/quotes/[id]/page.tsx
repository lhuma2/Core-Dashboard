import { asDiv, divBase, divFromSlug, DIVN } from '@/lib/hub/div'
import Link from 'next/link'
import { QuoteDocument } from '@/components/hub/QuoteDocument'
import { QuoteAdminBar } from '@/components/hub/QuoteAdminBar'
import { Back } from '@/components/hub/icons'
import { brisbaneToday } from '@/lib/hub/figures'
import { loadQuote } from '@/lib/hub/quotes-data'
import { Q_STATE, qMeta, qMoney, quoteDoc } from '@/lib/hub/home-quotes'
import { RES_DEEP_PAY, resWindowsHours } from '@/lib/hub/price-calc'

export const dynamic = 'force-dynamic'

export default async function QuoteViewPage({ params }: { params: { id: string; div: string } }) {
  const div = asDiv(divFromSlug(params.div)), base = divBase(div)
  const q = await loadQuote(params.id, div)
  const back = <Link className="back" href={base + '/quotes'}><Back /> Quotes</Link>
  if (q === null) return <>{back}<p className="err" role="alert">The quote couldn’t load just now. Refresh the page to try again.</p></>
  if (q === 'missing') return <>{back}<p className="err" role="alert">That quote was deleted.</p></>
  // Deep cleans: what the cleaner is paid for the quoted hours, and what's left. Admin page only, never printed.
  const hrs = parseFloat(q.hours || ''), price = qMoney(q.price)
  // Internal windows have set cleaner hours by bedrooms, so they're counted too; other add-ons aren't.
  const win = q.windows.on ? { hrs: resWindowsHours(+q.beds || 0), price: qMoney(q.windows.price) } : null
  const cost = q.type === 'deep' && !q.ndis && hrs > 0 && price > 0
    ? {
        hrs: hrs + (win ? win.hrs : 0),
        pay: (hrs + (win ? win.hrs : 0)) * RES_DEEP_PAY,
        profit: (price + (win ? win.price : 0)) / 1.1 - (hrs + (win ? win.hrs : 0)) * RES_DEEP_PAY,
        win: !!win,
        adds: q.carpet.on || (q.extras || []).length > 0,
      }
    : null
  const cls = 'agstatus' + (q.status === 'sent' ? ' wait' : q.status === 'accepted' ? ' ok' : q.status === 'changes' ? ' warn' : '')
  return (
    <>
      {back}
      <QuoteAdminBar id={q.id!} code={q.code!} status={q.status} email={q.email} statusText={Q_STATE[q.status][0] + ' · ' + qMeta(q)} statusCls={cls} ndis={!!q.ndis} />
      {cost && <p className="fhint noprint" data-testid="cleaner-cost">Internal only, not on the quote: cleaner paid {cost.hrs} hrs × ${RES_DEEP_PAY} = ${Math.round(cost.pay)}, profit ${Math.round(cost.profit)} ex GST on the clean{cost.win ? ' and internal windows' : ''}{cost.adds ? ' (other add-ons not counted)' : ''}.</p>}
      <QuoteDocument d={quoteDoc(q, brisbaneToday())} />
    </>
  )
}
