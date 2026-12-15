import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { InfoIcon } from '../components/icons';
import { ErrorState, LoadingState } from '../components/StatusMessage';
import { copy, extraCopy } from '../content';
import { getActivityService } from '../services';
import { toActivityError, type ActivityError } from '../services/ActivityService';
import type { MockActivityService } from '../services/mock/MockActivityService';
import { useLiveQuery } from '../services/useLiveQuery';
import type { AdminSessionSummary, AdminSnapshot } from '../types';
import { Dashboard } from './Dashboard';
import { DemoPanel } from './DemoPanel';
import { LoginScreen } from './LoginScreen';
import { SessionsPanel } from './SessionsPanel';
import './admin.css';

/** Facilitator area: sign-in, the list of sessions and the live dashboard. */
export function AdminApp() {
  const service = useMemo(() => getActivityService(), []);
  const { id: selectedId = null } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const demo = service.mode === 'mock';
  const showDemoPanel = demo && params.get('demo') === '1';

  const [signedIn, setSignedIn] = useState(() => service.isAdmin());
  const [notice, setNotice] = useState<string | null>(null);
  const [sessions, setSessions] = useState<AdminSessionSummary[] | null>(null);
  const [sessionsError, setSessionsError] = useState<ActivityError | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const [formOpen, setFormOpen] = useState(false);

  const expire = useCallback(() => {
    service.adminLogout();
    setSessions(null);
    setNotice(extraCopy.admin.sessionExpired);
    setSignedIn(false);
  }, [service]);

  useEffect(() => {
    document.title = copy.admin.title;
  }, []);

  useEffect(() => {
    if (!signedIn) return undefined;
    let cancelled = false;
    service
      .listSessions()
      .then((list) => {
        if (cancelled) return;
        setSessions(list);
        setSessionsError(null);
      })
      .catch((raw) => {
        if (cancelled) return;
        const error = toActivityError(raw);
        if (error.code === 'UNAUTHORIZED') expire();
        else setSessionsError(error);
      });
    return () => {
      cancelled = true;
    };
  }, [signedIn, service, listVersion, expire]);

  const live = useLiveQuery<AdminSnapshot>({
    key: signedIn && selectedId ? `admin:${selectedId}` : null,
    service,
    fetch: () => service.getAdminSession(selectedId as string),
    channelId: (data) => data.session.channelId,
    isSettled: (data) => data.session.status === 'drawn',
  });
  const liveErrorCode = live.error?.code;

  useEffect(() => {
    if (signedIn && liveErrorCode === 'UNAUTHORIZED') expire();
  }, [signedIn, liveErrorCode, expire]);

  const create = useCallback(
    async (title: string) => {
      try {
        const created = await service.createSession(title);
        setListVersion((n) => n + 1);
        navigate({ pathname: `/admin/session/${created.session.id}`, search: params.toString() });
      } catch (raw) {
        const error = toActivityError(raw);
        if (error.code === 'UNAUTHORIZED') expire();
        throw error;
      }
    },
    [service, navigate, params, expire],
  );

  const draw = useCallback(
    async (expectedRevision: number) => {
      if (!selectedId) return;
      try {
        const result = await service.draw(selectedId, expectedRevision);
        live.setData(result);
        setListVersion((n) => n + 1);
      } catch (raw) {
        const error = toActivityError(raw);
        if (error.code === 'UNAUTHORIZED') expire();
        if (error.snapshot) live.setData(error.snapshot);
        throw error;
      }
    },
    [service, selectedId, live, expire],
  );

  if (!signedIn) {
    return (
      <div className="pz-admin">
        <LoginScreen
          service={service}
          notice={notice}
          onDone={() => {
            setNotice(null);
            setSignedIn(true);
          }}
        />
      </div>
    );
  }

  const startNewSession = () => {
    setFormOpen(true);
    window.scrollTo({ top: 0 });
  };

  let main;
  if (!selectedId) main = <p className="pz-admin__hint">{sessions?.length === 0 ? extraCopy.admin.noSessions : extraCopy.admin.pickSession}</p>;
  else if (live.data)
    main = <Dashboard key={selectedId} snapshot={live.data} connection={live.connection} onDraw={draw} onNewSession={startNewSession} />;
  else if (live.error)
    main =
      liveErrorCode === 'SESSION_NOT_FOUND' || liveErrorCode === 'INVALID_INPUT' ? (
        <p className="pz-admin__hint" role="alert">
          {extraCopy.admin.sessionNotFound}
        </p>
      ) : (
        <ErrorState title={extraCopy.state.loadErrorTitle} error={live.error} onRetry={live.refresh} />
      );
  else main = <LoadingState />;

  return (
    <div className="pz-admin">
      <header className="pz-admin__bar">
        <img className="pz-admin__logo" src={`${import.meta.env.BASE_URL}brand/pisga-logo-white.png`} alt={extraCopy.common.pisgaLogoShort} />
        <span className="pz-admin__name">
          {copy.admin.title.split('|')[0].trim()} <span>| {copy.admin.title.split('|')[1]?.trim()}</span>
        </span>
        {demo && (
          <span className="pz-admin__demo">
            <InfoIcon size={14} />
            {extraCopy.common.demoBadge}
          </span>
        )}
        <span className="pz-admin__user">
          {extraCopy.admin.facilitator}
          <span className="pz-admin__user-mark" aria-hidden="true">
            {extraCopy.admin.facilitator.charAt(0)}
          </span>
          <button
            type="button"
            className="pz-admin__logout"
            onClick={() => {
              service.adminLogout();
              setSessions(null);
              setNotice(null);
              setSignedIn(false);
            }}
          >
            {extraCopy.admin.logout}
          </button>
        </span>
      </header>

      <div className="pz-admin__layout">
        <SessionsPanel
          sessions={sessions}
          error={sessionsError}
          selectedId={selectedId}
          formOpen={formOpen}
          onFormOpen={setFormOpen}
          onCreate={create}
          onRetry={() => setListVersion((n) => n + 1)}
        />
        <main className="pz-admin__main">
          {main}
          {showDemoPanel && selectedId && live.data && (
            <DemoPanel
              service={service as MockActivityService}
              sessionId={selectedId}
              open={live.data.session.status === 'open'}
              onReset={() => {
                navigate('/admin?demo=1');
                window.location.reload();
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
