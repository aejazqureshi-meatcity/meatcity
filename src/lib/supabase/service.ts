import { createClient } from '@supabase/supabase-js';

/**
 * Creates a server-side Supabase Service Role client that bypasses Next.js 14 fetch Data Cache.
 * Ensures all admin counts, balances, and onboarding queries read fresh live database state.
 */
export function getServiceSupabaseClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: (input: RequestInfo | URL, init?: RequestInit) =>
        fetch(input, { ...init, cache: 'no-store' }),
    },
  });
}
