const apiKey = process.env.PREPCOVE_RESEND_API_KEY || '';
const from = process.env.PREPCOVE_MAIL_FROM || 'PrepCove <no-reply@example.com>';
const replyTo = process.env.PREPCOVE_MAIL_REPLY_TO || '';
const production = process.env.NODE_ENV === 'production';
const endpoint = (process.env.PREPCOVE_RESEND_API || 'https://api.resend.com').replace(/\/$/, '');

export const mailConfigured = () => Boolean(apiKey) || !production;

export async function sendMail({ to, subject, text, html, replyTo: replyHere, attachments }) {
  if (!apiKey) {
    console.log(`[mail, not sent: no PREPCOVE_RESEND_API_KEY] To ${to}: ${subject}\n${text}`);
    return;
  }
  const reply = await fetch(endpoint + '/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: [to], subject, text, html,
      ...(replyHere || replyTo ? { reply_to: replyHere || replyTo } : {}),
      ...(attachments?.length ? { attachments } : {}),
    }),
    signal: AbortSignal.timeout(attachments?.length ? 60_000 : 10_000),
  });
  if (!reply.ok) throw new Error(`Resend answered ${reply.status}: ${(await reply.text()).slice(0, 200)}`);
}
