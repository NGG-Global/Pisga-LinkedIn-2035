import { useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { Lockup } from '../components/Lockup';
import { QrCode } from '../components/QrCode';
import { PROJECTION_STARS, Stars } from '../components/Stars';
import { useFitScale } from '../components/useFitScale';
import { publicUrl } from '../config';
import { copy, extraCopy, fill } from '../content';
import { displayUrl } from '../admin/format';
import { getActivityService } from '../services';
import { useLiveQuery } from '../services/useLiveQuery';
import type { PublicSession } from '../types';
import './projection.css';

const WIDTH = 1280;
const HEIGHT = 720;

/**
 * The plenary screen: QR code, backup link and the number of ready cards.
 * It uses the public endpoint only, so it can never show a name or an answer.
 */
export function ProjectionScreen() {
  const { code: rawCode = '' } = useParams();
  const code = rawCode.toUpperCase();
  const service = useMemo(() => getActivityService(), []);
  const scale = useFitScale(WIDTH, HEIGHT);
  const text = copy.projection;

  const live = useLiveQuery<PublicSession>({
    key: `public:${code}`,
    service,
    fetch: () => service.getPublicSession(code),
    channelId: (data) => data.channelId,
    isSettled: (data) => data.status === 'drawn',
    pace: 'relaxed',
  });

  useEffect(() => {
    document.title = `${copy.brand.lockup} | ${extraCopy.common.pisgaLogoShort}`;
  }, []);

  const session = live.data;
  const missing = !session && live.error !== null;
  const joinUrl = publicUrl(`/join/${code}`);
  const [before, after] = text.backup.split('{url}');
  const [readyBefore, readyAfter] = text.ready.split('{n}');

  return (
    <div className="pz-projection-viewport">
      <div className="pz-projection" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <img className="p-drift pz-projection__hero" src={`${import.meta.env.BASE_URL}brand/summit-hero.webp`} alt="" aria-hidden="true" />
        <div className="pz-projection__shade" aria-hidden="true" />
        <Stars stars={PROJECTION_STARS} />
        <img
          className="pz-projection__pisga"
          src={`${import.meta.env.BASE_URL}brand/pisga-logo-white.png`}
          alt={extraCopy.common.pisgaLogoAlt}
        />
        <img
          className="pz-projection__maccabi"
          src={`${import.meta.env.BASE_URL}brand/maccabi-logo-white.png`}
          alt={extraCopy.common.maccabiLogoAlt}
        />

        {session?.status === 'open' && (
          <>
            <div className="pz-projection__text">
              <span className="p-rise pz-projection__eyebrow">{copy.brand.sessionEyebrow}</span>
              <div className="p-rise p-d1 pz-projection__lockup-row">
                <Lockup shine className="pz-projection__lockup" />
              </div>
              <div className="p-rule pz-projection__rule" aria-hidden="true" />
              <p className="p-rise p-d3 pz-projection__cta">{text.cta}</p>
              <p className="p-rise p-d4 pz-projection__backup">
                {before}
                <bdi dir="ltr" data-testid="projection-url">
                  {displayUrl(joinUrl)}
                </bdi>
                {after}
              </p>
              <span className="p-rise p-d5 pz-projection__ready" role="status">
                <span className="p-dot-live pz-projection__dot" aria-hidden="true" />
                <span>
                  {readyBefore}
                  <b data-testid="projection-ready">{session.readyCount}</b>
                  {readyAfter}
                </span>
              </span>
            </div>
            <div className="pz-projection__qr">
              <div className="p-ping pz-projection__ping" aria-hidden="true" />
              <div className="p-ping late pz-projection__ping" aria-hidden="true" />
              <div className="p-pop p-d2 pz-projection__qr-card">
                <QrCode value={joinUrl} size={300} label={extraCopy.projection.qrAlt} />
              </div>
            </div>
          </>
        )}

        {session?.status === 'drawn' && (
          <div className="p-fade pz-projection__after" role="status">
            <div className="p-pop pz-projection__phone" aria-hidden="true">
              <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#0A1638" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect className="p-draw" pathLength={1} x="7" y="2.5" width="10" height="19" rx="2.5" />
                <path d="M11 18.5h2" />
              </svg>
            </div>
            <p className="p-shine p-rise p-d1 pz-projection__done">{text.doneTitle}</p>
            <div className="p-rule pz-projection__rule pz-projection__rule--centre" aria-hidden="true" />
            <p className="p-rise p-d3 pz-projection__check">{text.doneBody}</p>
          </div>
        )}

        {missing && (
          <div className="pz-projection__after" role="alert">
            <p className="pz-projection__check">{extraCopy.projection.unavailable}</p>
            <p className="pz-projection__backup">{extraCopy.projection.unavailableBody}</p>
          </div>
        )}

        {session && live.connection === 'reconnecting' && (
          <span className="pz-projection__sync" role="status">
            {fill(extraCopy.state.reconnecting, {})}
          </span>
        )}
      </div>
    </div>
  );
}
