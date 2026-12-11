// Service worker registration and Web Push subscription (client side).
import { api } from './lib.js';

export function registerServiceWorker() {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('SW registration failed', e));
  }
}

function urlB64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function pushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return { canEnable: false, subscribed: false, status: 'unsupported' };
  if (Notification.permission === 'denied') return { canEnable: false, subscribed: false, status: 'blocked' };
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  return { canEnable: Boolean(reg), subscribed: Boolean(sub), status: reg ? (sub ? 'on' : '') : 'needsInstall' };
}

export async function enablePush(vapidPublicKey) {
  if (!vapidPublicKey) throw Object.assign(new Error('noKey'), { status: 'noKey' });
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw Object.assign(new Error('denied'), { status: 'denied' });
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(vapidPublicKey) }));
  await api('/push/subscribe', { method: 'POST', body: sub.toJSON() });
  return 'enabled';
}
