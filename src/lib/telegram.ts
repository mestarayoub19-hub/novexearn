export type TelegramWebApp = {
  initData?: string;
  initDataUnsafe?: Record<string, any>;
  version?: string;
  platform?: string;
  colorScheme?: string;
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  disableVerticalSwipes?: () => void;
  openLink?: (url: string, options?: { try_instant_view?: boolean }) => void;
  openTelegramLink?: (url: string) => void;
  showAlert?: (message: string) => void;
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
    selectionChanged?: () => void;
  };
};

export function getTelegram(): TelegramWebApp | null {
  const w = window as any;
  const tg = w?.Telegram?.WebApp as TelegramWebApp | undefined;
  if (!tg || typeof tg.initData !== 'string') return null;
  return tg;
}

export function isTelegramEnvironment() {
  return Boolean(getTelegram()?.initData);
}

export function initTelegram(): TelegramWebApp | null {
  const tg = getTelegram();
  if (!tg) return null;
  try {
    tg.ready?.();
    tg.expand?.();
    tg.setHeaderColor?.('#070b1f');
    tg.setBackgroundColor?.('#05081a');
    tg.disableVerticalSwipes?.();
  } catch {
    /* older Telegram clients may not support every method */
  }
  return tg;
}

export function haptic(kind: 'light' | 'medium' | 'heavy' | 'success' | 'error' | 'warning' = 'light') {
  const tg = getTelegram();
  try {
    if (kind === 'success' || kind === 'error' || kind === 'warning') tg?.HapticFeedback?.notificationOccurred?.(kind);
    else tg?.HapticFeedback?.impactOccurred?.(kind);
  } catch {
    /* noop */
  }
}

export function openExternal(url: string) {
  const tg = getTelegram();
  try {
    if (tg?.openLink) {
      tg.openLink(url);
      return;
    }
  } catch {
    /* fall through */
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function tgShare(url: string) {
  const tg = getTelegram();
  try {
    if (tg?.openTelegramLink) {
      tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(url)}`);
      return;
    }
  } catch {
    /* fall through */
  }
  window.open(`https://t.me/share/url?url=${encodeURIComponent(url)}`, '_blank', 'noopener,noreferrer');
}
