import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { FIELD_STARS, Stars } from '../components/Stars';
import { ErrorState, LoadingState } from '../components/StatusMessage';
import { StepIndicator } from '../components/StepIndicator';
import { TopBar, type ChipState } from '../components/TopBar';
import { prefersReducedMotion } from '../components/useFitScale';
import { config } from '../config';
import { extraCopy } from '../content';
import { getActivityService } from '../services';
import { toActivityError, type ActivityError } from '../services/ActivityService';
import { draftStore, photoStore, revealStore } from '../services/storage';
import { useLiveQuery } from '../services/useLiveQuery';
import type { Answers, MeSnapshot } from '../types';
import { CardFillScreen } from './CardFillScreen';
import { CardLightbox } from './CardLightbox';
import { ClosedScreen } from './ClosedScreen';
import { JoinScreen } from './JoinScreen';
import { MatchSequence } from './MatchSequence';
import { MyCardScreen } from './MyCardScreen';
import { ResultScreen } from './ResultScreen';
import { WaitingScreen } from './WaitingScreen';
import './participant.css';

type Gate = 'checking' | 'join' | 'closed' | 'error';

/**
 * Participant flow. The screen is chosen from the server snapshot, never from
 * the URL alone: a refresh, a second tab or a lost connection all land on the
 * state the server holds.
 */
