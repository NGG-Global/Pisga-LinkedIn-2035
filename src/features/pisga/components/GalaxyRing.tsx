// A ring of anonymous mini-cards on an ellipse. Pure 2D: the ellipse is a
// circle squashed with scaleY(.42) (class g-ell on the parent), and each card
// undoes the squash and the rotation so it stays upright. Shared by the waiting
// panel and the matching sequence. Cards never carry a name or a photo.

interface GalaxyRingProps {
  count: number;
  radius: number;
  /** Angle of the first card, in degrees. */
  offset?: number;
  /** Seconds per turn; must match the CSS (24 s, or 34 s when `reverse`). */
  duration?: number;
  reverse?: boolean;
  small?: boolean;
  /** Cards from this index on are drawn as "still filling" (dashed, grey). */
  waitingFrom?: number;
}

export function GalaxyRing({
  count,
  radius,
  offset = 0,
  duration = 24,
  reverse = false,
  small = false,
  waitingFrom = Number.POSITIVE_INFINITY,
}: GalaxyRingProps) {
  return (
    <div className={`g-ring ${reverse ? 'rev' : ''}`.trim()}>
      {Array.from({ length: count }, (_, index) => {
        const theta = (offset + (index * 360) / count) % 360;
        const fraction = theta / 360;
        const delay = reverse ? -((1 - fraction) * duration) : -(fraction * duration);
        return (
          <div
            key={index}
            className="g-slot"
            style={{ transform: `rotate(${theta.toFixed(1)}deg) translateY(-${radius}px) rotate(${(-theta).toFixed(1)}deg)` }}
          >
            <div className="g-ctr">
              <div className="g-face">
                <div className="g-depth" style={{ animationDelay: `${delay.toFixed(2)}s` }}>
                  <div className={`g-card ${small ? 'sm' : ''} ${index >= waitingFrom ? 'wait' : ''}`.trim()}>
                    <i />
                    <b />
                    <b />
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
