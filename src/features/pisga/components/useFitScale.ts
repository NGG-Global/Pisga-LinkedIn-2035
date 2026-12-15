import { useEffect, useState } from 'react';

/** Scale factor that fits a fixed-size stage into the viewport. */
export function useFitScale(width: number, height: number, max = Number.POSITIVE_INFINITY): number {
  const compute = () =>
    typeof window === 'undefined' ? 1 : Math.min(window.innerWidth / width, window.innerHeight / height, max);
  const [scale, setScale] = useState(compute);
  useEffect(() => {
    const onResize = () => setScale(compute());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, max]);
  return scale;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}
