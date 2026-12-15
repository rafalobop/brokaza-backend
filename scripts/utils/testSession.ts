// Sesión REAL de Supabase Auth para un usuario de prueba, para los scripts manuales de RLS
// (scripts/test-rls.ts, scripts/test-rls-agency.ts).
//
// Antes esos scripts firmaban un JWT a mano con SUPABASE_JWT_SECRET (generateTenantToken). Ese
// secreto permite firmar tokens con CUALQUIER rol (incluido service_role), así que se sacó del
// backend: ningún código de producción lo usaba. Ahora el token sale del mismo flujo que usa un
// agente: se genera un magic link con la Admin API (generateLink NO manda ningún mail) y se canjea
// con verifyOtp, igual que el callback del frontend. Ventaja extra: la prueba ejercita el
// access_token que emite Supabase Auth de verdad, sea cual sea el esquema de firma del proyecto.
import { createClient } from '@supabase/supabase-js';
import { config } from '../../src/config/env';
import { supabase } from '../../src/services/supabase';

export async function signInTestUser(userId: string): Promise<string> {
  const { data: userData, error: userErr } = await supabase.auth.admin.getUserById(userId);
  const email = userData?.user?.email;
  if (userErr || !email) {
    throw new Error(`No se pudo leer el usuario de prueba ${userId}: ${userErr?.message ?? 'sin email'}`);
  }

  const { data: linkData, error: linkErr } = await supabase.auth.admin.generateLink({ type: 'magiclink', email });
  const tokenHash = linkData?.properties?.hashed_token;
  if (linkErr || !tokenHash) {
    throw new Error(`No se pudo generar el magic link de prueba para ${userId}: ${linkErr?.message ?? 'sin hashed_token'}`);
  }

  // Cliente anon descartable: nunca el singleton service-role, y sin persistir ni auto-renovar.
  const anon = createClient(config.supabaseUrl || '', config.supabaseAnonKey || '', {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: otpData, error: otpErr } = await anon.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' });
  const accessToken = otpData?.session?.access_token;
  if (otpErr || !accessToken) {
    throw new Error(`No se pudo canjear el magic link de prueba para ${userId}: ${otpErr?.message ?? 'sin sesión'}`);
  }
  return accessToken;
}
