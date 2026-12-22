import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type { AppState } from '../types';
import {
  createSampleRoster,
  formatRosterToBulkText,
  generateTeamCode,
  parseBulkRosterText,
} from '../lib/storage';
import {
  adminCreateTeam,
  adminDeleteTeam,
  adminGetTeam,
  adminListTeams,
  adminUpdateTeam,
  logoutAdmin,
  normalizeTeamCode,
  type AdminTeamSummary,
  type AuthMeResult,
} from '../lib/sync';

interface AdminViewProps {
  authMe: AuthMeResult | null;
  authError: string | null;
  onRefreshAuth: () => Promise<void>;
  onOpenTeam: (teamCode: string, state: AppState) => void;
  onBack: () => void;
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  not_configured:
    'Google OAuth env vars (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET, ADMIN_EMAILS) are not set on Cloudflare Pages yet.',
  oauth_cancelled: 'Google sign-in was canceled.',
  invalid_state: 'Sign-in session expired. Please try again.',
  token_exchange_failed: 'Could not verify Google OAuth code. Double-check your Redirect URI.',
  not_admin: 'That Google account is not listed in ADMIN_EMAILS.',
};

function generateReadablePassword(): string {
  const words = [
    'pitch',
    'turf',
    'goal',
    'volley',
    'kick',
    'striker',
    'keeper',
    'indoor',
    'corner',
    'shield',
    'sprint',
    'midfield',
    'match',
    'squad',
    'rally',
    'bench',
  ];
  const rand = new Uint32Array(3);
  crypto.getRandomValues(rand);
  const w1 = words[rand[0] % words.length];
  const w2 = words[rand[1] % words.length];
  const num = 100 + (rand[2] % 900);
  return `${w1}-${w2}-${num}`;
}

