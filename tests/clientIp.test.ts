import test from 'node:test';
import assert from 'node:assert';
import type express from 'express';
import { getClientIp, parseForwardedFor } from '../src/utils/clientIp';

function fakeReq(xff: string | string[] | undefined, remoteAddress = '10.0.0.9'): express.Request {
  return {
    headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
    socket: { remoteAddress }
  } as unknown as express.Request;
}

test('clientIp - parseForwardedFor limpia espacios y entradas vacías, y acepta el header como array', () => {
  assert.deepStrictEqual(parseForwardedFor(fakeReq(' 1.1.1.1 , ,2.2.2.2')), ['1.1.1.1', '2.2.2.2']);
  assert.deepStrictEqual(parseForwardedFor(fakeReq(['1.1.1.1', '2.2.2.2, 3.3.3.3'])), ['1.1.1.1', '2.2.2.2', '3.3.3.3']);
  assert.deepStrictEqual(parseForwardedFor(fakeReq(undefined)), []);
});

test('clientIp - sin X-Forwarded-For usa la IP del socket', () => {
  assert.strictEqual(getClientIp(fakeReq(undefined, '203.0.113.7'), 1), '203.0.113.7');
});

test('clientIp - con 0 saltos confiables mantiene el comportamiento histórico (primera entrada)', () => {
  assert.strictEqual(getClientIp(fakeReq('6.6.6.6, 203.0.113.7'), 0), '6.6.6.6');
});

test('clientIp - con saltos confiables, un X-Forwarded-For inventado por el cliente no cambia la IP contada', () => {
  // Cadena real con 2 proxies propios: el cliente manda su propia basura, el primer proxy agrega la
  // IP real del cliente, el segundo agrega la del primer proxy.
  const legit = fakeReq('203.0.113.7, 10.1.1.1');
  const spoofed = fakeReq('6.6.6.6, 7.7.7.7, 203.0.113.7, 10.1.1.1');
  assert.strictEqual(getClientIp(legit, 2), '203.0.113.7');
  assert.strictEqual(getClientIp(spoofed, 2), '203.0.113.7');
});

test('clientIp - cadena más corta que los saltos configurados cae en la entrada más a la izquierda', () => {
  assert.strictEqual(getClientIp(fakeReq('203.0.113.7'), 3), '203.0.113.7');
});

test('clientIp - normaliza loopback a 127.0.0.1', () => {
  assert.strictEqual(getClientIp(fakeReq(undefined, '::1'), 0), '127.0.0.1');
  assert.strictEqual(getClientIp(fakeReq('::ffff:127.0.0.1'), 1), '127.0.0.1');
});
