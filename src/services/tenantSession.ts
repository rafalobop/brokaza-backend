import type * as express from 'express';
import { createClient } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { config } from '../config/env';
import { logger } from './logger';
import { withTimeout } from '../utils/withTimeout';

// Sesión de tenant con renovación automática.
//
// Antes: la cookie `brokaza_session` guardaba solo el access_token de Supabase (JWT), sin
// refresh_token. La cookie duraba 7 días pero la sesión real duraba lo que el JWT (8 h en este
// proyecto): pasado ese tiempo el agente tenía que pedir un magic link nuevo, aunque nunca
// hubiera cerrado sesión.
//
// Ahora: `brokaza_refresh` guarda también el refresh_token. Cuando el access_token venció,
// `authenticateTenantSession` pide una sesión nueva a Supabase con el refresh_token, reescribe las
// dos cookies y la request sigue normal — el usuario no se entera. La sesión dura mientras se use
// la app al menos una vez cada SESSION_MAX_AGE_DAYS (las cookies se renuevan en cada refresh), o
// hasta que cierre sesión (logout revoca el refresh_token en Supabase).

export const SESSION_COOKIE = 'brokaza_session';
export const REFRESH_COOKIE = 'brokaza_refresh';

const SESSION_MAX_AGE_MS = config.sessionMaxAgeDays * 24 * 60 * 60 * 1000;

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: SESSION_MAX_AGE_MS
  };
}

/**
 * Escribe las cookies de sesión. Sin refresh_token (frontend viejo) borra cualquier refresh previo:
 * si quedara uno de otra sesión (otro usuario en la misma compu), al vencer el access_token la
 * renovación entraría como ESE usuario.
 */
export function setSessionCookies(res: express.Response, accessToken: string, refreshToken?: string | null): void {
  res.cookie(SESSION_COOKIE, accessToken, cookieOptions());
  if (refreshToken) res.cookie(REFRESH_COOKIE, refreshToken, cookieOptions());
  else res.clearCookie(REFRESH_COOKIE);
}

export function clearSessionCookies(res: express.Response): void {
  res.clearCookie(SESSION_COOKIE);
  res.clearCookie(REFRESH_COOKIE);
}

export interface RefreshedSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  email: string | null;
}

/** Error transitorio (red/TLS/timeout hacia Supabase): no invalida la sesión, se reintenta. */
export class SessionServiceUnavailableError extends Error {}

export type RefreshSessionFn = (refreshToken: string) => Promise<RefreshedSession | null>;

/**
 * Pide una sesión nueva a Supabase con un refresh_token. Devuelve `null` si el refresh_token ya no
 * sirve (revocado, vencido, reusado fuera de la ventana de gracia) y tira
 * SessionServiceUnavailableError si Supabase no fue alcanzable.
 *
 * Usa un cliente anon DESCARTABLE por llamada, nunca el singleton service-role de supabase.ts:
 * `refreshSession` muta el estado interno de sesión del cliente que lo ejecuta (ver el comentario
 * de KAN-342 en supabase.ts) y en el singleton contaminaría todas las queries del proceso.
 */