export function AdminView({
  authMe,
  authError,
  onRefreshAuth,
  onOpenTeam,
  onBack,
}: AdminViewProps) {
  const [teams, setTeams] = useState<AdminTeamSummary[]>([]);
  const [loadingTeams, setLoadingTeams] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  // Create Team Form
  const [showCreate, setShowCreate] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [teamCode, setTeamCode] = useState(() => generateTeamCode());
  const [ageBracket, setAgeBracket] = useState('U12 / U13');
  const [facility, setFacility] = useState('Indoor Soccer Arena');
  const [password, setPassword] = useState(() => generateReadablePassword());
  const [rosterText, setRosterText] = useState('');
  const [creating, setCreating] = useState(false);

  // Share banner after creating or resetting password
  const [shareBanner, setShareBanner] = useState<{
    teamName: string;
    teamCode: string;
    password?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Edit Team modal state
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editBracket, setEditBracket] = useState('');
  const [editFacility, setEditFacility] = useState('');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [editRosterText, setEditRosterText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const loadTeams = useCallback(async () => {
    setLoadingTeams(true);
    setApiError(null);
    const res = await adminListTeams();
    setLoadingTeams(false);
    if (res.ok) {
      setTeams(res.teams);
    } else {
      setApiError(res.error ?? 'Could not load teams.');
    }
  }, []);

  useEffect(() => {
    if (!authMe?.isAdmin) return;
    let cancelled = false;
    void adminListTeams().then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setTeams(res.teams);
      } else {
        setApiError(res.error ?? 'Could not load teams.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authMe?.isAdmin]);

  const handleCopyInvite = async (info: {
    teamName: string;
    teamCode: string;
    password?: string;
  }) => {
    const shareUrl = `${window.location.origin}/?team=${encodeURIComponent(info.teamCode)}`;
    const lines = [
      `SubLine Indoor Soccer — ${info.teamName}`,
      `Link: ${shareUrl}`,
      `Team Code: ${info.teamCode}`,
      ...(info.password ? [`Team Password: ${info.password}`] : []),
    ];
    const msg = lines.join('\n');
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedKey(info.teamCode);
      setTimeout(() => setCopiedKey(null), 2500);
    } catch {
      window.prompt('Copy invite message:', msg);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError(null);
    const parsedRoster = parseBulkRosterText(rosterText);
    setCreating(true);
    const res = await adminCreateTeam({
      teamName: teamName.trim(),
      teamCode: normalizeTeamCode(teamCode),
      ageBracket: ageBracket.trim(),
      facility: facility.trim(),
      password: password.trim(),
      roster: parsedRoster,
    });
    setCreating(false);

    if (!res.ok || !res.team) {
      setApiError(res.error ?? 'Failed to create team.');
      return;
    }

    setShareBanner({
      teamName: res.team.teamName,
      teamCode: res.team.teamCode,
      password: password.trim(),
    });
    setShowCreate(false);
    setTeamName('');
    setTeamCode(generateTeamCode());
    setPassword(generateReadablePassword());
    setRosterText('');
    await loadTeams();
  };

  const handleStartEdit = async (summary: AdminTeamSummary) => {
    setApiError(null);
    const res = await adminGetTeam(summary.teamCode);
    if (!res.ok || !res.state) {
      setApiError(res.error ?? 'Could not load team details.');
      return;
    }
    setEditingCode(summary.teamCode);
    setEditName(res.state.settings.teamName);
    setEditBracket(res.state.settings.ageBracket);
    setEditFacility(res.state.settings.facility);
    setEditNewPassword('');
    setEditRosterText(formatRosterToBulkText(res.state.roster));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCode) return;
    setSavingEdit(true);
    setApiError(null);
    const res = await adminUpdateTeam(editingCode, {
      teamName: editName.trim(),
      ageBracket: editBracket.trim(),
      facility: editFacility.trim(),
      newPassword: editNewPassword.trim() || undefined,
      roster: parseBulkRosterText(editRosterText),
    });
    setSavingEdit(false);

    if (!res.ok) {
      setApiError(res.error ?? 'Failed to update team.');
      return;
    }
    if (editNewPassword.trim()) {
      setShareBanner({
        teamName: editName.trim(),
        teamCode: editingCode,
        password: editNewPassword.trim(),
      });
    }
    setEditingCode(null);
    await loadTeams();
  };

  const handleOpenTeamAsAdmin = async (code: string) => {
    setApiError(null);
    const res = await adminGetTeam(code);
    if (res.ok && res.state) {
      onOpenTeam(code, res.state);
    } else {
      setApiError(res.error ?? 'Could not open team.');
    }
  };

  const handleDelete = async (code: string, name: string) => {
    if (!window.confirm(`Delete "${name}" (${code}) and all its game history from D1?`)) return;
    const res = await adminDeleteTeam(code);
    if (res.ok) {
      await loadTeams();
    } else {
      setApiError(res.error ?? 'Could not delete team.');
    }
  };

  const handleSignOut = async () => {
    const provider = authMe?.provider;
    await logoutAdmin();
    if (provider === 'cloudflare-access') {
      window.location.assign('/cdn-cgi/access/logout');
      return;
    }
    await onRefreshAuth();
  };

  const showZeroTrustLogin = Boolean(authMe?.cloudflareAccessConfigured);
  const showGoogleLogin = Boolean(authMe?.googleAuthConfigured || !showZeroTrustLogin);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="row-between">
        <button type="button" className="btn btn-sm btn-ghost" onClick={onBack}>
          <ArrowLeft size={15} />
          Back
        </button>
        {authMe?.isAdmin && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => void handleSignOut()}>
            <LogOut size={14} />
            Sign Out
          </button>
        )}
      </div>

      {/* NOT SIGNED IN AS ADMIN -> AUTH GATE */}
      {!authMe?.isAdmin ? (
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <ShieldCheck size={20} style={{ color: 'var(--keeper-bright)' }} />
              Admin Portal
            </h2>
            <span className="pos-badge GK">
              {showZeroTrustLogin && !authMe?.googleAuthConfigured ? 'Zero Trust' : 'Admin Auth'}
            </span>
          </div>

          <p className="card-hint">
            Sign in with your authorized admin account to create teams, assign passwords, manage
            rosters, and generate share links for coaches and parents.
          </p>

          {authError && (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--coral-soft)',
                color: 'var(--coral-bright)',
                fontSize: 13,
              }}
            >
              {AUTH_ERROR_MESSAGES[authError] ?? `Sign-in error: ${authError}`}
            </div>
          )}

          {showZeroTrustLogin && (
            <a
              id="btn-cf-access-admin-login"
              href="/admin"
              className="btn btn-primary btn-lg btn-full"
              style={{ textDecoration: 'none' }}
            >
              Sign in with Cloudflare Access
            </a>
          )}

          {showGoogleLogin && (
            <a
              id="btn-google-admin-login"
              href="/api/auth/google/login"
              className={`btn ${showZeroTrustLogin ? 'btn-secondary' : 'btn-primary'} btn-lg btn-full`}
              style={{ textDecoration: 'none' }}
            >
              Sign in with Google
            </a>
          )}

          {authMe && !authMe.available && (
            <p className="card-hint" style={{ fontSize: 12 }}>
              Running in local Vite dev mode without Cloudflare Pages Functions. Deploy to
              Cloudflare Pages (or run <code className="mono">npm run cf:dev</code>) to activate
              live admin auth and D1 teams.
            </p>
          )}

          {authMe?.available && !authMe.googleAuthConfigured && !authMe.cloudflareAccessConfigured && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-base)',
                border: '1px solid var(--border-medium)',
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              <strong>One-time Cloudflare Pages env setup:</strong>
              <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                <li>
                  <code className="mono">GOOGLE_CLIENT_ID</code> &amp;{' '}
                  <code className="mono">GOOGLE_CLIENT_SECRET</code>
                </li>
                <li>
                  <code className="mono">ADMIN_EMAILS</code> (your admin email)
                </li>
                <li>
                  <code className="mono">SESSION_SECRET</code> (32+ random chars)
                </li>
              </ul>
            </div>
          )}
        </section>
      ) : (
        <>
          {/* SIGNED-IN ADMIN HEADER */}
          <section className="card">
            <div className="row-between">
              <div>
                <h2 className="card-title">
                  <ShieldCheck size={18} style={{ color: 'var(--emerald-bright)' }} />
                  Team Admin
                </h2>
                <div className="text-muted" style={{ fontSize: 12 }}>
                  Signed in as <strong>{authMe.email}</strong>
                </div>
              </div>
              <div className="row-gap" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label="Refresh teams"
                  onClick={() => void loadTeams()}
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  id="btn-new-team-toggle"
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => setShowCreate((v) => !v)}
                >
                  <Plus size={15} />
                  {showCreate ? 'Close' : 'New Team'}
                </button>
              </div>
            </div>

            {apiError && (
              <div
                role="alert"
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--coral-soft)',
                  color: 'var(--coral-bright)',
                  fontSize: 13,
                }}
              >
                {apiError}
              </div>
            )}

            {shareBanner && (
              <div
                style={{
                  padding: '12px',
                  borderRadius: 12,
                  background: 'var(--emerald-soft)',
                  border: '1px solid rgba(16, 185, 129, 0.4)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--emerald-bright)' }}>
                  Ready to share: {shareBanner.teamName}
                </div>
                <div className="mono" style={{ fontSize: 13 }}>
                  Code: <strong>{shareBanner.teamCode}</strong>
                  {shareBanner.password && (
                    <>
                      {' '}
                      · Password: <strong>{shareBanner.password}</strong>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void handleCopyInvite(shareBanner)}
                >
                  {copiedKey === shareBanner.teamCode ? <Check size={14} /> : <Copy size={14} />}
                  {copiedKey === shareBanner.teamCode
                    ? 'Copied Invite Message!'
                    : 'Copy Invite Link & Password for Parents'}
                </button>
              </div>
            )}
          </section>

          {/* CREATE NEW TEAM FORM */}
          {showCreate && (
            <section className="card">
              <h3 className="card-title">Create Password-Protected Team</h3>
              <form
                onSubmit={(e) => void handleCreateTeam(e)}
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div className="field-group">
                  <label className="field-label" htmlFor="admin-team-name">
                    Team Name
                  </label>
                  <input
                    id="admin-team-name"
                    className="input"
                    required
                    placeholder="e.g. Apex U13 Strikers"
                    value={teamName}
                    onChange={(e) => setTeamName(e.target.value)}
                  />
                </div>

                <div className="field-grid">
                  <div className="field-group">
                    <label className="field-label" htmlFor="admin-team-code">
                      Team Code
                    </label>
                    <input
                      id="admin-team-code"
                      className="input mono"
                      required
                      value={teamCode}
                      onChange={(e) => setTeamCode(normalizeTeamCode(e.target.value))}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="admin-team-pass">
                      Team Password (6+ chars)
                    </label>
                    <input
                      id="admin-team-pass"
                      className="input mono"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field-grid">
                  <div className="field-group">
                    <label className="field-label" htmlFor="admin-team-bracket">
                      Age Bracket
                    </label>
                    <input
                      id="admin-team-bracket"
                      className="input"
                      value={ageBracket}
                      onChange={(e) => setAgeBracket(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="admin-team-facility">
                      Facility
                    </label>
                    <input
                      id="admin-team-facility"
                      className="input"
                      value={facility}
                      onChange={(e) => setFacility(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field-group">
                  <div className="row-between">
                    <label className="field-label" htmlFor="admin-roster-bulk">
                      Initial Roster (one player per line: # Name POS GK)
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      style={{ minHeight: 26, fontSize: 11 }}
                      onClick={() => setRosterText(formatRosterToBulkText(createSampleRoster()))}
                    >
                      <Sparkles size={12} />
                      Sample 12
                    </button>
                  </div>
                  <textarea
                    id="admin-roster-bulk"
                    className="input mono"
                    rows={6}
                    style={{ height: 'auto', padding: 10, fontSize: 13, lineHeight: 1.5 }}
                    placeholder={'1 Liam DEF GK\n4 Noah DEF\n7 Lucas MID\n11 Caleb FWD'}
                    value={rosterText}
                    onChange={(e) => setRosterText(e.target.value)}
                  />
                  <span className="text-muted" style={{ fontSize: 11 }}>
                    Detected {parseBulkRosterText(rosterText).length} players
                  </span>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary btn-lg btn-full"
                  disabled={creating || !teamName.trim() || password.trim().length < 6}
                >
                  {creating ? 'Creating Team...' : 'Create Team & Generate Share Link'}
                </button>
              </form>
            </section>
          )}

          {/* EXISTING TEAMS LIST */}
          <section className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Users size={17} />
                Teams ({teams.length})
              </h3>
            </div>

            {loadingTeams ? (
              <p className="card-hint">Loading teams from D1...</p>
            ) : teams.length === 0 ? (
              <div className="empty-state">
                <Users size={26} />
                <p className="card-hint">
                  No teams created yet. Tap <strong>New Team</strong> above to create your first
                  password-protected squad.
                </p>
              </div>
            ) : (
              <div className="roster-list">
                {teams.map((t) => (
                  <div
                    key={t.teamCode}
                    className="roster-row"
                    style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}
                  >
                    <div className="row-between">
                      <div>
                        <div className="player-name" style={{ fontSize: 15 }}>
                          {t.teamName}
                        </div>
                        <div className="text-muted" style={{ fontSize: 12 }}>
                          <span className="mono">{t.teamCode}</span> · {t.playerCount} players ·{' '}
                          {t.gameCount} games
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void handleOpenTeamAsAdmin(t.teamCode)}
                      >
                        <ExternalLink size={13} />
                        Open
                      </button>
                    </div>

                    <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ flex: 1 }}
                        onClick={() => void handleCopyInvite({ teamName: t.teamName, teamCode: t.teamCode })}
                      >
                        {copiedKey === t.teamCode ? <Check size={13} /> : <Copy size={13} />}
                        {copiedKey === t.teamCode ? 'Copied Link!' : 'Copy Link'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ flex: 1 }}
                        onClick={() => void handleStartEdit(t)}
                      >
                        <Edit3 size={13} />
                        Edit / Pass
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        aria-label={`Delete ${t.teamName}`}
                        onClick={() => void handleDelete(t.teamCode, t.teamName)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* EDIT TEAM / RESET PASSWORD SHEET */}
          {editingCode && (
            <div className="sheet-backdrop" onClick={() => setEditingCode(null)}>
              <div
                className="sheet-panel"
                role="dialog"
                aria-modal="true"
                aria-label={`Edit ${editingCode}`}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="sheet-handle" />
                <h3 className="card-title">
                  <KeyRound size={17} />
                  Edit Team ({editingCode})
                </h3>
                <form
                  onSubmit={(e) => void handleSaveEdit(e)}
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <div className="field-group">
                    <label className="field-label" htmlFor="edit-team-name">
                      Team Name
                    </label>
                    <input
                      id="edit-team-name"
                      className="input"
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                    />
                  </div>
                  <div className="field-grid">
                    <div className="field-group">
                      <label className="field-label" htmlFor="edit-age-bracket">
                        Age Bracket
                      </label>
                      <input
                        id="edit-age-bracket"
                        className="input"
                        value={editBracket}
                        onChange={(e) => setEditBracket(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="edit-reset-password">
                        Reset Password (optional)
                      </label>
                      <input
                        id="edit-reset-password"
                        className="input mono"
                        placeholder="Leave blank to keep"
                        value={editNewPassword}
                        onChange={(e) => setEditNewPassword(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="edit-facility">
                      Facility
                    </label>
                    <input
                      id="edit-facility"
                      className="input"
                      value={editFacility}
                      onChange={(e) => setEditFacility(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="edit-roster">
                      Roster (# Name POS GK)
                    </label>
                    <textarea
                      id="edit-roster"
                      className="input mono"
                      rows={6}
                      style={{ height: 'auto', padding: 10, fontSize: 13, lineHeight: 1.5 }}
                      value={editRosterText}
                      onChange={(e) => setEditRosterText(e.target.value)}
                    />
                  </div>
                  <div className="field-grid">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setEditingCode(null)}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={savingEdit}>
                      {savingEdit ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
