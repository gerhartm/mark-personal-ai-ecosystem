import { Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { Shell } from './components/Shell';
import { Skeleton } from './components/primitives';
import { Topics } from './screens/Topics';
import { TopicDetail } from './screens/TopicDetail';
import { Timeline } from './screens/Timeline';
import { Explore } from './screens/Explore';
import { ExploreSources } from './screens/ExploreSources';
import { ExploreStop } from './screens/ExploreStop';
import { ExploreTrail } from './screens/ExploreTrail';
import { Prep } from './screens/Prep';
import { PrepPlan } from './screens/PrepPlan';
import { CreatorBot } from './screens/CreatorBot';
import { Sources, RetainedSource } from './screens/Sources';
import { SavedWork, LegacySavedWork } from './screens/SavedWork';
import { ControlCenter } from './screens/ControlCenter';
import { Login, SessionChecking, WorkspaceOpening } from './screens/Login';
import { forgetAnswers, SIGNED_OUT, useQuery } from './lib/api';
import { ViewerProvider, type Role } from './lib/viewer';
import './styles/login.css';

type SessionState = 'checking' | 'authenticated' | 'unauthenticated' | 'opening' | 'unavailable';
type AuthConfig = { mode: string; turnstile: boolean; turnstileSiteKey: string; guests?: boolean };
type SessionResponse = { authenticated?: boolean; role?: Role | null };

export default function App() {
  const [session, setSession] = useState<SessionState>('checking');
  const [authConfig, setAuthConfig] = useState<AuthConfig>({ mode: 'development', turnstile: false, turnstileSiteKey: '' });
  const [viewer, setViewer] = useState<Role>('owner');
  const [ended, setEnded] = useState(false);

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
        setViewer((current as SessionResponse).role === 'guest' ? 'guest' : 'owner');
        setSession((current as SessionResponse).authenticated ? 'authenticated' : 'unauthenticated');
      })
      .catch(() => {
        if (active) setSession('unavailable');
      });
    return () => { active = false; };
  }, []);

  // A guest's visit ends after 24 hours (or when guest access is turned off); the entry page then lets them in again.
  useEffect(() => {
    if (viewer !== 'guest' || session !== 'authenticated') return;
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      // Asked again, because guest access may have been turned off since this page opened.
      void fetch('/api/auth/config').then((response) => response.ok ? response.json() as Promise<AuthConfig> : null).catch(() => null).then((config) => {
        if (config) setAuthConfig(config);
        forgetAnswers();
        setEnded(true);
        setSession('unauthenticated');
      });
    };
    window.addEventListener(SIGNED_OUT, leave);
    return () => window.removeEventListener(SIGNED_OUT, leave);
  }, [viewer, session]);

  if (session === 'checking') return <SessionChecking />;
  if (session === 'opening') return <WorkspaceOpening guest={viewer === 'guest'} />;
  if (session === 'unauthenticated' || session === 'unavailable') {
    return (
      <Login
        turnstile={authConfig.turnstile}
        turnstileSiteKey={authConfig.turnstileSiteKey}
        unavailable={session === 'unavailable'}
        guests={Boolean(authConfig.guests)}
        ended={ended}
        onAuthenticated={(role) => {
          forgetAnswers();
          setEnded(false);
          setViewer(role);
          setSession('opening');
          window.setTimeout(() => setSession('authenticated'), 850);
        }}
      />
    );
  }

  if (viewer === 'guest') {
    // A guest reads Topics, topic pages, the Timeline and the pages of the sources they cite; any other address leads to Topics.
    return (
      <ViewerProvider value={viewer}>
        <Shell>
          <Suspense fallback={<Skeleton rows={5} height={72} />}>
            <Routes>
              <Route path="/" element={<Topics />} />
              <Route path="/topics/:tag" element={<TopicDetail />} />
              <Route path="/timeline" element={<Timeline />} />
              <Route path="/sources/:id" element={<RetainedSource />} />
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
          <Route path="/explore" element={<Explore />} />
          <Route path="/explore/:trail" element={<ExploreStop />} />
          <Route path="/explore/:trail/map" element={<ExploreTrail />} />
          <Route path="/explore/:trail/sources" element={<ExploreSources />} />
          <Route path="/timeline" element={<Timeline />} />
          <Route path="/prep" element={<Prep />} />
          <Route path="/prep/plan" element={<PrepPlan />} />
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
