import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { TopBar } from './components/TopBar.tsx';
import { EntryWorkspace } from './components/EntryWorkspace.tsx';
import { InviteGateView } from './components/InviteGateView.tsx';
import { ChatWorkspace } from './components/ChatWorkspace.tsx';

const AdminConsole = lazy(() => import('./components/AdminConsole.tsx'));

type RouteState =
  | { kind: 'home' }
  | { kind: 'invite'; inviteToken: string }
  | { kind: 'session'; sessionToken: string }
  | { kind: 'ops' };

function parseRoute(pathname: string): RouteState {
  if (pathname === '/ops-console' || pathname.startsWith('/ops-console/')) {
    return { kind: 'ops' };
  }

  const inviteMatch = pathname.match(/^\/invite\/([^/]+)\/?$/);
  if (inviteMatch && inviteMatch[1]) {
    return { kind: 'invite', inviteToken: decodeURIComponent(inviteMatch[1]) };
  }

  const sessionMatch = pathname.match(/^\/s\/([^/]+)\/?$/);
  if (sessionMatch && sessionMatch[1]) {
    return { kind: 'session', sessionToken: decodeURIComponent(sessionMatch[1]) };
  }

  return { kind: 'home' };
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(() => parseRoute(window.location.pathname));
  const [sessionRole, setSessionRole] = useState<'owner' | 'guest' | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const savedSectionRef = useRef<HTMLDivElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(parseRoute(path));
    setSessionRole(null);
    setShareModalOpen(false);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRoute(window.location.pathname));
      setSessionRole(null);
      setShareModalOpen(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  if (route.kind === 'ops') {
    return (
      <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
        <AdminConsole />
      </Suspense>
    );
  }

  const handleOpenSession = (sessionToken: string) => {
    navigate(`/s/${encodeURIComponent(sessionToken)}`);
  };

  const handleScrollToSaved = () => {
    if (route.kind !== 'home') {
      navigate('/');
      setTimeout(() => {
        savedSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    } else {
      savedSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const isSessionOwner = route.kind === 'session' && sessionRole === 'owner';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar
        onNavigateHome={() => navigate('/')}
        onScrollToSaved={route.kind === 'home' ? handleScrollToSaved : undefined}
        primaryActionLabel={isSessionOwner ? 'Share Private Link' : 'Start Private Chat'}
        onPrimaryAction={() => {
          if (isSessionOwner) {
            setShareModalOpen(true);
          } else if (route.kind === 'home') {
            emailInputRef.current?.focus();
          } else {
            navigate('/');
          }
        }}
      />

      {route.kind === 'home' && (
        <EntryWorkspace
          onOpenSession={handleOpenSession}
          savedSectionRef={savedSectionRef}
          emailInputRef={emailInputRef}
        />
      )}

      {route.kind === 'invite' && (
        <InviteGateView
          inviteToken={route.inviteToken}
          onUnlocked={handleOpenSession}
          onNavigateHome={() => navigate('/')}
        />
      )}

      {route.kind === 'session' && (
        <ChatWorkspace
          sessionToken={route.sessionToken}
          onNavigateHome={() => navigate('/')}
          shareModalOpen={shareModalOpen}
          onOpenShareModal={() => setShareModalOpen(true)}
          onCloseShareModal={() => setShareModalOpen(false)}
          onRoleChange={setSessionRole}
        />
      )}
    </div>
  );
}
