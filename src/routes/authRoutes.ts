import { Router, type RequestHandler } from 'express';
import { createRateLimiter, createDistributedRateLimiter, type RateLimiter, type DistributedRateLimiter } from '../utils/rateLimit';
import { getClientIp } from '../utils/clientIp';
import { config } from '../config/env';
import { logger } from '../services/logger';
import * as authController from '../controllers/authController';

export const authRoutes = Router();

// ==========================================
// ENDPOINTS DE AUTENTICACIÓN (PÚBLICOS)
// ==========================================

const TOO_MANY_ATTEMPTS = { error: 'Demasiados intentos. Esperá unos minutos e intentá de nuevo.' };

export interface MagicLinkRateLimiters {
  ip: RateLimiter;
  email: RateLimiter;
  global: DistributedRateLimiter;
}

/**
 * Rate limit de POST /api/auth/request-magic-link, en tres capas independientes:
 * - KAN-82, por IP (un solo origen martillando el endpoint) y por email normalizado (la bandeja de
 *   una persona puntual, sin importar desde dónde se pida; dos agentes en la misma oficina/WiFi no
 *   se bloquean entre sí). En memoria del proceso.
 * - Global (todas las IPs y emails juntos, distribuido en Postgres): el límite por IP se puede
 *   esquivar falsificando X-Forwarded-For (ver utils/clientIp.ts) y el de email rotando
 *   direcciones — juntos no frenan a alguien usando el endpoint para mandar mails masivos vía
 *   Resend (cuota + reputación del dominio). Este tope sí, sin depender de la IP. Se loguea como
 *   error a propósito: alcanzarlo es señal de abuso y tiene que llegar a las alertas.
 *
 * Factory (no limiters de módulo) para poder testear con limiters inyectados, sin red real.
 */
export function createMagicLinkRateLimit(limiters: MagicLinkRateLimiters): RequestHandler {
  return async (req, res, next) => {
    const ip = getClientIp(req);
    if (!limiters.ip.check(ip)) {
      logger.warn({ ip, email: req.body?.email }, '[AUTH] Rate limit por IP excedido en solicitud de magic link');
      return res.status(429).json(TOO_MANY_ATTEMPTS);
    }

    // Normalizado (lowercase + trim) para que "Juan@X.com" y " juan@x.com " compartan cupo. Si el
    // body no trae un email con forma mínima de email, no hay nada que contar — el controller ya
    // responde 400 sin gastar ninguna cuota real (ni Supabase ni email enviado), así que tampoco se
    // consume cupo global ni se hace el round-trip a Postgres.
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : null;
    if (!email || !email.includes('@')) return next();

    if (!limiters.email.check(email)) {
      logger.warn({ ip, email }, '[AUTH] Rate limit por email excedido en solicitud de magic link');
      return res.status(429).json(TOO_MANY_ATTEMPTS);
    }

    if (!(await limiters.global.check('all'))) {
      logger.error({ ip, email }, '[AUTH] Tope GLOBAL de magic links alcanzado — posible abuso del endpoint de envío de mails');
      return res.status(429).json(TOO_MANY_ATTEMPTS);
    }

    next();
  };
}

authRoutes.get('/api/auth/session', authController.getSession);

authRoutes.post(
  '/api/auth/request-magic-link',
  createMagicLinkRateLimit({
    ip: createRateLimiter(10, 10 * 60_000),
    email: createRateLimiter(10, 10 * 60_000),
    global: createDistributedRateLimiter('auth-magic-link-global', config.magicLinkGlobalRateLimitMax, config.magicLinkGlobalRateLimitWindowMs)
  }),
  authController.requestMagicLink
);

authRoutes.post('/api/auth/exchange-token', authController.exchangeToken);

authRoutes.post('/api/auth/logout', authController.logout);
