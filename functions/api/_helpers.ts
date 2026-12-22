import { normalizeCode, sanitizeJsonValue } from './_auth';

export const DEFAULT_FACILITY = 'Indoor Soccer Arena';
export const MAX_ROSTER_SIZE = 60;
export const MAX_HISTORY_SIZE = 150;
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;

export interface RawRosterEntry {
  id?: string;
  name?: string;
  number?: string;
  position?: 'DEF' | 'MID' | 'FWD' | 'FLEX' | string;
  canPlayGk?: boolean;
  active?: boolean;
}

export interface SanitizedRosterEntry {
  id: string;
  name: string;
  number: string;
  position: 'DEF' | 'MID' | 'FWD' | 'FLEX';
  canPlayGk: boolean;
  active: boolean;
}

const VALID_POSITIONS = new Set(['DEF', 'MID', 'FWD', 'FLEX']);

export function dbUnavailableResponse(): Response {
  return Response.json({ error: 'Service temporarily unavailable.' }, { status: 503 });
}

export function authConfigUnavailableResponse(): Response {
  return Response.json({ error: 'Service temporarily unavailable.' }, { status: 503 });
}

/**
 * Safely parse a bounded JSON request body and recursively strip prototype-polluting keys.
 * Checks Content-Length up front and verifies actual byte length before parsing.
 */
export async function readBoundedJson<T>(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const contentLength = Number(request.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return {
      ok: false,
      response: Response.json({ error: 'Request payload too large.' }, { status: 413 }),
    };
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: Response.json({ error: 'Invalid request body.' }, { status: 400 }),
    };
  }

  if (new TextEncoder().encode(rawText).byteLength > maxBytes) {
    return {
      ok: false,
      response: Response.json({ error: 'Request payload too large.' }, { status: 413 }),
    };
  }

  try {
    const parsed = JSON.parse(rawText) as T;
    if (parsed === null || typeof parsed !== 'object') {
      return {
        ok: false,
        response: Response.json({ error: 'Invalid JSON payload.' }, { status: 400 }),
      };
    }
    return { ok: true, data: sanitizeJsonValue(parsed) };
  } catch {
    return {
      ok: false,
      response: Response.json({ error: 'Invalid JSON payload.' }, { status: 400 }),
    };
  }
}

/** Normalize and bound roster entries from admin create/update payloads. */
export function sanitizeRosterInput(raw: unknown, now: number): SanitizedRosterEntry[] {
  if (!Array.isArray(raw)) return [];
  return (raw as RawRosterEntry[])
    .slice(0, MAX_ROSTER_SIZE)
    .filter((p) => Boolean(p && String(p.name ?? '').trim().length > 0))
    .map((p, idx) => {
      const pos = String(p.position ?? 'FLEX');
      return {
        id:
          typeof p.id === 'string' && p.id.trim().length > 0
            ? p.id.trim().slice(0, 48)
            : `plr_${now.toString(36)}_${idx}`,
        name: String(p.name).trim().slice(0, 40),
        number: String(p.number ?? '').trim().slice(0, 3),
        position: (VALID_POSITIONS.has(pos) ? pos : 'FLEX') as 'DEF' | 'MID' | 'FWD' | 'FLEX',
        canPlayGk: Boolean(p.canPlayGk),
        active: p.active !== false,
      };
    });
}

/** Generate a cryptographically random fallback team code. */
export function generateSecureTeamCode(prefixSource: string): string {
  const bytes = new Uint16Array(1);
  crypto.getRandomValues(bytes);
  const num = 1000 + (bytes[0] % 9000);
  const prefix = normalizeCode(prefixSource).slice(0, 4) || 'TEAM';
  return normalizeCode(`${prefix}-${num}`);
}
