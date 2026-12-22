import { describe, expect, it } from 'vitest';
import {
  createTeamAccessToken,
  getAuthenticatedAdmin,
  hashPassword,
  pkceChallengeS256,
  sanitizeJsonValue,
  signToken,
  verifyPassword,
  verifyTeamAccessToken,
  type AppEnv,
} from './_auth';
import {
  MAX_ROSTER_SIZE,
  readBoundedJson,
  sanitizeRosterInput,
} from './_helpers';

const TEST_SECRET = '0123456789abcdef0123456789abcdef';

describe('Cloudflare Functions auth & security controls', () => {
  it('hashes and verifies team passwords with salted PBKDF2-SHA256 and bounds length', async () => {
    const hash1 = await hashPassword('indoorSoccer2027!');
    const hash2 = await hashPassword('indoorSoccer2027!');
    expect(hash1).toMatch(/^pbkdf2\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(hash1).not.toBe(hash2); // unique random salt every time

    expect(await verifyPassword('indoorSoccer2027!', hash1)).toBe(true);
    expect(await verifyPassword('wrongPassword', hash1)).toBe(false);
    // Oversized passwords are rejected immediately before PBKDF2 CPU work
    expect(await verifyPassword('a'.repeat(129), hash1)).toBe(false);
    // Missing hash runs timing-equalized dummy check and returns false
    expect(await verifyPassword('anything', null)).toBe(false);
  });

  it('fails closed when SESSION_SECRET is missing or too short', async () => {
    const emptyEnv: AppEnv = {};
    const shortEnv: AppEnv = { SESSION_SECRET: 'short' };
    expect(await createTeamAccessToken('TEAM-U13', 'team', 1, emptyEnv)).toBeNull();
    expect(await createTeamAccessToken('TEAM-U13', 'team', 1, shortEnv)).toBeNull();
  });

  it('enforces team scope and instant token_version revocation on password reset', async () => {
    const env: AppEnv = { SESSION_SECRET: TEST_SECRET };
    const tokenV1 = await createTeamAccessToken('TEAM-U13', 'team', 1, env);
    expect(tokenV1).not.toBeNull();

    // Valid for TEAM-U13 at version 1
    expect(await verifyTeamAccessToken(tokenV1!, 'TEAM-U13', 1, env)).not.toBeNull();

    // Rejected for a different team code
    expect(await verifyTeamAccessToken(tokenV1!, 'OTHER-TEAM', 1, env)).toBeNull();

    // Immediately revoked when password reset increments token_version to 2
    expect(await verifyTeamAccessToken(tokenV1!, 'TEAM-U13', 2, env)).toBeNull();

    // Rejected if signature is tampered
    const tampered = `${tokenV1!.slice(0, -2)}AA`;
    expect(await verifyTeamAccessToken(tampered, 'TEAM-U13', 1, env)).toBeNull();
  });

  it('fails closed for Admin auth when ADMIN_EMAILS is unset or email is not allowlisted', async () => {
    const validCookieToken = await signToken(
      { email: 'coach@example.com', exp: Math.floor(Date.now() / 1000) + 3600 },
      TEST_SECRET,
    );
    const req = new Request('https://example.com/api/admin/teams', {
      headers: { Cookie: `subline_admin_session=${encodeURIComponent(validCookieToken)}` },
    });

    // Empty ADMIN_EMAILS must NEVER grant admin
    expect(await getAuthenticatedAdmin(req, { SESSION_SECRET: TEST_SECRET })).toBeNull();

    // Different email in ADMIN_EMAILS must reject
    expect(
      await getAuthenticatedAdmin(req, {
        SESSION_SECRET: TEST_SECRET,
        ADMIN_EMAILS: 'other@example.com',
      }),
    ).toBeNull();

    // Matching email in ADMIN_EMAILS succeeds
    const admin = await getAuthenticatedAdmin(req, {
      SESSION_SECRET: TEST_SECRET,
      ADMIN_EMAILS: 'Coach@Example.com,second@example.com',
    });
    expect(admin?.email).toBe('coach@example.com');
  });

  it('strips prototype-polluting keys recursively from untrusted JSON payloads', () => {
    const malicious = JSON.parse(
      '{"teamName":"Demo","__proto__":{"polluted":true},"nested":{"constructor":{"x":1},"ok":42}}',
    ) as Record<string, unknown>;
    const clean = sanitizeJsonValue(malicious) as Record<string, Record<string, unknown>>;
    expect(Object.prototype.hasOwnProperty.call(clean, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(clean.nested, 'constructor')).toBe(false);
    expect(clean.nested.ok).toBe(42);
  });

  it('enforces payload size limits and strips pollution in readBoundedJson', async () => {
    const oversizedReq = new Request('https://example.com/api/teams/TEAM-1', {
      method: 'PUT',
      body: JSON.stringify({ data: 'x'.repeat(2048) }),
    });
    const oversizedRes = await readBoundedJson(oversizedReq, 512);
    expect(oversizedRes.ok).toBe(false);
    expect(oversizedRes.ok ? 200 : oversizedRes.response.status).toBe(413);

    const pollutedReq = new Request('https://example.com/api/teams/TEAM-1', {
      method: 'PUT',
      body: '{"ok":true,"__proto__":{"admin":true}}',
    });
    const pollutedRes = await readBoundedJson<Record<string, unknown>>(pollutedReq, 1024);
    expect(pollutedRes.ok).toBe(true);
    const data = pollutedRes.ok ? pollutedRes.data : {};
    expect(Object.prototype.hasOwnProperty.call(data, '__proto__')).toBe(false);
    expect(data.ok).toBe(true);
  });

  it('bounds and normalizes roster entries in sanitizeRosterInput', () => {
    const raw = Array.from({ length: MAX_ROSTER_SIZE + 10 }, (_, i) => ({
      name: `Player ${i}`,
      number: String(i),
      position: i === 0 ? 'INVALID' : 'DEF',
      canPlayGk: i === 0,
    }));
    const result = sanitizeRosterInput(raw, 1_700_000_000_000);
    expect(result).toHaveLength(MAX_ROSTER_SIZE);
    expect(result[0].position).toBe('FLEX');
    expect(result[0].canPlayGk).toBe(true);
    expect(result[1].position).toBe('DEF');
  });

  it('computes RFC 7636 PKCE S256 challenge deterministically', async () => {
    // RFC 7636 Appendix B test vector
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expected = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    expect(await pkceChallengeS256(verifier)).toBe(expected);
  });
});