const supabaseRefresh: RefreshSessionFn = async (refreshToken) => {
  const client = createClient(config.supabaseUrl || '', config.supabaseAnonKey || '', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const { data, error }: any = await withTimeout(
    client.auth.refreshSession({ refresh_token: refreshToken }), 10_000, 'Supabase refreshSession'
  );
  if (error?.name === 'AuthRetryableFetchError') throw new SessionServiceUnavailableError(error.message);
  if (error || !data?.session || !data?.user) return null;
  return {
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    userId: data.user.id,
    email: data.user.email ?? null
  };
};

let refreshFn: RefreshSessionFn = supabaseRefresh;

export type GetUserFn = (accessToken: string) => Promise<{ data: { user: any } | null; error: any }>;
const supabaseGetUser: GetUserFn = (accessToken) => supabase.auth.getUser(accessToken) as any;
let getUserFn: GetUserFn = supabaseGetUser;

// Single-flight: el dashboard dispara varios polls en paralelo (status, matches, catálogo...).
// Cuando el access_token vence, todos llegan con el mismo refresh_token a la vez; si cada uno
// pidiera su propia renovación, Supabase rota el refresh_token en la primera y las demás pueden
// fallar (o, peor, disparar la detección de reuso y revocar la sesión entera). Las requests
// concurrentes comparten UNA renovación, y el resultado se recuerda unos segundos para las que
// lleguen apenas después con la cookie vieja (requests ya en vuelo cuando se reescribió).
const REFRESH_RESULT_TTL_MS = 10_000;
const inFlightRefreshes = new Map<string, { promise: Promise<RefreshedSession | null>; settledAt?: number }>();

export async function refreshTenantSession(refreshToken: string): Promise<RefreshedSession | null> {
  const now = Date.now();
  for (const [key, entry] of inFlightRefreshes) {
    if (entry.settledAt !== undefined && now - entry.settledAt > REFRESH_RESULT_TTL_MS) inFlightRefreshes.delete(key);
  }

  const existing = inFlightRefreshes.get(refreshToken);
  if (existing) return existing.promise;

  const entry: { promise: Promise<RefreshedSession | null>; settledAt?: number } = { promise: Promise.resolve(null) };
  entry.promise = refreshFn(refreshToken).then(
    (result) => { entry.settledAt = Date.now(); return result; },
    (error) => { inFlightRefreshes.delete(refreshToken); throw error; } // un error transitorio no se memoriza
  );
  inFlightRefreshes.set(refreshToken, entry);
  return entry.promise;
}

export type AuthenticationResult =
  | { status: 'ok'; accessToken: string; userId: string; email: string | null; refreshed: boolean }
  | { status: 'unauthenticated' }
  | { status: 'unavailable' };

/**
 * Autentica la request de un tenant con sus cookies, renovando la sesión si hace falta. Si renueva,
 * ya deja escritas las cookies nuevas en `res`. Si la sesión no es recuperable, las borra.
 * Compartido por tenantAuthMiddleware y GET /api/auth/session.
 */
export async function authenticateTenantSession(req: express.Request, res: express.Response): Promise<AuthenticationResult> {
  const accessToken: string | undefined = req.cookies?.[SESSION_COOKIE];
  const refreshToken: string | undefined = req.cookies?.[REFRESH_COOKIE];

  if (accessToken) {
    const { data, error }: any = await withTimeout(
      getUserFn(accessToken), 10_000, 'Supabase getUser (tenant session)'
    );
    if (error?.name === 'AuthRetryableFetchError') {
      logger.error({ supabaseError: error.message, cause: error.cause }, '[AUTH] No se pudo conectar con Supabase al validar sesión de tenant');
      return { status: 'unavailable' };
    }
    if (!error && data?.user) {
      return { status: 'ok', accessToken, userId: data.user.id, email: data.user.email ?? null, refreshed: false };
    }
    // Access token vencido o inválido: se intenta renovar abajo antes de dar la sesión por perdida.
  }

  if (refreshToken) {
    let refreshed: RefreshedSession | null;
    try {
      refreshed = await refreshTenantSession(refreshToken);
    } catch (err: any) {
      logger.error({ err: err.message }, '[AUTH] No se pudo conectar con Supabase para renovar la sesión de tenant');
      return { status: 'unavailable' };
    }
    if (refreshed) {
      setSessionCookies(res, refreshed.accessToken, refreshed.refreshToken);
      logger.info({ tenantId: refreshed.userId }, '[AUTH] Sesión de tenant renovada con refresh_token');
      return { status: 'ok', accessToken: refreshed.accessToken, userId: refreshed.userId, email: refreshed.email, refreshed: true };
    }
    logger.warn('[AUTH] refresh_token inválido, revocado o vencido — la sesión no se puede renovar');
  } else if (accessToken) {
    logger.warn('[AUTH] Sesión inválida o expirada y sin refresh_token para renovarla');
  }

  if (accessToken || refreshToken) clearSessionCookies(res);
  return { status: 'unauthenticated' };
}

/**
 * Logout: revoca en Supabase la sesión (y con ella su refresh_token), además de borrar las cookies
 * — sin esto, un refresh_token copiado de la cookie seguiría sirviendo para renovar la sesión
 * después de "cerrar sesión". Best-effort: si Supabase no responde, las cookies se borran igual.
 */
export async function revokeTenantSession(accessToken?: string, refreshToken?: string): Promise<void> {
  const signOut = async (jwt: string) => {
    const { error }: any = await withTimeout(supabase.auth.admin.signOut(jwt, 'local'), 10_000, 'Supabase admin.signOut');
    return !error;
  };
  try {
    if (accessToken && (await signOut(accessToken))) return;
    // El access_token ya venció: se renueva solo para poder revocar esa sesión.
    if (refreshToken) {
      const refreshed = await refreshTenantSession(refreshToken);
      if (refreshed) await signOut(refreshed.accessToken);
    }
  } catch (err: any) {
    logger.error({ err: err.message }, '[AUTH] No se pudo revocar la sesión en Supabase al hacer logout (las cookies se borran igual)');
  }
}

/** Solo para tests: reemplazan las llamadas reales a Supabase Auth (`null` restaura la real). */
export function __setRefreshSessionFnForTests(fn: RefreshSessionFn | null): void {
  refreshFn = fn ?? supabaseRefresh;
  inFlightRefreshes.clear();
}

export function __setGetUserFnForTests(fn: GetUserFn | null): void {
  getUserFn = fn ?? supabaseGetUser;
}
