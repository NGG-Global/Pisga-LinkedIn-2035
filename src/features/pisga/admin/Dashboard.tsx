import { useEffect, useRef, useState } from 'react';
import { Avatar } from '../components/Avatar';
import { PrimaryButton, SecondaryButton } from '../components/Buttons';
import { ConnectionIndicator } from '../components/ConnectionIndicator';
import { CheckIcon, DotsIcon } from '../components/icons';
import { SessionTitle } from '../components/Lockup';
import { QrCode } from '../components/QrCode';
import { publicUrl } from '../config';
import { copy, extraCopy, fill } from '../content';
import type { AdminParticipant, AdminSnapshot, DrawResult, PersonRef } from '../types';
import { ConfirmDrawDialog } from './ConfirmDrawDialog';
import { displayUrl } from './format';

const admin = copy.admin;

function Metric({ value, text, accent, delay }: { value: number; text: string[]; accent?: boolean; delay: number }) {
  return (
    <div className={`pz-metric p-rise p-d${delay} ${accent ? 'pz-metric--accent' : ''}`.trim()}>
      <span className="pz-metric__value">{value}</span>
      <span className="pz-metric__label">{text[0]}</span>
      <span className="pz-metric__hint">{text[1]}</span>
    </div>
  );
}

function PersonName({ person }: { person: PersonRef }) {
  return (
    <>
      <bdi>{person.name}</bdi>
      {person.showCode && (
        <>
          {' '}
          <bdi dir="ltr" className="pz-code pz-code--small">
            {person.shortCode}
          </bdi>
        </>
      )}
    </>
  );
}

