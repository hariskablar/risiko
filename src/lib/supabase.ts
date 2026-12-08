'use client';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

export const configured = Boolean(url && key);

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!configured) throw new Error('not_configured');
  if (!client) {
    client = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'strat-auth' },
    });
  }
  return client;
}

// Igrač nema nalog: prvi put se prijavi anonimno, sesija ostaje u pregledniku.
let pending: Promise<string> | null = null;
export function ensureSession(): Promise<string> {
  if (!pending) {
    pending = (async () => {
      const sb = supabase();
      const { data } = await sb.auth.getSession();
      if (data.session) return data.session.user.id;
      const { data: signed, error } = await sb.auth.signInAnonymously();
      if (error || !signed.user) {
        pending = null;
        throw new Error(error?.message?.toLowerCase().includes('anonymous') ? 'anon_disabled' : 'sign_in_failed');
      }
      return signed.user.id;
    })();
  }
  return pending;
}
