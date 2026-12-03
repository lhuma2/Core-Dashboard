import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

/** Null when the caller is signed in and their PROFILE says admin (staff-only data such as Xero), otherwise why not.
 *  Stricter than requireStaff: the role comes from the profiles row, which only staff can change, never from the
 *  user's own metadata. */
export async function requireAdmin(): Promise<string | null> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return 'Please sign in again.'
  const db = createAdminClient() as any
  const { data } = await db.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  return data?.role === 'admin' ? null : 'Not allowed.'
}
