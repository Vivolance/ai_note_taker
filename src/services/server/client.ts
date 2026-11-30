import type { SQLiteDatabase } from 'expo-sqlite';

import { getSecret } from '@/data/secrets';
import { getSettings } from '@/data/settings-repo';
import { AppError, toUserMessage } from '@/lib/errors';

import { joinUrl, parseServerUrl } from './url';

export interface ServerConnection {
  baseUrl: string;
  /** Optional token, sent as "Authorization: Bearer <token>". */
  token: string | null;
}

export interface ServerRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

/** The configured server, or null when none is set. */
export async function getServerConnection(db: SQLiteDatabase): Promise<ServerConnection | null> {
  const { serverUrl } = await getSettings(db);
  if (!serverUrl) return null;
  return { baseUrl: serverUrl, token: await getSecret('server') };
}

function unreachableMessage(baseUrl: string): string {
  const parsed = parseServerUrl(baseUrl);
  if (parsed.ok && parsed.value.isLoopback) {
    return `Couldn’t reach ${baseUrl}. On a phone, “${parsed.value.host}” is the phone itself. Use your computer’s Wi-Fi address instead.`;
  }
  if (parsed.ok && !parsed.value.isLocalNetwork) {
    return `Couldn’t reach ${parsed.value.host}. Check the phone’s internet connection and that the address is correct.`;
  }
  return (
    `Couldn’t reach ${baseUrl}. Check that the server is running and listening on all interfaces (0.0.0.0, not 127.0.0.1), ` +
    'that the phone is on the same Wi-Fi, and that the computer’s firewall allows the port.'
  );
}

/**
 * Sends a request to the user's server, or to the OpenAI-compatible AI service
 * chosen for minutes. Adds the access token or API key and a timeout,
 * and turns network failures into actionable AppErrors. HTTP error statuses
 * are returned, not thrown, so callers decide what each status means.
 */
export async function serverFetch(
  connection: ServerConnection,
  path = '',
  options: ServerRequestOptions = {},
): Promise<Response> {
  const { timeoutMs = 15_000, headers, ...init } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(joinUrl(connection.baseUrl, path), {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(connection.token ? { Authorization: `Bearer ${connection.token}` } : {}),
        ...headers,
      },
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AppError('network', `${connection.baseUrl} didn’t respond within ${Math.round(timeoutMs / 1000)} s.`, {
        cause: error,
      });
    }
    throw new AppError('network', unreachableMessage(connection.baseUrl), { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

export interface ConnectionTestResult {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  message: string;
}

/** Checks the server answers at all. Any HTTP response (even 404) proves it is reachable. */
export async function testServerConnection(connection: ServerConnection): Promise<ConnectionTestResult> {
  const started = Date.now();
  try {
    const response = await serverFetch(connection, '', { timeoutMs: 8_000 });
    const latencyMs = Date.now() - started;
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        status: response.status,
        latencyMs,
        message: `Reached the server, but it refused access (HTTP ${response.status}). Check the access token.`,
      };
    }
    return { ok: true, status: response.status, latencyMs, message: `Connected · HTTP ${response.status} · ${latencyMs} ms` };
  } catch (error) {
    return { ok: false, status: null, latencyMs: Date.now() - started, message: toUserMessage(error) };
  }
}
