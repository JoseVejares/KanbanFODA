import {
  Body, Controller, Delete, Get, HttpCode, HttpException, HttpStatus,
  Module, Param, Patch, Post, Query, Req, Res, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';

const API_URL = process.env.API_URL || 'http://localhost:3000';
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || 'http://localhost:5173';
const FRONTEND_URL = new URL(FRONTEND_ORIGIN).origin;
const CALLBACK_URL = process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3001/api/auth/google/callback';
const SESSION_TTL_MS = 60_000;
const OAUTH_TTL_MS = 5 * 60_000;
type Session = { email: string; expiresAt: number };
type OAuthTransaction = { state: string; nonce: string; verifier: string; browserBindingHash: string; expiresAt: number };
const sessions = new Map<string, Session>();
const oauthTransactions = new Map<string, OAuthTransaction>();
const rateLimits = new Map<string, { count: number; resetsAt: number }>();
const googleClient = new OAuth2Client();

function b64url(value: Buffer) { return value.toString('base64url'); }
function digest(value: string) { return createHash('sha256').update(value).digest('hex'); }
function equalSecret(a: string, b: string) {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function cookieName() { return process.env.NODE_ENV === 'production' ? '__Host-foda_session' : 'foda_session'; }
function oauthCookieName() { return process.env.NODE_ENV === 'production' ? '__Host-foda_oauth' : 'foda_oauth'; }
function cookieOptions() {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/', maxAge: SESSION_TTL_MS };
}
function oauthConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const allowedEmail = process.env.GOOGLE_ALLOWED_EMAIL?.trim().toLowerCase();
  if (!clientId || !clientSecret || !allowedEmail) throw new ServiceUnavailableException('Configura las credenciales de Google y el correo autorizado.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(allowedEmail)) throw new ServiceUnavailableException('GOOGLE_ALLOWED_EMAIL no tiene un formato válido.');
  return { clientId, clientSecret, allowedEmail };
}
function checkRateLimit(req: Request, action: string, limit: number, windowMs: number) {
  const now = Date.now();
  for (const [key, value] of rateLimits) if (value.resetsAt <= now) rateLimits.delete(key);
  const key = `${req.ip || req.socket.remoteAddress || 'unknown'}:${action}`;
  const bucket = rateLimits.get(key);
  if (!bucket && rateLimits.size >= 20_000) throw new HttpException('Demasiadas solicitudes. Intenta más tarde.', HttpStatus.TOO_MANY_REQUESTS);
  if (!bucket || bucket.resetsAt <= now) rateLimits.set(key, { count: 1, resetsAt: now + windowMs });
  else if (++bucket.count > limit) throw new HttpException('Demasiadas solicitudes. Intenta más tarde.', HttpStatus.TOO_MANY_REQUESTS);
}
function requireTrustedMutation(req: Request) {
  if (req.get('origin') !== FRONTEND_URL || req.get('x-foda-request') !== '1') {
    throw new HttpException('Solicitud de origen no permitido.', HttpStatus.FORBIDDEN);
  }
}
function getSession(req: Request): Session {
  const token = req.cookies?.[cookieName()];
  if (!token || typeof token !== 'string' || token.length > 128) throw new UnauthorizedException('La sesión expiró. Inicia sesión nuevamente.');
  const key = digest(token);
  const session = sessions.get(key);
  if (!session) throw new UnauthorizedException('La sesión expiró. Inicia sesión nuevamente.');
  if (session.expiresAt <= Date.now()) { sessions.delete(key); throw new UnauthorizedException('La sesión expiró. Inicia sesión nuevamente.'); }
  return session;
}
function issueSession(email: string, res: Response) {
  for (const [key, session] of sessions) if (session.expiresAt <= Date.now()) sessions.delete(key);
  if (sessions.size >= 10_000) throw new ServiceUnavailableException('No es posible iniciar más sesiones en este momento.');
  const token = b64url(randomBytes(32));
  const expiresAt = Date.now() + SESSION_TTL_MS;
  sessions.set(digest(token), { email, expiresAt });
  res.cookie(cookieName(), token, cookieOptions());
  res.setHeader('Cache-Control', 'no-store');
  return { email, expiresAt };
}
async function forward(path: string, init?: RequestInit) {
  const response = await fetch(`${API_URL}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
  if (response.status === 204) return undefined;
  const data = await response.json().catch(() => ({ message: 'Error en la API' }));
  if (!response.ok) throw new HttpException(data, response.status);
  return data;
}

@Controller('api/auth')
class AuthController {
  @Get('google') startGoogle(@Req() req: Request, @Res() res: Response) {
    checkRateLimit(req, 'oauth-start', 10, 60_000);
    let clientId: string;
    try { clientId = oauthConfig().clientId; }
    catch { return res.redirect(302, `${FRONTEND_URL}/?auth=not-configured`); }
    const state = b64url(randomBytes(32));
    const nonce = b64url(randomBytes(32));
    const verifier = b64url(randomBytes(32));
    const browserBinding = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    for (const [key, transaction] of oauthTransactions) if (transaction.expiresAt <= Date.now()) oauthTransactions.delete(key);
    if (oauthTransactions.size >= 10_000) throw new HttpException('Demasiados inicios de sesión activos.', HttpStatus.TOO_MANY_REQUESTS);
    oauthTransactions.set(state, { state, nonce, verifier, browserBindingHash: digest(browserBinding), expiresAt: Date.now() + OAUTH_TTL_MS });
    res.cookie(oauthCookieName(), browserBinding, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: OAUTH_TTL_MS });
    const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorization.search = new URLSearchParams({
      client_id: clientId, redirect_uri: CALLBACK_URL, response_type: 'code', scope: 'openid email',
      state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
    }).toString();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.redirect(302, authorization.toString());
  }

  @Get('google/callback') async googleCallback(
    @Req() req: Request, @Res() res: Response,
    @Query('state') state: string, @Query('code') code: string, @Query('error') providerError?: string,
  ) {
    checkRateLimit(req, 'oauth-callback', 20, 60_000);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const browserBinding = req.cookies?.[oauthCookieName()];
    res.clearCookie(oauthCookieName(), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    if (providerError || !state || !code || state.length > 128 || code.length > 4096) return res.redirect(302, `${FRONTEND_URL}/?auth=error`);
    const transaction = oauthTransactions.get(state);
    oauthTransactions.delete(state);
    if (!transaction || !browserBinding || transaction.expiresAt <= Date.now() || !equalSecret(state, transaction.state) ||
        !equalSecret(digest(browserBinding), transaction.browserBindingHash)) {
      return res.redirect(302, `${FRONTEND_URL}/?auth=error`);
    }
    try {
      const { clientId, clientSecret, allowedEmail } = oauthConfig();
      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000), redirect: 'error',
        body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: CALLBACK_URL, grant_type: 'authorization_code', code_verifier: transaction.verifier }),
      });
      if (!tokenResponse.ok) return res.redirect(302, `${FRONTEND_URL}/?auth=error`);
      const tokens = await tokenResponse.json() as { id_token?: string };
      if (!tokens.id_token || tokens.id_token.length > 16_384) return res.redirect(302, `${FRONTEND_URL}/?auth=error`);
      const ticket = await googleClient.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const payload = ticket.getPayload();
      const now = Math.floor(Date.now() / 1000);
      if (!payload || !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss || '') ||
          payload.aud !== clientId || (payload.azp && payload.azp !== clientId) ||
          !payload.sub || payload.sub.length > 255 || !payload.exp || payload.exp <= now || !payload.iat || payload.iat > now + 30 ||
          !payload.nonce || !equalSecret(payload.nonce, transaction.nonce) ||
          payload.email_verified !== true || !payload.email || payload.email.length > 254) {
        return res.redirect(302, `${FRONTEND_URL}/?auth=error`);
      }
      if (payload.email.toLowerCase() !== allowedEmail) {
        return res.redirect(302, `${FRONTEND_URL}/?auth=error`);
      }
      issueSession(payload.email.toLowerCase(), res);
      return res.redirect(302, FRONTEND_URL);
    } catch {
      return res.redirect(302, `${FRONTEND_URL}/?auth=error`);
    }
  }

  @Get('me') me(@Req() req: Request) {
    checkRateLimit(req, 'auth-me', 120, 60_000);
    const session = getSession(req);
    return { user: { email: session.email }, expiresAt: session.expiresAt };
  }

  @Post('logout') @HttpCode(HttpStatus.NO_CONTENT) logout(@Req() req: Request, @Res() res: Response) {
    requireTrustedMutation(req);
    const token = req.cookies?.[cookieName()];
    if (token) sessions.delete(digest(token));
    res.clearCookie(cookieName(), { ...cookieOptions(), maxAge: undefined });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(HttpStatus.NO_CONTENT).send();
  }
}

@Controller('api/cards')
class CardsController {
  private authorize(req: Request, mutation = false) {
    checkRateLimit(req, 'cards', 120, 60_000);
    const session = getSession(req);
    if (mutation) requireTrustedMutation(req);
    return session;
  }
  @Get() all(@Req() req: Request) { this.authorize(req); return forward('/cards'); }
  @Post() create(@Req() req: Request, @Body() body: unknown) {
    this.authorize(req, true);
    return forward('/cards', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
  @Patch(':id') update(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    this.authorize(req, true);
    return forward(`/cards/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
  @Delete(':id') @HttpCode(HttpStatus.NO_CONTENT) remove(@Req() req: Request, @Param('id') id: string) {
    this.authorize(req, true);
    return forward(`/cards/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
}

@Module({ controllers: [AuthController, CardsController] }) export class AppModule {}
