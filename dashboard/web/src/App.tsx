import { Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { Shell } from './components/Shell';
import { Skeleton } from './components/primitives';
import { Topics } from './screens/Topics';
import { TopicDetail } from './screens/TopicDetail';
import { Timeline } from './screens/Timeline';
import { Prep } from './screens/Prep';
import { CreatorBot } from './screens/CreatorBot';
import { Sources, RetainedSource } from './screens/Sources';
import { SavedWork, LegacySavedWork } from './screens/SavedWork';
import { ControlCenter } from './screens/ControlCenter';
import { Login, SessionChecking, WorkspaceOpening } from './screens/Login';
import { useQuery } from './lib/api';
import { ViewerProvider, type Viewer } from './lib/viewer';
import './styles/login.css';

type SessionState = 'checking' | 'authenticated' | 'unauthenticated' | 'opening' | 'unavailable';
type AuthConfig = { mode: string; turnstile: boolean; turnstileSiteKey: string };
type SessionResponse = { authenticated?: boolean; role?: 'owner' | 'guest' | null; guest?: Viewer['guest'] };

const viewerOf = (session: SessionResponse): Viewer => (session.role === 'guest'
  ? { role: 'guest', guest: session.guest ?? null }
  : { role: 'owner', guest: null });

export default function App() {
  const [session, setSession] = useState<SessionState>('checking');
  const [authConfig, setAuthConfig] = useState<AuthConfig>({ mode: 'development', turnstile: false, turnstileSiteKey: '' });
  const [viewer, setViewer] = useState<Viewer>({ role: 'owner', guest: null });

  // Appearance preferences are applied before first paint of any screen.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.contrast = localStorage.getItem('contrast') ?? 'normal';
    root.dataset.density = localStorage.getItem('density') ?? 'comfortable';
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch('/api/auth/config').then((response) => response.ok ? response.json() : Promise.reject()),
      fetch('/api/auth/session').then((response) => response.ok ? response.json() : Promise.reject()),
    ])
      .then(([config, current]) => {
        if (!active) return;
        setAuthConfig(config as AuthConfig);
        setViewer(viewerOf(current as SessionResponse));
        setSession((current as SessionResponse).authenticated ? 'authenticated' : 'unauthenticated');
      })
      .catch(() => {
        if (active) setSession('unavailable');
      });
    return () => { active = false; };
  }, []);

  if (session === 'checking') return <SessionChecking />;
  if (session === 'opening') return <WorkspaceOpening />;
  if (session === 'unauthenticated' || session === 'unavailable') {
    return (
      <Login
        turnstile={authConfig.turnstile}
        turnstileSiteKey={authConfig.turnstileSiteKey}
        unavailable={session === 'unavailable'}
        onAuthenticated={() => {
          setSession('opening');
          // A guest pass and Mark's password open different views, so the session says which one this is.
          const opened = fetch('/api/auth/session').then((response) => response.json() as Promise<SessionResponse>).catch(() => ({} as SessionResponse));
          const waited = new Promise((resolve) => window.setTimeout(resolve, 850));
          void Promise.all([opened, waited]).then(([current]) => {
            setViewer(viewerOf(current));
            setSession('authenticated');
          });
        }}
      />
    );
  }

  if (viewer.role === 'guest') {
    // A guest pass opens Topics, topic pages, the Timeline and the public sources they cite; any other address leads to Topics.
    return (
      <ViewerProvider value={viewer}>
        <Shell>
          <Suspense fallback={<Skeleton rows={5} height={72} />}>
            <Routes>
              <Route path="/" element={<Topics />} />
              <Route path="/topics/:tag" element={<TopicDetail />} />
              <Route path="/timeline" element={<Timeline />} />
              <Route path="/sources/:id" element={<RetainedSource />} />
              <Route path="/source/:id" element={<SourceLink />} />
              <Route path="/event/:id" element={<EventLink />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </Shell>
      </ViewerProvider>
    );
  }

  return (
    <ViewerProvider value={viewer}>
    <Shell>
      <Suspense fallback={<Skeleton rows={5} height={72} />}>
        <Routes>
          <Route path="/" element={<Topics />} />
          <Route path="/topics/:tag" element={<TopicDetail />} />
          <Route path="/timeline" element={<Timeline />} />
          <Route path="/prep" element={<Prep />} />
          <Route path="/haseeb" element={<CreatorBot key="haseeb" creator="Haseeb" />} />
          <Route path="/tarun" element={<CreatorBot key="tarun" creator="Tarun" />} />
          <Route path="/sources" element={<Sources />} />
          <Route path="/sources/:id" element={<RetainedSource />} />
          <Route path="/saved" element={<SavedWork />} />
          <Route path="/saved/:id" element={<LegacySavedWork />} />
          <Route path="/control-center" element={<ControlCenter />} />
          <Route path="/source/:id" element={<SourceLink />} />
          <Route path="/event/:id" element={<EventLink />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </Shell>
    </ViewerProvider>
  );
}

function NotFound() {
  return <Navigate to="/" replace />;
}

/**
 * Ask answers cite records as /source/<id> and /event/<id>. Both open the
 * source's page; a claim opens the source it came from.
 */
function SourceLink() {
  const { id = '' } = useParams();
  return <Navigate to={`/sources/${encodeURIComponent(id)}`} replace />;
}

function EventLink() {
  const { id = '' } = useParams();
  const event = useQuery<{ source_id?: string }>(`/events/${encodeURIComponent(id)}`, [id]);
  if (event.loading && !event.data) return <Skeleton rows={3} height={48} />;
  const source = event.data?.source_id;
  return <Navigate to={source ? `/sources/${encodeURIComponent(source)}` : '/'} replace />;
}
