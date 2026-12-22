import { useState } from 'react';
import { ArrowRight, KeyRound, Play, RotateCcw, ShieldCheck, Sparkles, Users } from 'lucide-react';
import type { AppState } from '../types';
import { normalizeTeamCode, unlockTeamWithPassword, type AuthMeResult } from '../lib/sync';

interface WelcomeViewProps {
  initialTeamCode: string;
  authMe: AuthMeResult | null;
  onEnterDemo: () => void;
  onResetDemo: () => void;
  onUnlockTeam: (teamCode: string, state: AppState) => void;
  onOpenAdmin: () => void;
}

export function WelcomeView({
  initialTeamCode,
  authMe,
  onEnterDemo,
  onResetDemo,
  onUnlockTeam,
  onOpenAdmin,
}: WelcomeViewProps) {
  const [teamCode, setTeamCode] = useState(initialTeamCode);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleJoinTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = normalizeTeamCode(teamCode);
    if (!code) {
      setError('Enter your Team Code (e.g. TEAM-U13).');
      return;
    }
    if (!password.trim()) {
      setError('Enter your Team Password.');
      return;
    }

    setLoading(true);
    setError(null);
    const res = await unlockTeamWithPassword(code, password.trim());
    setLoading(false);

    if (res.ok && res.state) {
      onUnlockTeam(code, res.state);
    } else {
      setError(res.error ?? 'Could not sign into team.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 6 }}>
      {/* HERO / DEMO CARD */}
      <section
        className="card"
        style={{
          background:
            'linear-gradient(155deg, rgba(16, 185, 129, 0.14) 0%, var(--bg-surface) 58%)',
          borderColor: 'rgba(16, 185, 129, 0.28)',
        }}
      >
        <div>
          <h2 className="card-title" style={{ fontSize: 19 }}>
            Try the Live Sideline Tracker
          </h2>
          <p className="card-hint" style={{ fontSize: 13, marginTop: 4 }}>
            Fast hockey-style subs, fair playing-time sorting, and live goalkeeper tracking.
          </p>
        </div>

        <button
          id="btn-try-public-demo"
          type="button"
          className="btn btn-primary btn-lg btn-full"
          onClick={onEnterDemo}
        >
          <Play size={18} aria-hidden="true" />
          Try Interactive Demo (No Password)
        </button>

        <div className="row-between text-muted" style={{ fontSize: 12 }}>
          <span className="row-gap" style={{ gap: 5 }}>
            <Sparkles size={13} style={{ color: 'var(--emerald-bright)' }} aria-hidden="true" />
            Pre-loaded 12-player squad
          </span>
          <button
            id="btn-welcome-reset-demo"
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ minHeight: 28, padding: '0 8px', fontSize: 11 }}
            onClick={onResetDemo}
            title="Clear saved demo match and start fresh"
          >
            <RotateCcw size={12} aria-hidden="true" />
            Reset Demo
          </button>
        </div>
      </section>

      {/* JOIN TEAM WITH CODE + PASSWORD */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Users size={18} aria-hidden="true" />
            Join Your Team
          </h2>
          <span className="pos-badge">Coaches &amp; Parents</span>
        </div>
        <p className="card-hint">
          Enter the Team Code and Password shared by your team admin to sync your live roster and
          game history across phones.
        </p>

        <form
          onSubmit={(e) => void handleJoinTeam(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div className="field-group">
            <label className="field-label" htmlFor="input-join-code">
              Team Code
            </label>
            <input
              id="input-join-code"
              className="input mono"
              placeholder="e.g. TEAM-U13"
              autoCapitalize="characters"
              value={teamCode}
              onChange={(e) => setTeamCode(normalizeTeamCode(e.target.value))}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="input-join-password">
              Team Password
            </label>
            <input
              id="input-join-password"
              type="password"
              className="input"
              placeholder="Enter team password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <div
              role="alert"
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                background: 'var(--coral-soft)',
                color: 'var(--coral-bright)',
                fontSize: 13,
                fontWeight: 500,
              }}
            >
              {error}
            </div>
          )}

          <button
            id="btn-unlock-team"
            type="submit"
            className="btn btn-secondary btn-lg btn-full"
            disabled={loading}
          >
            <KeyRound size={17} aria-hidden="true" />
            {loading ? 'Unlocking...' : 'Open Team'}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </form>
      </section>

      {/* ADMIN PORTAL ENTRY */}
      <section className="card" style={{ padding: '12px 14px' }}>
        <div className="row-between">
          <div className="row-gap" style={{ minWidth: 0 }}>
            <ShieldCheck size={18} style={{ color: 'var(--keeper-bright)', flexShrink: 0 }} aria-hidden="true" />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Admin Portal</div>
              <div className="text-muted" style={{ fontSize: 12 }}>
                {authMe?.isAdmin
                  ? `Signed in as ${authMe.email}`
                  : 'Create teams, passwords & rosters'}
              </div>
            </div>
          </div>
          <button
            id="btn-open-admin"
            type="button"
            className="btn btn-sm btn-keeper"
            style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            onClick={onOpenAdmin}
          >
            {authMe?.isAdmin ? 'Manage' : 'Admin Login'}
          </button>
        </div>
      </section>
    </div>
  );
}
