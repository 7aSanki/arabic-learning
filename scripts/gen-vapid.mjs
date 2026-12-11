// Generates a VAPID key pair for Web Push and writes it into .dev.vars (gitignored).
// For production: wrangler pages secret put VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = b64u(await crypto.subtle.exportKey('raw', keys.publicKey));
const priv = (await crypto.subtle.exportKey('jwk', keys.privateKey)).d;

const file = '.dev.vars';
let text = existsSync(file) ? readFileSync(file, 'utf8') : readFileSync('.dev.vars.example', 'utf8');
const set = (k, v) => { text = new RegExp(`^${k}=.*$`, 'm').test(text) ? text.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`) : `${text.trimEnd()}\n${k}=${v}\n`; };
set('VAPID_PUBLIC_KEY', pub);
set('VAPID_PRIVATE_KEY', priv);
writeFileSync(file, text);
console.log(`VAPID keys written to ${file} (public key: ${pub.slice(0, 16)}…). Never commit this file.`);
