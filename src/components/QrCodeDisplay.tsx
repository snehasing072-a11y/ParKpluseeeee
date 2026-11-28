import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, QrCode } from 'lucide-react';

interface QrCodeDisplayProps {
  value: string;
  bookingReference?: string;
  size?: number;
}

export function QrCodeDisplay({ value, bookingReference, size = 196 }: QrCodeDisplayProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setRenderError(null);
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#101828',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setRenderError('Unable to render QR graphic.');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white p-4 text-center">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={bookingReference ? `QR pass for booking ${bookingReference}` : 'Booking QR pass'}
          width={size}
          height={size}
          className="rounded-lg border border-slate-100 bg-white"
        />
      ) : renderError ? (
        <div
          style={{ width: size, height: size }}
          className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-[#F5F7FA] p-4 text-xs text-slate-500"
        >
          <QrCode className="mb-2 h-8 w-8 text-slate-400" />
          <span>{renderError}</span>
        </div>
      ) : (
        <div
          style={{ width: size, height: size }}
          className="animate-pulse rounded-lg bg-slate-100"
        />
      )}

      <div className="mt-3 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-left">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Gate QR Token
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#008C99] hover:text-[#101828]"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <p className="mt-1 break-all font-mono text-[11px] text-[#101828] select-all">
          {value}
        </p>
      </div>
    </div>
  );
}
