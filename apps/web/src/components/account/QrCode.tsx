import QRCode from 'qrcode';

export interface QrCodeProps {
  value: string;
  /** Accessible name, e.g. «QR-Code für die Authenticator-App». */
  label: string;
  size?: number;
}

const QUIET_ZONE = 4;

/** A QR code drawn as one SVG path; the text stays on the page and goes nowhere. */
export function QrCode({ value, label, size = 184 }: QrCodeProps) {
  const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
  const width = modules.size + QUIET_ZONE * 2;
  let path = '';
  for (let row = 0; row < modules.size; row += 1) {
    for (let column = 0; column < modules.size; column += 1) {
      if (modules.get(row, column)) {
        path += `M${column + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
      }
    }
  }
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${width} ${width}`}
      shapeRendering="crispEdges"
    >
      <rect width={width} height={width} fill="#fff" />
      <path d={path} fill="#242333" />
    </svg>
  );
}
