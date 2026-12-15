import { useRef } from 'react';
import { extraCopy } from '../content';
import type { MockActivityService } from '../services/mock/MockActivityService';

const NAMES = ['ענבל', 'יונתן', 'Sarah', 'משה', 'קרן', 'נדב', 'אורית', 'יואב', 'מיכל', 'דנה', 'דנה', 'רונן'];

interface DemoPanelProps {
  service: MockActivityService;
  sessionId: string;
  open: boolean;
  onReset(): void;
}

/**
 * Scenario controls for demonstrations. Rendered only by the Mock adapter and
 * only with ?demo=1 in the address: it is never part of the real interface.
 */
export function DemoPanel({ service, sessionId, open, onReset }: DemoPanelProps) {
  const text = extraCopy.admin;
  const next = useRef(0);
  const offlineTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const add = () => {
    service.demo.addParticipant(sessionId, NAMES[next.current % NAMES.length]);
    next.current += 1;
  };
  const dropAndReturn = () => {
    service.demo.setOffline(true);
    if (offlineTimer.current) clearTimeout(offlineTimer.current);
    offlineTimer.current = setTimeout(() => service.demo.setOffline(false), 9000);
  };

  return (
    <div className="pz-demo">
      <span className="pz-demo__label">{text.demoPanel}</span>
      <button type="button" className="p-btn pz-btn pz-btn--tertiary pz-demo__btn" disabled={!open} onClick={add}>
        {text.demoAdd}
      </button>
      <button
        type="button"
        className="p-btn pz-btn pz-btn--tertiary pz-demo__btn"
        disabled={!open}
        onClick={() => service.demo.submitNext(sessionId)}
      >
        {text.demoSubmit}
      </button>
      <button type="button" className="p-btn pz-btn pz-btn--tertiary pz-demo__btn" onClick={dropAndReturn}>
        {text.demoOffline}
      </button>
      <button
        type="button"
        className="p-btn pz-btn pz-btn--tertiary pz-demo__btn"
        onClick={() => {
          service.demo.reset();
          onReset();
        }}
      >
        {text.demoReset}
      </button>
    </div>
  );
}
