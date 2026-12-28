import path from 'node:path';

const env = process.env;

export const config = {
  port: Number(env.PORT) || 3000,
  dataDir: env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.resolve(process.cwd(), 'data'),
  distDir: path.resolve(process.cwd(), 'dist'),
  telegramBotToken: (env.TELEGRAM_BOT_TOKEN || '').trim(),
  adminPassword: (env.ADMIN_PASSWORD || '').trim(),
  demoAdminPasscode: (env.DEMO_ADMIN_PASSCODE || 'novex-admin').trim(),
  telegramAuthMaxAgeSeconds: Number(env.TELEGRAM_AUTH_MAX_AGE) || 86400,
  adProvider: {
    name: (env.AD_PROVIDER_NAME || '').trim(),
    url: (env.AD_PROVIDER_URL || '').trim(),
    postbackSecret: (env.AD_PROVIDER_POSTBACK_SECRET || '').trim(),
  },
  paymentProvider: (env.PAYMENT_PROVIDER || '').trim(),
  paypal: {
    clientId: (env.PAYPAL_CLIENT_ID || '').trim(),
    clientSecret: (env.PAYPAL_CLIENT_SECRET || '').trim(),
  },
  publicUrl: (env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
  sessionTtlDays: 30,
};

export type Capabilities = {
  telegram: boolean;
  adsProviderConnected: boolean;
  adProviderName: string;
  paypalConfigured: boolean;
  paymentIntegration: boolean;
  paymentProvider: string;
  adminPasswordConfigured: boolean;
  ledgerMode: 'demo';
};

export function capabilities(): Capabilities {
  const adsProviderConnected = Boolean(config.adProvider.url && config.adProvider.postbackSecret);
  const paypalConfigured = Boolean(config.paypal.clientId && config.paypal.clientSecret);
  const paymentIntegration = Boolean(config.paymentProvider || paypalConfigured);
  return {
    telegram: Boolean(config.telegramBotToken),
    adsProviderConnected,
    adProviderName: config.adProvider.name || (adsProviderConnected ? 'custom' : ''),
    paypalConfigured,
    paymentIntegration,
    paymentProvider: config.paymentProvider || (paypalConfigured ? 'paypal' : ''),
    adminPasswordConfigured: Boolean(config.adminPassword),
    ledgerMode: 'demo',
  };
}
