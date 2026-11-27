import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { webConfig } from './config';
import { WorkspaceError } from './workspace-data';

export const cookieName = 'settleng_session';
export const sessionLifetime = 60 * 60 * 12;

export function sameSecret(a: string, b: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

function mac(expiry: string, key: string) {
  return createHmac('sha256', key).update(`settleng:web:${expiry}`).digest('hex');
}

export function sessionCookie(key: string) {
  const expiry = String(Math.floor(Date.now() / 1000) + sessionLifetime);
  return `${expiry}.${mac(expiry, key)}`;
}

export function intakeToken(key: string) {
  return createHmac('sha256', key).update('settleng:contractor-intake:v1').digest('hex');
}

export function hasIntakeAccess(token: string, key: string) {
  return /^[0-9a-f]{64}$/.test(token) && sameSecret(token, intakeToken(key));
}

export function hasSession(value: string | undefined, key: string) {
  if (!value) return false;
  const [expiry, signature, extra] = value.split('.');
  return !extra && /^\d{10,12}$/.test(expiry) && Number(expiry) > Date.now() / 1000 &&
    Boolean(signature && sameSecret(signature, mac(expiry, key)));
}

export function requireOrigin(request: NextRequest, origin: string) {
  if (request.headers.get('origin') !== origin) throw new WorkspaceError('This request must come from the SettleNG workspace.', 403);
}

export function requireSession(request: NextRequest) {
  const config = webConfig();
  if (!hasSession(request.cookies.get(cookieName)?.value, config.accessKey)) throw new WorkspaceError('Unlock the workspace to continue.', 401);
  return config;
}
