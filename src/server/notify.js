// Notification triggers: every send is written to notification_log, then pushed
// to each of the user's subscriptions when VAPID keys are configured.
import { newId } from './crypto.js';
import { pushConfigured, sendPush } from './push.js';
import { message, pickLang } from './messages.js';

export async function notify(ctx, userId, { kind, params, url = '/' }) {
  const { env } = ctx;
  const recipient = await env.DB.prepare('SELECT lang FROM users WHERE id = ?').bind(userId).first();
  const lang = pickLang(recipient?.lang);
  const { title, body } = message(lang, kind, params(lang));
  const subs = (await env.DB.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').bind(userId).all()).results;
  const outcomes = [];
  if (!pushConfigured(env)) {
    outcomes.push('logged:no-vapid-keys');
  } else if (subs.length === 0) {
    outcomes.push('logged:no-subscription');
  } else {
    for (const sub of subs) {
      try {
        const status = await sendPush(sub, { title, body, url, kind }, env, ctx.fetch);
        outcomes.push(`sent:${status}`);
        if (status === 404 || status === 410) {
          await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(sub.endpoint).run();
        }
      } catch (err) {
        outcomes.push(`error:${err.message}`);
      }
    }
  }
  const delivery = outcomes.join(',');
  await env.DB.prepare(
    'INSERT INTO notification_log (id, user_id, kind, title, body, delivery, created_at) VALUES (?,?,?,?,?,?,?)',
  ).bind(newId(), userId, kind, title, body, delivery, ctx.now()).run();
  console.log(`[push] ${kind} -> user ${userId}: ${delivery} | ${title}`);
  return delivery;
}
