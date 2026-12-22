import { FormEvent, useEffect, useRef, useState } from 'react';
import type { Role } from '../lib/viewer';

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: Record<string, unknown>) => string;
      remove: (widgetId: string) => void;
      reset: (widgetId: string) => void;
    };
  }
}

type LoginProps = {
  turnstile: boolean;
  turnstileSiteKey: string;
  unavailable?: boolean;
  /** Whether anyone may come in as a guest. */
  guests?: boolean;
  /** A guest's visit just ended. */
  ended?: boolean;
  onAuthenticated: (role: Role) => void;
};

const turnstileScript = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export function Login({ turnstile, turnstileSiteKey, unavailable = false, guests = false, ended = false, onAuthenticated }: LoginProps) {
  const [username, setUsername] = useState('mark');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState<Role | null>(null);
  const [error, setError] = useState(unavailable ? 'The workspace login is temporarily unavailable.' : '');
  const verificationRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef('');

  useEffect(() => {
    if (!turnstile || !turnstileSiteKey || !verificationRef.current) return;
    let disposed = false;

    const render = () => {
      if (disposed || !verificationRef.current || !window.turnstile || widgetId.current) return;
      widgetId.current = window.turnstile.render(verificationRef.current, {
        sitekey: turnstileSiteKey,
        theme: 'light',
        size: 'flexible',
        appearance: 'always',
        action: 'workspace_login',
        callback: (token: string) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
        'error-callback': () => {
          setTurnstileToken('');
          setError('Human verification could not load. Please refresh and try again.');
        },
      });
    };

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${turnstileScript}"]`);
    if (window.turnstile) {
      render();
    } else if (existing) {
      existing.addEventListener('load', render, { once: true });
    } else {
      const script = document.createElement('script');
      script.src = turnstileScript;
      script.async = true;
      script.defer = true;
      script.addEventListener('load', render, { once: true });
      script.addEventListener('error', () => {
        if (!disposed) setError('Human verification could not load. Please refresh and try again.');
      }, { once: true });
      document.head.appendChild(script);
    }

    return () => {
      disposed = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = '';
    };
  }, [turnstile, turnstileSiteKey]);

  const enter = async (role: Role) => {
    if (submitting || unavailable) return;
    if (turnstile && !turnstileToken) {
      setError(role === 'guest' ? 'Complete the human verification above, then continue.' : 'Complete the human verification before entering the workspace.');
      return;
    }
    setSubmitting(role);
    setError('');
    try {
      const response = await fetch(role === 'guest' ? '/api/auth/guest' : '/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(role === 'guest' ? { turnstileToken } : { username, password, turnstileToken }),
      });
      const result = await response.json().catch(() => ({})) as { message?: string };
      if (!response.ok) {
        setError(result.message ?? 'The site could not be opened. Please try again.');
        if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
        setTurnstileToken('');
        return;
      }
      onAuthenticated(role);
    } catch {
      setError('The site could not be reached. Check your connection and try again.');
    } finally {
      setSubmitting(null);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void enter('owner');
  };

  const verification = turnstile ? (
    <div className="login-verification">
      <span className="login-label">Human verification</span>
      <div ref={verificationRef} className="login-turnstile" data-testid="turnstile" />
    </div>
  ) : null;
  const problem = error ? <p className="login-error" role="alert">{error}</p> : null;

  return (
    <main className="login-page" data-testid="login-page">
      <section className="login-intro" aria-labelledby="login-title">
        <div className="login-brand">
          <span className="login-mark" aria-hidden="true"><i /><i /></span>
          <div>
            <p className="login-name">Intel Desk</p>
            <p className="login-private">{guests ? 'Open to read' : 'Private / Single seat'}</p>
          </div>
        </div>

        <div className="login-thesis">
          <p className="login-kicker">{guests ? "Mark Gerhart's crypto research" : "Mark's research workspace"}</p>
          <h1 id="login-title">Evidence, organized for decisions.</h1>
          <p>
            {guests
              ? 'What podcasts, talks and articles are saying about crypto, sorted into topics with the claims behind them.'
              : 'A private view of the sources, arguments, events, and creator references that shape your work.'}
          </p>
        </div>

        <div className="login-index" aria-hidden="true">
          <span>Sources</span>
          <span>Claims</span>
          <span>Timeline</span>
          <span>{guests ? 'Analysis' : 'Preparation'}</span>
        </div>
      </section>

      <section className="login-access" aria-label="Workspace access">
        <form className="login-form" onSubmit={submit} noValidate>
          {guests ? (
            <>
              <header>
                <p className="login-kicker">Guest access</p>
                <h2>Read the research</h2>
                <p>{ended ? 'Your 24 hours are up. Continue as a guest to read on.' : 'No account needed. You can read for 24 hours, then come back in the same way.'}</p>
              </header>
              {verification}
              {problem}
              <button className="login-submit" type="button" disabled={submitting !== null || unavailable} onClick={() => void enter('guest')} data-testid="continue-as-guest">
                <span>{submitting === 'guest' ? 'Opening' : 'Continue as guest'}</span>
                <span aria-hidden="true">&#8594;</span>
              </button>
              <p className="login-divider"><span>Mark's sign-in</span></p>
            </>
          ) : (
            <header>
              <p className="login-kicker">Secure access</p>
              <h2>Enter the workspace</h2>
              <p>Use the private credentials provided for this research desk.</p>
            </header>
          )}

          <div className="login-field">
            <label htmlFor="login-username">Username</label>
            <input
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={128}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={submitting !== null || unavailable}
              required
            />
          </div>

          <div className="login-field">
            <label htmlFor="login-password">Password</label>
            <div className="login-password-wrap">
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                maxLength={256}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={submitting !== null || unavailable}
                required
              />
              <button
                type="button"
                className="login-reveal"
                onClick={() => setShowPassword((value) => !value)}
                aria-controls="login-password"
                aria-pressed={showPassword}
                disabled={submitting !== null || unavailable}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          {guests ? null : verification}
          {guests ? null : problem}

          <button className={guests ? 'login-submit login-quiet' : 'login-submit'} type="submit" disabled={submitting !== null || unavailable}>
            <span>{submitting === 'owner' ? 'Verifying access' : 'Enter workspace'}</span>
            <span aria-hidden="true">&#8594;</span>
          </button>

          {guests ? null : <p className="login-footnote">Protected access. Session expires after 12 hours.</p>}
        </form>
      </section>
    </main>
  );
}

export function WorkspaceOpening({ guest = false }: { guest?: boolean }) {
  return (
    <main className="login-opening" aria-live="polite" data-testid="workspace-opening">
      <div className="login-opening-mark" aria-hidden="true"><i /><i /></div>
      <p>Intel Desk</p>
      <h1>{guest ? 'Opening the research' : 'Opening your workspace'}</h1>
      <div className="login-opening-rule" aria-hidden="true"><span /></div>
    </main>
  );
}

export function SessionChecking() {
  return (
    <main className="login-checking" aria-label="Checking workspace access">
      <span className="login-checking-mark" aria-hidden="true"><i /><i /></span>
    </main>
  );
}
