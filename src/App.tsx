import { useCallback, useEffect, useRef, useState } from 'react';
import { History, PlayCircle, RotateCcw, ShieldCheck, Timer, Users } from 'lucide-react';
import type { ActiveGame, AppState, GameConfig, Player, SyncState, TeamSettings } from './types';
import { createActiveGame, finalizeGame } from './lib/engine';
import {
  loadActiveSessionMeta,
  loadDemoState,
  loadTeamLocalState,
  loadTeamLocalStateIfExists,
  resetDemoState,
  saveActiveSessionMeta,
  saveDemoState,
  saveTeamLocalState,
} from './lib/storage';
import {
  clearTeamToken,
  fetchAuthMe,
  getTeamToken,
  mergeStates,
  normalizeTeamCode,
  pullTeamState,
  pushTeamState,
  type AuthMeResult,
} from './lib/sync';
import { WelcomeView } from './components/WelcomeView';
import { AdminView } from './components/AdminView';
import { RosterView } from './components/RosterView';
import { GameSetupView } from './components/GameSetupView';
import { LiveGameView } from './components/LiveGameView';
import { HistoryView } from './components/HistoryView';

type AppMode = 'welcome' | 'demo' | 'team' | 'admin';
type TabKey = 'live' | 'setup' | 'roster' | 'history';

interface InitialBootstrap {
  mode: AppMode;
  teamCode: string;
  urlTeamCode: string;
  authError: string | null;
  state: AppState;
  tab: TabKey;
}

function getInitialBootstrap(): InitialBootstrap {
  const params = new URLSearchParams(window.location.search);
  const isAdminPath =
    window.location.pathname === '/admin' || window.location.pathname === '/admin/';
  const urlAdmin = params.get('admin') === '1' || isAdminPath;
  const demoParam = params.get('demo');
  const urlDemoReset = demoParam === 'reset' || params.get('reset') === '1';
  const urlDemo = demoParam === '1' || urlDemoReset;
  const urlTeam = normalizeTeamCode(params.get('team') ?? '');
  const authError = params.get('auth_error');

  // Clean sensitive query params from address bar after reading
  if (urlTeam || authError || urlDemo) {
    const cleanUrl = isAdminPath
      ? '/admin'
      : urlAdmin
        ? `${window.location.pathname}?admin=1`
        : window.location.pathname;
    window.history.replaceState({}, '', cleanUrl);
  }

  if (urlAdmin) {
    return {
      mode: 'admin',
      teamCode: '',
      urlTeamCode: '',
      authError,
      state: loadDemoState(),
      tab: 'setup',
    };
  }

  if (urlDemo) {
    const demoState = urlDemoReset ? resetDemoState() : loadDemoState();
    saveActiveSessionMeta({ mode: 'demo' });
    return {
      mode: 'demo',
      teamCode: 'DEMO',
      urlTeamCode: '',
      authError: null,
      state: demoState,
      tab: demoState.activeGame ? 'live' : 'setup',
    };
  }

  if (urlTeam) {
    // If phone already has a saved token for this invited team, open straight in!
    if (getTeamToken(urlTeam)) {
      const teamState = loadTeamLocalState(urlTeam);
      saveActiveSessionMeta({ mode: 'team', teamCode: urlTeam });
      return {
        mode: 'team',
        teamCode: urlTeam,
        urlTeamCode: urlTeam,
        authError: null,
        state: teamState,
        tab: teamState.activeGame ? 'live' : teamState.roster.length > 0 ? 'setup' : 'roster',
      };
    }
    return {
      mode: 'welcome',
      teamCode: '',
      urlTeamCode: urlTeam,
      authError: null,
      state: loadDemoState(),
      tab: 'setup',
    };
  }

  const savedMeta = loadActiveSessionMeta();
  if (savedMeta.mode === 'team' && savedMeta.teamCode) {
    const code = normalizeTeamCode(savedMeta.teamCode);
    const teamState = loadTeamLocalState(code);
    return {
      mode: 'team',
      teamCode: code,
      urlTeamCode: code,
      authError: null,
      state: teamState,
      tab: teamState.activeGame ? 'live' : teamState.roster.length > 0 ? 'setup' : 'roster',
    };
  }

  if (savedMeta.mode === 'demo') {
    const demoState = loadDemoState();
    return {
      mode: 'demo',
      teamCode: 'DEMO',
      urlTeamCode: '',
      authError: null,
      state: demoState,
      tab: demoState.activeGame ? 'live' : 'setup',
    };
  }

  return {
    mode: 'welcome',
    teamCode: '',
    urlTeamCode: '',
    authError: null,
    state: loadDemoState(),
    tab: 'setup',
  };
}

