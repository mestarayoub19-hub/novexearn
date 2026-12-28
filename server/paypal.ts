import { config } from './config';

/**
 * PayPal Payouts helper. Only used when PAYPAL_CLIENT_ID + PAYPAL_CLIENT_SECRET
 * are configured AND the admin explicitly requests a live payout.
 * PAYPAL_ENV=live switches from sandbox (default) to the live API.
 */
function apiBase() {
  return process.env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

export async function sendPaypalPayout(input: { email: string; amountMicros: number; note: string; requestId: string }) {
  const { clientId, clientSecret } = config.paypal;
  if (!clientId || !clientSecret) throw new Error('PayPal credentials are not configured on the server.');

  const tokenRes = await fetch(`${apiBase()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!tokenRes.ok) throw new Error(`PayPal OAuth failed (HTTP ${tokenRes.status})`);
  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) throw new Error('PayPal OAuth returned no access token');

  const value = (input.amountMicros / 1_000_000).toFixed(2);
  const payoutRes = await fetch(`${apiBase()}/v1/payments/payouts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenData.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender_batch_header: {
        sender_batch_id: input.requestId.slice(0, 30),
        email_subject: 'NOVEX EARN payout',
        email_message: input.note,
      },
      items: [
        {
          recipient_type: 'EMAIL',
          amount: { value, currency_code: 'USD' },
          note: input.note.slice(0, 255),
          receiver: input.email,
          sender_item_id: input.requestId.slice(0, 30),
          recipient_wallet: 'PAYPAL',
        },
      ],
    }),
  });
  if (!payoutRes.ok) {
    const text = await payoutRes.text().catch(() => '');
    throw new Error(`PayPal payout failed (HTTP ${payoutRes.status}): ${text.slice(0, 240)}`);
  }
  const data = (await payoutRes.json()) as { batch_header?: { payout_batch_id?: string; batch_status?: string } };
  return {
    batchId: String(data?.batch_header?.payout_batch_id || ''),
    status: String(data?.batch_header?.batch_status || 'PENDING'),
  };
}
