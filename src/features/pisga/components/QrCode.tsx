import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

interface QrCodeProps {
  /** The public join URL. Nothing else is ever encoded: no token, no secret. */
  value: string;
  size: number;
  label: string;
}

/** QR code rendered locally as SVG. No external service sees the link. */
export function QrCode({ value, size, label }: QrCodeProps) {
  const { count, path } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const modules = qr.getModuleCount();
    let d = '';
    for (let row = 0; row < modules; row += 1) {
      let run = 0;
      for (let col = 0; col <= modules; col += 1) {
        const dark = col < modules && qr.isDark(row, col);
        if (dark) run += 1;
        else if (run > 0) {
          d += `M${col - run} ${row}h${run}v1h-${run}z`;
          run = 0;
        }
      }
    }
    return { count: modules, path: d };
  }, [value]);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`-1 -1 ${count + 2} ${count + 2}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <path fill="#0A1638" d={path} />
    </svg>
  );
}
