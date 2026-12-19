// 智子开放平台 REST 客户端（https://github.com/kinfkong/zhizi-open-api）
import { ZHIzi_BASE, buildArgs } from './config.js';

async function call(path, { method = 'GET', token, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(ZHIzi_BASE + path, {
    signal: AbortSignal.timeout(25000),
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try { detail = JSON.stringify(JSON.parse(text)); } catch {}
    const err = new Error(`智子接口 ${path} 失败 (HTTP ${res.status})：${detail}`);
    err.status = res.status;
    throw err;
  }
  try { return JSON.parse(text); } catch { return text; }
}

export function sendCode({ phone, email, type = 'fast_login' }) {
  if (phone) return call('/api/cluster/account/send-code', { method: 'POST', body: { phone, type } });
  if (email) return call('/api/cluster/account/send-code', { method: 'POST', body: { email, type } });
  throw new Error('sendCode 需要 phone 或 email');
}

export function fastLogin({ phone, email, verificationCode }) {
  if (phone) return call('/api/cluster/account/fast-login', { method: 'POST', body: { phone, verificationCode } });
  if (email) return call('/api/cluster/account/fast-login', { method: 'POST', body: { email, verificationCode } });
  throw new Error('fastLogin 需要 phone 或 email');
}

export function loginWithPassword({ email, password }) {
  return call('/api/cluster/account/login', { method: 'POST', body: { email, password } });
}

export function me(token) {
  return call('/api/cluster/account/me', { token });
}

export function fetchSocketToken(token, args = buildArgs()) {
  return call('/api/cluster/account/fetch-socketio-token', { method: 'POST', token, body: { args } });
}

export function balance(token) {
  return call('/api/cluster/balance', { token });
}

export function usages(token, { page = 0, pageSize = 20, finished = true } = {}) {
  const q = new URLSearchParams({ page, pageSize, finished });
  return call(`/api/cluster/usage/my-usages?${q}`, { token });
}