export function ParticipantApp() {
  const { code: rawCode = '' } = useParams();
  const code = rawCode.toUpperCase();
  const service = useMemo(() => getActivityService(), []);
  const location = useLocation();
  const navigate = useNavigate();
  const basePath = `/join/${code}`;
  const onMyCardRoute = /\/my-card\/?$/.test(location.pathname);

  const [identified, setIdentified] = useState(() => service.hasIdentity(code));
  const [gate, setGate] = useState<Gate>('checking');
  const [gateError, setGateError] = useState<ActivityError | null>(null);
  const [gateAttempt, setGateAttempt] = useState(0);
  const [seed, setSeed] = useState<MeSnapshot | null>(null);
  const [lightbox, setLightbox] = useState(false);
  const [revealSeen, setRevealSeen] = useState(() => revealStore.seen(code));
  const [photo, setPhotoState] = useState<string | null>(() => (config.features.photo ? photoStore.get(code) : null));
  const [partnerPhotos, setPartnerPhotos] = useState<Record<string, string>>({});
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const photosLoaded = useRef(false);
  const lastCounts = useRef<MeSnapshot['counts']>(null);

  const me = useLiveQuery<MeSnapshot>({
    key: identified ? `me:${code}` : null,
    service,
    fetch: () => service.getMe(code),
    channelId: (data) => data.session.channelId,
    isSettled: (data) => data.session.status === 'drawn',
    pace: 'relaxed',
  });

  const snapshot = identified ? (me.data ?? seed) : null;
  const meErrorCode = me.error?.code;

  // A stored token the server does not know (for example a join that never
  // completed): fall back to the join form. The token is kept for the retry.
  useEffect(() => {
    if (identified && meErrorCode === 'UNAUTHORIZED') {
      setSeed(null);
      setIdentified(false);
    }
  }, [identified, meErrorCode]);

  // Not a participant yet: ask the public endpoint whether the session is open.
  useEffect(() => {
    if (identified) return undefined;
    let cancelled = false;
    setGate('checking');
    service
      .getPublicSession(code)
      .then((session) => !cancelled && setGate(session.status === 'open' ? 'join' : 'closed'))
      .catch((raw) => {
        if (cancelled) return;
        const error = toActivityError(raw);
        if (error.code === 'SESSION_NOT_FOUND') setGate('closed');
        else {
          setGateError(error);
          setGate('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [identified, code, service, gateAttempt]);

  const join = useCallback(
    async (name: string) => {
      try {
        const joined = await service.join(code, name);
        setSeed(joined);
        setIdentified(true);
      } catch (raw) {
        const error = toActivityError(raw);
        if (error.code === 'SESSION_CLOSED' || error.code === 'SESSION_NOT_FOUND') {
          setGate('closed');
          return;
        }
        throw error;
      }
    },
    [code, service],
  );

  const submit = useCallback(
    async (answers: Answers) => {
      try {
        // The UI moves on only after the server has really stored the card.
        const saved = await service.submitCard(code, answers, config.features.photo ? photo : null);
        draftStore.clear(code);
        setSeed(saved);
        me.setData(saved);
      } catch (raw) {
        const error = toActivityError(raw);
        if (error.code === 'SESSION_CLOSED') me.refresh();
        throw error;
      }
    },
    [code, service, me, photo],
  );

  const setPhoto = useCallback(
    (next: string | null) => {
      setPhotoState(next);
      photoStore.set(code, next);
    },
    [code],
  );

  const state = snapshot?.me.state ?? null;
  if (snapshot?.counts) lastCounts.current = snapshot.counts;

  // Photos are fetched once, apart from the polled snapshot: the partners'
  // after the draw, and the participant's own when this device lost its copy.
  const partnersHavePhotos = state === 'assigned' && (snapshot?.partners ?? []).some((partner) => partner.hasPhoto);
  const ownPhotoMissing = snapshot?.me.hasPhoto === true && photo === null;
  const needPhotos = config.features.photo && (partnersHavePhotos || ownPhotoMissing);
  useEffect(() => {
    if (!needPhotos || photosLoaded.current) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    service
      .getPhotos(code)
      .then((set) => {
        if (cancelled) return;
        // Before the draw only the own photo comes back; ask again once partners are known.
        photosLoaded.current = partnersHavePhotos;
        if (set.me) {
          setPhotoState(set.me);
          photoStore.set(code, set.me);
        }
        setPartnerPhotos(Object.fromEntries(set.partners.map((entry) => [entry.shortCode, entry.image])));
      })
      .catch(() => {
        // The letter avatars stay; try a few more times, then leave it.
        if (!cancelled && photoAttempt < 4) timer = setTimeout(() => setPhotoAttempt((n) => n + 1), 3000);
      });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [needPhotos, partnersHavePhotos, code, service, photoAttempt]);

  // The draw happened while the card was open over the waiting screen: stay there.
  const heldOnWaiting = lightbox && (state === 'assigned' || state === 'unmatched');
  const playSequence = state === 'assigned' && !heldOnWaiting && !revealSeen && !prefersReducedMotion();

  const finishReveal = useCallback(() => {
    revealStore.markSeen(code);
    setRevealSeen(true);
  }, [code]);

  // Nothing to animate for these states (or motion is reduced): go straight to the result next time too.
  useEffect(() => {
    if (!revealSeen && !heldOnWaiting && state !== null && ['assigned', 'unmatched', 'excluded'].includes(state) && !playSequence) {
      finishReveal();
    }
  }, [revealSeen, heldOnWaiting, state, playSequence, finishReveal]);

  let screen: 'card' | 'waiting' | 'matching' | 'result' | 'mycard' | null = null;
  if (state === 'joined') screen = 'card';
  else if (state === 'submitted' || heldOnWaiting) screen = 'waiting';
  else if (playSequence) screen = 'matching';
  else if (state && onMyCardRoute && snapshot?.card) screen = 'mycard';
  else if (state) screen = 'result';

  // /my-card only exists after the draw; before it the card opens as a lightbox.
  useEffect(() => {
    if (onMyCardRoute && screen !== null && screen !== 'mycard' && screen !== 'matching') {
      navigate(basePath, { replace: true });
    }
  }, [onMyCardRoute, screen, navigate, basePath]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  if (!snapshot || !screen) {
    let content;
    if (identified && me.error && meErrorCode !== 'UNAUTHORIZED') {
      content =
        meErrorCode === 'SESSION_NOT_FOUND' ? (
          <ClosedScreen />
        ) : (
          <ErrorState title={extraCopy.state.loadErrorTitle} error={me.error} onRetry={me.refresh} />
        );
    } else if (identified || gate === 'checking') content = <LoadingState />;
    else if (gate === 'join') content = <JoinScreen demo={service.mode === 'mock'} onJoin={join} />;
    else if (gate === 'closed') content = <ClosedScreen />;
    else
      content = (
        <ErrorState title={extraCopy.state.loadErrorTitle} error={gateError} onRetry={() => setGateAttempt((n) => n + 1)} />
      );
    return (
      <div className="pz-app">
        <div className="pz-phone">
          <Stars stars={FIELD_STARS} />
          {content}
        </div>
      </div>
    );
  }

  const person = snapshot.me;
  const answers = snapshot.card?.answers ?? null;
  const partners = snapshot.partners ?? [];

  if (screen === 'matching') {
    return <MatchSequence me={person} photo={photo} partners={partners} onDone={finishReveal} />;
  }

  const chip: ChipState = screen === 'card' ? null : screen === 'waiting' ? 'waiting' : 'matched';
  const step = screen === 'card' ? 0 : screen === 'waiting' ? 1 : 2;

  return (
    <div className="pz-app">
      <div className="pz-phone">
        <Stars stars={FIELD_STARS} />
        <TopBar chip={chip} />
        {screen !== 'mycard' && <StepIndicator current={step} />}

        {screen === 'card' && (
          <CardFillScreen
            code={code}
            me={person}
            photoEnabled={config.features.photo}
            photo={photo}
            onPhoto={setPhoto}
            onSubmit={submit}
          />
        )}

        {screen === 'waiting' && (
          <WaitingScreen
            name={person.name}
            photo={photo}
            counts={snapshot.counts ?? lastCounts.current}
            reconnecting={me.connection === 'reconnecting'}
            onOpenCard={() => setLightbox(true)}
          />
        )}

        {screen === 'result' && (state === 'assigned' || state === 'unmatched' || state === 'excluded') && (
          <ResultScreen
            state={state}
            me={person}
            photo={photo}
            partners={partners}
            partnerPhotos={partnerPhotos}
            onShowCard={() => navigate(`${basePath}/my-card`)}
          />
        )}

        {screen === 'mycard' && answers && (
          <MyCardScreen me={person} photo={photo} answers={answers} onBack={() => navigate(basePath)} />
        )}
      </div>

      {screen === 'waiting' && lightbox && answers && (
        <CardLightbox
          me={person}
          photo={photo}
          answers={answers}
          counts={snapshot.counts ?? lastCounts.current}
          ready={heldOnWaiting ? (state === 'unmatched' ? 'solo' : 'matched') : false}
          onClose={() => setLightbox(false)}
          onContinue={() => setLightbox(false)}
        />
      )}
    </div>
  );
}
