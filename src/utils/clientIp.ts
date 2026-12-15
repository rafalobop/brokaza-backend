import express from 'express';
import { config } from '../config/env';

/**
 * Devuelve la cadena de `X-Forwarded-For` como lista (sin espacios ni entradas vacías), en el orden
 * del header: la izquierda es lo que mandó el cliente original (o lo que él quiso inventar), la
 * derecha lo que fueron agregando los proxies por los que pasó la request.
 */
export function parseForwardedFor(req: express.Request): string[] {
  const forwarded = req.headers['x-forwarded-for'];
  if (!forwarded) return [];
  const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  return raw.split(',').map((entry) => entry.trim()).filter(Boolean);
}

/**
 * Extrae la IP del cliente detrás de proxies (Railway, y el proxy de Next.js de brokaza-frontend).
 * Compartido entre el rate limiter de auth de tenants (src/routes/authRoutes.ts) y el del panel
 * admin (src/adminRoutes.ts).
 *
 * `X-Forwarded-For` lo arma cada proxy AGREGANDO a la derecha la IP desde la que le llegó la
 * request — pero el valor inicial lo controla el cliente: cualquiera puede mandar
 * `X-Forwarded-For: 1.2.3.4` y, si se toma la primera entrada, elegir con qué IP lo cuenta el rate
 * limiter (una distinta por request = límite por IP anulado). La única entrada confiable es la que
 * agregó el proxy confiable más externo: contando `trustedProxyHops` desde la derecha.
 *
 * `trustedProxyHops` (env `TRUSTED_PROXY_HOPS`) = cuántos proxies propios agregan una entrada al
 * header antes de llegar a Express. Con 0 (default) se mantiene el comportamiento histórico (primera
 * entrada, falsificable) para no cambiar nada en producción hasta calibrar el valor real: si se
 * pusiera un número MENOR al real, todas las requests caerían en la IP de un proxy propio y
 * compartirían un único cupo de rate limit. Para calibrarlo, ver `xffHops` en el log
 * "[AUTH] Solicitud de magic link recibida" (authController.ts): es el largo de la cadena que llega
 * en producción con una request normal (sin X-Forwarded-For propio desde el cliente).
 */
export function getClientIp(req: express.Request, trustedProxyHops: number = config.trustedProxyHops): string {
  const chain = parseForwardedFor(req);
  let ip: string;
  if (chain.length === 0) {
    ip = req.socket.remoteAddress || 'unknown';
  } else if (trustedProxyHops <= 0) {
    ip = chain[0];
  } else {
    // Si la cadena es más corta que los saltos configurados (request que no pasó por todos los
    // proxies, ej. directo al dominio de Railway del backend), la entrada más a la izquierda es lo
    // más cercano al cliente que tenemos.
    ip = chain[Math.max(0, chain.length - trustedProxyHops)];
  }

  if (ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1') {
    return '127.0.0.1';
  }
  return ip;
}
