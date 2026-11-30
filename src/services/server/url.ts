/**
 * Parsing and diagnostics for the user-configured server address. Pure, so it
 * is unit-tested; no reliance on the runtime's URL implementation.
 */

export interface ParsedServerUrl {
  /** Normalized base URL without a trailing slash, e.g. "http://192.168.1.20:8038". */
  url: string;
  protocol: 'http' | 'https';
  host: string;
  port: number | null;
  /** Points at the phone itself (localhost, 127.x, ::1, 0.0.0.0). */
  isLoopback: boolean;
  /** Private LAN / VPN address, .local name or bare machine name. */
  isLocalNetwork: boolean;
}

export type ParseServerUrlResult = { ok: true; value: ParsedServerUrl } | { ok: false; error: string };

const EXAMPLE = 'http://192.168.1.20:8038';
const URL_PATTERN = /^(https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(\/[^\s?#]*)?$/i;

const LOCAL_NETWORK_PATTERNS = [
  /^10\./,
  /^192\.168\./,
  /^172\.(?:1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  // 100.64.0.0/10: carrier-grade NAT range used by VPNs such as Tailscale.
  /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /\.local$/,
  /^\[f[cd][0-9a-f]{2}:/,
  /^\[fe80:/,
];

function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '[::1]' || host === '0.0.0.0';
}

export function parseServerUrl(input: string): ParseServerUrlResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, error: 'Enter the server address.' };

  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(trimmed)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https') {
    return { ok: false, error: 'Only http:// and https:// addresses are supported.' };
  }

  const match = URL_PATTERN.exec(scheme ? trimmed : `http://${trimmed}`);
  if (!match) return { ok: false, error: `That doesn’t look like a server address. Example: ${EXAMPLE}` };

  const protocol = match[1].toLowerCase() as 'http' | 'https';
  const host = match[2].toLowerCase();
  if (!host.startsWith('[') && host.split('.').some((label) => label === '' || label.startsWith('-'))) {
    return { ok: false, error: `That doesn’t look like a server address. Example: ${EXAMPLE}` };
  }

  const port = match[3] ? Number(match[3]) : null;
  if (port !== null && (port < 1 || port > 65535)) return { ok: false, error: 'The port must be between 1 and 65535.' };

  const path = (match[4] ?? '').replace(/\/+$/, '');
  const isLoopback = isLoopbackHost(host);
  const isBareName = !host.includes('.') && !host.startsWith('[');

  return {
    ok: true,
    value: {
      url: `${protocol}://${host}${port !== null ? `:${port}` : ''}${path}`,
      protocol,
      host,
      port,
      isLoopback,
      isLocalNetwork: !isLoopback && (isBareName || LOCAL_NETWORK_PATTERNS.some((pattern) => pattern.test(host))),
    },
  };
}

/** Plain-language warnings about addresses that will not work from a phone. */
export function connectionWarnings(parsed: ParsedServerUrl): string[] {
  const warnings: string[] = [];
  const port = parsed.port ?? (parsed.protocol === 'https' ? 443 : 80);
  if (parsed.isLoopback) {
    warnings.push(
      `On a phone, “${parsed.host}” means the phone itself, not your computer. Use your computer’s Wi-Fi address instead (e.g. ${EXAMPLE}). ` +
        `It only works as-is in the iOS Simulator, or on an Android phone connected by USB after running “adb reverse tcp:${port} tcp:${port}”. ` +
        `In the Android emulator, use 10.0.2.2.`,
    );
  } else if (parsed.protocol === 'http' && !parsed.isLocalNetwork) {
    warnings.push(
      'Plain http:// to an address outside your local network is unencrypted, and iOS blocks it. Use an https:// address (for example from a tunnel).',
    );
  }
  return warnings;
}

/** Joins a base URL and a relative path with exactly one slash. */
export function joinUrl(base: string, path: string): string {
  const cleanPath = path.replace(/^\/+/, '');
  return cleanPath ? `${base.replace(/\/+$/, '')}/${cleanPath}` : base;
}