/** Names and status only. The facilitator never receives answers. */
function ParticipantList({ participants }: { participants: AdminParticipant[] }) {
  if (participants.length === 0) return <p className="pz-people__empty">{admin.empty}</p>;
  return (
    <ul className="pz-people">
      {participants.map((person) => (
        <li key={person.id} className="pz-person p-fade">
          <Avatar name={person.name} size={40} variant="partner" className="pz-person__avatar" />
          <span className="pz-person__name">
            <PersonName person={person} />
          </span>
          <span className={`pz-pill ${person.submitted ? 'pz-pill--ready' : ''}`.trim()}>
            {person.submitted ? <CheckIcon size={12} /> : <DotsIcon size={12} />}
            {person.submitted ? admin.statusReady : admin.statusFilling}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Groups({ draw }: { draw: DrawResult }) {
  return (
    <>
      <div className="pz-groups">
        {draw.groups.map((group) => (
          <div key={group.ordinal} className={`pz-group p-pop ${group.size === 3 ? 'pz-group--trio' : ''}`.trim()}>
            <span className="pz-group__head">
              <span className="pz-group__label">{fill(admin.group, { nn: String(group.ordinal).padStart(2, '0') })}</span>
              <span className="pz-group__kind">{group.size === 3 ? admin.trio : admin.pair}</span>
            </span>
            {group.members.map((member) => (
              <span key={`${member.name}-${member.shortCode}`} className="pz-group__member">
                <Avatar name={member.name} size={30} variant="partner" />
                <span>
                  <PersonName person={member} />
                </span>
              </span>
            ))}
          </div>
        ))}
      </div>
      {draw.unassigned.length > 0 && (
        <div className="pz-leftout">
          <span className="pz-leftout__title">{admin.notAssigned}</span>
          <ul className="pz-leftout__names">
            {draw.unassigned.map((person) => (
              <li key={`${person.name}-${person.shortCode}`}>
                <PersonName person={person} />
                {person.submitted && <span className="pz-leftout__note"> ({extraCopy.admin.unmatchedSolo})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function JoinPanel({ code }: { code: string }) {
  const joinUrl = publicUrl(`/join/${code}`);
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const copyLink = async () => {
    const ok = await navigator.clipboard.writeText(joinUrl).then(
      () => true,
      () => false,
    );
    setCopied(ok ? 'yes' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied('no'), ok ? 1800 : 6000);
  };

  return (
    <section className="pz-panel pz-joinpanel" aria-labelledby="pz-join-title">
      <h2 id="pz-join-title" className="pz-panel__title pz-joinpanel__title">
        {admin.join}
      </h2>
      <div className="pz-qr-frame">
        <QrCode value={joinUrl} size={196} label={extraCopy.admin.qrAlt} />
      </div>
      <bdi dir="ltr" className="pz-joinpanel__url" data-testid="join-url">
        {displayUrl(joinUrl)}
      </bdi>
      <div className="pz-joinpanel__actions">
        <button type="button" className="p-btn pz-btn pz-btn--tertiary" onClick={copyLink}>
          {copied === 'yes' ? admin.copied : admin.copyLink}
        </button>
        <a className="p-btn pz-btn pz-btn--secondary pz-joinpanel__present" href={publicUrl(`/present/${code}`)} target="_blank" rel="noreferrer">
          {admin.openProjection}
        </a>
      </div>
      <span role="status" className="pz-joinpanel__status">
        {copied === 'failed' ? extraCopy.admin.copyFailed : ''}
      </span>
    </section>
  );
}

interface DashboardProps {
  snapshot: AdminSnapshot;
  connection: 'ok' | 'reconnecting';
  onDraw(expectedRevision: number): Promise<void>;
  onNewSession(): void;
}

export function Dashboard({ snapshot, connection, onDraw, onNewSession }: DashboardProps) {
  const { session, counts, participants, draw } = snapshot;
  const open = session.status === 'open';
  const [dialog, setDialog] = useState(false);
  const percent = counts.joined > 0 ? Math.round((counts.submitted / counts.joined) * 100) : 0;
  const assigned = draw ? draw.groups.reduce((sum, group) => sum + group.members.length, 0) : 0;

  return (
    <div className="pz-dash" data-session-id={session.id}>
      <div className="pz-dash__head">
        <div className="pz-dash__heading">
          <span className="pz-dash__eyebrow">
            {extraCopy.admin.eyebrow} · {admin.joinCode}{' '}
            <bdi dir="ltr" className="pz-code" data-testid="join-code">
              {session.code}
            </bdi>
          </span>
          <div className="pz-dash__title-row">
            <h1 className="pz-dash__title">
              <SessionTitle title={session.title} shine />
            </h1>
            <span className={`pz-badge pz-badge--lg ${open ? 'pz-badge--open' : 'pz-badge--done'}`} data-testid="session-status">
              <span className="p-dot-live pz-badge__dot" aria-hidden="true" />
              {open ? admin.statusOpenLong : admin.statusDoneLong}
            </span>
          </div>
        </div>
        <ConnectionIndicator connection={connection} />
      </div>

      {open ? (
        <div className="pz-metrics" data-testid="metrics">
          <Metric value={counts.joined} text={admin.metrics.joined} delay={1} />
          <Metric value={counts.filling} text={admin.metrics.filling} delay={2} />
          <Metric value={counts.submitted} text={admin.metrics.ready} accent delay={3} />
        </div>
      ) : (
        <div className="pz-metrics" data-testid="metrics">
          <Metric value={assigned} text={admin.metrics.assigned} accent delay={1} />
          <Metric value={draw?.pairCount ?? 0} text={admin.metrics.pairs} delay={2} />
          <Metric value={draw?.trioCount ?? 0} text={admin.metrics.trios} delay={3} />
          <Metric value={draw?.unassigned.length ?? 0} text={admin.metrics.unassigned} delay={4} />
        </div>
      )}

      {open && (
        <div className="pz-progress">
          <div className="pz-progress__row">
            <span>{fill(admin.progress, { ready: counts.submitted, joined: counts.joined })}</span>
            <span dir="ltr" className="pz-progress__pct">
              {percent}%
            </span>
          </div>
          <div className="pz-progress__track" aria-hidden="true">
            <div className="p-bar pz-progress__bar" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}

      <div className="pz-dash__columns">
        <section className="pz-panel pz-dash__main" aria-labelledby="pz-main-title">
          <div className="pz-panel__head">
            <h2 id="pz-main-title" className="pz-panel__title">
              {open ? admin.participants : admin.groupsTitle}
            </h2>
            <span className="pz-panel__note">{open ? admin.participantsNote : admin.groupsNote}</span>
          </div>
          {open ? <ParticipantList participants={participants} /> : draw && <Groups draw={draw} />}
        </section>

        <div className="pz-dash__side">
          <JoinPanel code={session.code} />

          {open ? (
            <section className="pz-panel pz-drawpanel" aria-labelledby="pz-draw-panel-title">
              <div className="p-sheen" aria-hidden="true" />
              <h2 id="pz-draw-panel-title" className="pz-panel__title">
                {admin.drawTitle}
              </h2>
              <p className="pz-panel__body">{admin.drawBody}</p>
              {counts.submitted === 1 && <p className="pz-drawpanel__one">{admin.drawOnlyOne}</p>}
              <PrimaryButton disabled={counts.submitted === 0} onClick={() => setDialog(true)}>
                {admin.drawButton}
              </PrimaryButton>
            </section>
          ) : (
            <section className="pz-panel" aria-labelledby="pz-done-title">
              <h2 id="pz-done-title" className="pz-panel__title">
                {admin.doneTitle}
              </h2>
              <p className="pz-panel__body">{admin.doneBody}</p>
              <SecondaryButton onClick={onNewSession}>{admin.newSession}</SecondaryButton>
            </section>
          )}
        </div>
      </div>

      {dialog && open && (
        <ConfirmDrawDialog
          snapshot={snapshot}
          onCancel={() => setDialog(false)}
          onConfirm={async (revision) => {
            await onDraw(revision);
            setDialog(false);
          }}
        />
      )}
    </div>
  );
}