export default function App() {
  const [boot] = useState<InitialBootstrap>(() => getInitialBootstrap());
  const [mode, setMode] = useState<AppMode>(boot.mode);
  const [activeTeamCode, setActiveTeamCode] = useState<string>(boot.teamCode);
  const [inviteTeamCode, setInviteTeamCode] = useState<string>(boot.urlTeamCode);
  const [state, setState] = useState<AppState>(boot.state);
  const [activeTab, setActiveTab] = useState<TabKey>(boot.tab);
  const [authMe, setAuthMe] = useState<AuthMeResult | null>(null);
  const [authError, setAuthError] = useState<string | null>(boot.authError);
  const [syncState, setSyncState] = useState<SyncState>({
    status: 'local',
    message: boot.mode === 'demo' ? 'Interactive Demo (local)' : 'Saved locally on device',
  });

  const pushTimerRef = useRef<number | null>(null);
  const stateRef = useRef(state);
  const modeRef = useRef(mode);
  const activeTeamCodeRef = useRef(activeTeamCode);
  const skipNextPullRef = useRef(false);

  // Persist locally based on active mode (demo and each real team are strictly isolated)
  useEffect(() => {
    stateRef.current = state;
    modeRef.current = mode;
    activeTeamCodeRef.current = activeTeamCode;
    if (mode === 'demo') {
      saveDemoState(state);
    } else if (mode === 'team' && activeTeamCode) {
      saveTeamLocalState(activeTeamCode, state);
    }
  }, [state, mode, activeTeamCode]);

  // Reset scroll when changing screen/tab
  useEffect(() => {
    if (mode && activeTab) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [activeTab, mode]);

  const refreshAuth = useCallback(async () => {
    const me = await fetchAuthMe();
    setAuthMe(me);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchAuthMe().then((me) => {
      if (!cancelled) setAuthMe(me);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePushCloud = useCallback(async (overrideState?: AppState) => {
    if (modeRef.current !== 'team') return;
    const current = overrideState ?? stateRef.current;
    if (!current.settings.syncEnabled || !current.settings.teamCode) {
      setSyncState({ status: 'local', message: 'Local-only mode' });
      return;
    }

    setSyncState({ status: 'syncing', message: 'Syncing with Cloudflare D1...' });
    const res = await pushTeamState(current);
    if (res.ok) {
      setSyncState({
        status: 'synced',
        lastSyncedAt: Date.now(),
        message: 'Synced to Cloudflare D1',
      });
    } else if (res.unauthorized) {
      clearTeamToken(current.settings.teamCode);
      setSyncState({ status: 'error', message: res.error ?? 'Re-enter team password' });
    } else if (!res.available) {
      setSyncState({
        status: 'local',
        message: res.error ?? 'Offline — saved locally',
      });
    } else {
      setSyncState({
        status: 'error',
        message: res.error ?? 'Sync error — saved locally',
      });
    }
  }, []);

  const handlePullCloud = useCallback(async (overrideCode?: string) => {
    const code = normalizeTeamCode(overrideCode ?? stateRef.current.settings.teamCode);
    if (!code || modeRef.current !== 'team') return;

    setSyncState({ status: 'syncing', message: 'Syncing from Cloudflare D1...' });
    const res = await pullTeamState(code);
    if (modeRef.current !== 'team' || normalizeTeamCode(activeTeamCodeRef.current) !== code) {
      return;
    }
    if (res.found && res.remoteState) {
      const merged = mergeStates(stateRef.current, res.remoteState);
      stateRef.current = merged;
      setState(merged);
      setSyncState({
        status: 'synced',
        lastSyncedAt: Date.now(),
        message: 'Synced from Cloudflare D1',
      });
    } else if (res.unauthorized) {
      clearTeamToken(code);
      setInviteTeamCode(code);
      setMode('welcome');
      saveActiveSessionMeta({ mode: 'welcome' });
      setSyncState({ status: 'error', message: 'Team password changed — please unlock again' });
    } else if (!res.available) {
      setSyncState({
        status: 'local',
        message: res.error ?? 'Offline — working locally',
      });
    } else if (res.error) {
      setSyncState({ status: 'error', message: res.error });
    }
  }, []);

  // Sync automatically when entering an authenticated team (unless we just loaded fresh remoteState)
  useEffect(() => {
    if (mode === 'team' && activeTeamCode) {
      if (skipNextPullRef.current) {
        skipNextPullRef.current = false;
        return;
      }
      void handlePullCloud(activeTeamCode);
    }
  }, [mode, activeTeamCode, handlePullCloud]);

  const scheduleCloudPush = useCallback(
    (nextState: AppState) => {
      if (modeRef.current !== 'team' || !nextState.settings.syncEnabled) return;
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = window.setTimeout(() => {
        void handlePushCloud(nextState);
      }, 1500);
    },
    [handlePushCloud],
  );

  const commitState = useCallback(
    (updater: (prev: AppState) => AppState) => {
      setState((prev) => {
        const next = { ...updater(prev), updatedAt: Date.now() };
        scheduleCloudPush(next);
        return next;
      });
    },
    [scheduleCloudPush],
  );

  const handleEnterDemo = () => {
    const demo = loadDemoState();
    setMode('demo');
    setActiveTeamCode('DEMO');
    setState(demo);
    setActiveTab(demo.activeGame ? 'live' : 'setup');
    setSyncState({ status: 'local', message: 'Interactive Demo (local)' });
    saveActiveSessionMeta({ mode: 'demo' });
  };

  const handleResetDemo = () => {
    const fresh = resetDemoState();
    setMode('demo');
    setActiveTeamCode('DEMO');
    setState(fresh);
    setActiveTab('setup');
    setSyncState({ status: 'local', message: 'Interactive Demo (fresh reset)' });
    saveActiveSessionMeta({ mode: 'demo' });

    // Also clear any stale PWA shell cache & check for an updated Service Worker (helpful on mobile Chrome)
    if ('caches' in window) {
      void caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => {});
    }
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.update())))
        .catch(() => {});
    }
  };

  const handleOpenUnlockedTeam = (teamCode: string, remoteState: AppState) => {
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    const code = normalizeTeamCode(teamCode);
    const localExisting = loadTeamLocalStateIfExists(code);
    const merged = localExisting ? mergeStates(localExisting, remoteState) : remoteState;
    saveTeamLocalState(code, merged);
    saveActiveSessionMeta({ mode: 'team', teamCode: code });
    stateRef.current = merged;
    modeRef.current = 'team';
    activeTeamCodeRef.current = code;
    skipNextPullRef.current = true;
    setActiveTeamCode(code);
    setState(merged);
    setMode('team');
    setActiveTab(merged.activeGame ? 'live' : merged.roster.length > 0 ? 'setup' : 'roster');
    setSyncState({ status: 'synced', lastSyncedAt: Date.now(), message: 'Synced to Cloudflare D1' });
  };

  const handleSwitchTeam = () => {
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    setMode('welcome');
    saveActiveSessionMeta({ mode: 'welcome' });
  };

  const handleOpenAdmin = () => {
    setAuthError(null);
    if (authMe?.cloudflareAccessConfigured && !authMe?.isAdmin) {
      window.location.assign('/admin');
      return;
    }
    setMode('admin');
  };

  const handleUpdateSettings = (patch: Partial<TeamSettings>) => {
    commitState((prev) => ({
      ...prev,
      // Never allow changing teamCode from inside a team session
      settings: { ...prev.settings, ...patch, teamCode: prev.settings.teamCode },
    }));
  };

  const handleUpdateRoster = (roster: Player[]) => {
    commitState((prev) => ({ ...prev, roster }));
  };

  const handleStartGame = (params: {
    config: GameConfig;
    presentPlayerIds: string[];
    starterFieldIds: string[];
    starterGkId: string | null;
  }) => {
    const now = Date.now();
    const activeGame = createActiveGame({
      ...params,
      allPlayers: state.roster,
      now,
    });
    commitState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        defaultConfig: { ...params.config, opponent: '' },
      },
      activeGame,
    }));
    setActiveTab('live');
  };

  const handleUpdateActiveGame = (nextGame: ActiveGame) => {
    commitState((prev) => ({ ...prev, activeGame: nextGame }));
  };

  const handleFinishGame = (finalGame: ActiveGame) => {
    const rosterMap: Record<string, Player> = {};
    for (const p of state.roster) rosterMap[p.id] = p;
    const completed = finalizeGame(finalGame, rosterMap, Date.now());
    commitState((prev) => ({
      ...prev,
      activeGame: null,
      history: [completed, ...prev.history],
    }));
    setActiveTab('history');
  };

  const handleDiscardGame = () => {
    commitState((prev) => ({ ...prev, activeGame: null }));
    setActiveTab('setup');
  };

  const handleDeleteHistoryGame = (gameId: string) => {
    commitState((prev) => ({
      ...prev,
      history: prev.history.filter((g) => g.id !== gameId),
    }));
  };

  // WELCOME OR ADMIN FULL-SCREEN MODES
  if (mode === 'welcome' || mode === 'admin') {
    return (
      <div className="app-shell">
        <header className="top-header">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              SL
            </div>
            <div className="brand-text">
              <h1 className="brand-title">SubLine</h1>
              <div className="brand-subtitle">Indoor Soccer Sub &amp; Playtime Tracker</div>
            </div>
          </div>

          {mode === 'welcome' && authMe?.isAdmin && (
            <button type="button" className="sync-pill synced" onClick={handleOpenAdmin}>
              <ShieldCheck size={13} />
              Admin
            </button>
          )}
        </header>

        <main className="main-content" style={{ paddingBottom: 28 }}>
          {mode === 'welcome' ? (
            <WelcomeView
              initialTeamCode={inviteTeamCode}
              authMe={authMe}
              onEnterDemo={handleEnterDemo}
              onResetDemo={handleResetDemo}
              onUnlockTeam={handleOpenUnlockedTeam}
              onOpenAdmin={handleOpenAdmin}
            />
          ) : (
            <AdminView
              authMe={authMe}
              authError={authError}
              onRefreshAuth={refreshAuth}
              onOpenTeam={handleOpenUnlockedTeam}
              onBack={() => {
                if (window.location.pathname !== '/' || window.location.search) {
                  window.history.replaceState({}, '', '/');
                }
                setMode('welcome');
              }}
            />
          )}
        </main>
      </div>
    );
  }

  const isLiveScreen = activeTab === 'live' && state.activeGame !== null;

  return (
    <div className="app-shell">
      {!isLiveScreen && (
        <header className="top-header">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              SL
            </div>
            <div className="brand-text">
              <h1 className="brand-title">{state.settings.teamName || 'SubLine'}</h1>
              <div className="brand-subtitle">
                {mode === 'demo'
                  ? 'Demo · Local Sandbox'
                  : `${state.settings.ageBracket} · ${state.settings.teamCode}`}
              </div>
            </div>
          </div>

          {mode === 'demo' ? (
            <div className="row-gap" style={{ gap: 6, flexShrink: 0 }}>
              <button
                id="btn-header-reset-demo"
                type="button"
                className="sync-pill"
                onClick={handleResetDemo}
                title="Reset demo back to a fresh 12-player squad and match setup"
              >
                <RotateCcw size={12} aria-hidden="true" />
                Reset
              </button>
              <button
                id="btn-exit-demo"
                type="button"
                className="sync-pill offline"
                onClick={handleSwitchTeam}
                title="Exit demo to join a team or open Admin"
              >
                <span className="sync-dot" />
                Exit
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={`sync-pill ${syncState.status}`}
              onClick={() => void handlePullCloud()}
              title={syncState.message}
            >
              <span className="sync-dot" />
              {syncState.status === 'synced'
                ? 'Synced'
                : syncState.status === 'syncing'
                  ? 'Syncing'
                  : syncState.status === 'error'
                    ? 'Locked'
                    : 'Local'}
            </button>
          )}
        </header>
      )}

      <main className={`main-content ${isLiveScreen ? 'live-mode' : ''}`}>
        {isLiveScreen && state.activeGame ? (
          <LiveGameView
            game={state.activeGame}
            roster={state.roster}
            onUpdateGame={handleUpdateActiveGame}
            onFinishGame={handleFinishGame}
            onDiscardGame={handleDiscardGame}
            onExitToMenu={() => setActiveTab('setup')}
          />
        ) : activeTab === 'roster' ? (
          <RosterView
            mode={mode}
            state={state}
            syncState={syncState}
            isAdmin={Boolean(authMe?.isAdmin)}
            onUpdateSettings={handleUpdateSettings}
            onUpdateRoster={handleUpdateRoster}
            onPullCloud={() => handlePullCloud()}
            onPushCloud={() => handlePushCloud()}
            onImportState={(imported) => {
              const safeImported: AppState = {
                ...imported,
                settings: {
                  ...imported.settings,
                  teamCode: state.settings.teamCode,
                },
              };
              setState(safeImported);
              scheduleCloudPush(safeImported);
            }}
            onStartSetup={() => setActiveTab('setup')}
            onSwitchTeam={handleSwitchTeam}
            onResetDemo={handleResetDemo}
            onOpenAdmin={handleOpenAdmin}
          />
        ) : activeTab === 'setup' ? (
          <GameSetupView
            key={state.roster.map((p) => p.id).join(',')}
            roster={state.roster}
            history={state.history}
            defaultConfig={state.settings.defaultConfig}
            onStartGame={handleStartGame}
            onGoToRoster={() => setActiveTab('roster')}
          />
        ) : (
          <HistoryView
            teamName={state.settings.teamName}
            roster={state.roster}
            history={state.history}
            onDeleteGame={handleDeleteHistoryGame}
          />
        )}
      </main>

      {!isLiveScreen && (
        <nav
          className={`bottom-nav ${state.activeGame ? 'has-live' : ''}`}
          aria-label="Primary navigation"
        >
          {state.activeGame && (
            <button
              id="nav-live"
              type="button"
              className="nav-item live-pulse"
              onClick={() => setActiveTab('live')}
            >
              <Timer size={20} />
              <span>Live</span>
            </button>
          )}
          <button
            id="nav-setup"
            type="button"
            className={`nav-item ${activeTab === 'setup' ? 'active' : ''}`}
            onClick={() => setActiveTab('setup')}
          >
            <PlayCircle size={20} />
            <span>Game</span>
          </button>
          <button
            id="nav-roster"
            type="button"
            className={`nav-item ${activeTab === 'roster' ? 'active' : ''}`}
            onClick={() => setActiveTab('roster')}
          >
            <Users size={20} />
            <span>Roster</span>
          </button>
          <button
            id="nav-history"
            type="button"
            className={`nav-item ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <History size={20} aria-hidden="true" />
            <span>Stats</span>
          </button>
        </nav>
      )}
    </div>
  );
}
