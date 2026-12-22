import React, { useState, useEffect } from 'react';
import { ArrowLeft, Camera, MapPin, Clock, ArrowDown } from 'lucide-react';

export interface TourHeroBannerProps {
  title: string;
  images: string[];
  categoryLabel?: string;
  durationLabel?: string;
  locationLabel?: string;
  subtitle?: string;
  backLabel?: string;
  onBack: () => void;
  wniStartingPriceFormatted?: string | null;
  wnaStartingPriceFormatted?: string | null;
  priceUnavailableLabel?: string;
  fromPriceLabel?: string;
  ctaLabel: string;
  onBookClick: () => void;
  onOpenLightbox?: (index: number) => void;
  bookingDisabled?: boolean;
  rightSlot?: React.ReactNode;
  emptyImageTitle?: string;
  emptyImageSubtitle?: string;
}

export const TourHeroBanner: React.FC<TourHeroBannerProps> = ({
  title,
  images,
  categoryLabel,
  durationLabel,
  locationLabel,
  subtitle,
  backLabel = 'Kembali',
  onBack,
  wniStartingPriceFormatted,
  wnaStartingPriceFormatted,
  priceUnavailableLabel = 'Harga belum tersedia',
  fromPriceLabel = 'Mulai dari',
  ctaLabel,
  onBookClick,
  onOpenLightbox,
  bookingDisabled = false,
  rightSlot,
  emptyImageTitle,
  emptyImageSubtitle
}) => {
  const validImages = images.filter((src) => typeof src === 'string' && src.trim().length > 0);
  const [activeIdx, setActiveIdx] = useState(0);
  const [imgErrorMap, setImgErrorMap] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setActiveIdx(0);
    setImgErrorMap({});
  }, [title, validImages.length]);

  const currentSrc = validImages[activeIdx] || validImages[0] || '';
  const hasCurrentError = !currentSrc || Boolean(imgErrorMap[activeIdx]);
  const metaParts = [categoryLabel, durationLabel, locationLabel].filter(Boolean);
  const hasAnyPrice = Boolean(wniStartingPriceFormatted || wnaStartingPriceFormatted);

  return (
    <section className="w-full overflow-hidden rounded-2xl bg-white border border-[#E2E8E5] shadow-sm">
      {/* Compact Hero Media */}
      <div className="relative h-[240px] sm:h-[300px] lg:h-[340px] w-full bg-[#1C352E] overflow-hidden">
        {!hasCurrentError ? (
          <img
            src={currentSrc}
            alt={title}
            referrerPolicy="no-referrer"
            onError={() => setImgErrorMap((prev) => ({ ...prev, [activeIdx]: true }))}
            onClick={() => onOpenLightbox?.(activeIdx)}
            className={`w-full h-full object-cover object-center transition-transform duration-500 ${onOpenLightbox ? 'cursor-zoom-in' : ''}`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center px-6 text-center bg-gradient-to-br from-[#315B4F] to-[#1A312A] text-white/85">
            <Camera className="w-10 h-10 mb-2 opacity-75" />
            <span className="text-sm font-semibold">
              {emptyImageTitle || locationLabel || 'Foto Destinasi Belum Diunggah'}
            </span>
            {emptyImageSubtitle && (
              <span className="mt-1 text-xs text-white/70 max-w-md">{emptyImageSubtitle}</span>
            )}
          </div>
        )}

        {/* Legible Gradient Scrim */}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0D1F1A]/90 via-[#0D1F1A]/35 to-[#0D1F1A]/20 pointer-events-none" />

        {/* Top Bar: Back + Optional Photo Counter */}
        <div className="absolute top-3 left-3 right-3 sm:top-4 sm:left-4 sm:right-4 flex items-center justify-between gap-3 z-10">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-black/45 hover:bg-black/65 text-white text-xs sm:text-sm font-medium backdrop-blur-sm transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>{backLabel}</span>
          </button>

          {validImages.length > 1 && onOpenLightbox && (
            <button
              type="button"
              onClick={() => onOpenLightbox(activeIdx)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl bg-black/45 hover:bg-black/65 text-white text-xs font-medium backdrop-blur-sm transition-colors cursor-pointer whitespace-nowrap tabular-nums"
            >
              <Camera className="w-3.5 h-3.5 shrink-0" />
              <span>{activeIdx + 1}/{validImages.length} Foto</span>
            </button>
          )}
        </div>

        {/* Bottom Text Overlay */}
        <div className="absolute inset-x-0 bottom-0 p-4 sm:p-6 z-10">
          <div className="max-w-3xl space-y-1.5">
            {metaParts.length > 0 && (
              <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-[#FFEC8C]">
                {metaParts.join(' · ')}
              </p>
            )}
            <h1 className="text-xl sm:text-2xl lg:text-[28px] font-bold text-white leading-tight tracking-tight text-balance">
              {title}
            </h1>
            {subtitle && (
              <p className="hidden sm:block text-sm text-white/85 line-clamp-2 max-w-2xl leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Compact Action Strip (Mobile + Desktop) */}
      <div className="px-4 py-3 sm:px-6 sm:py-4 bg-white border-t border-[#E2E8E5] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 min-w-0">
          {/* Thumbnail Switcher on md+ */}
          {validImages.length > 1 && (
            <div className="hidden md:flex items-center gap-1.5 shrink-0">
              {validImages.slice(0, 4).map((src, idx) => (
                <button
                  key={`${src}-${idx}`}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  aria-label={`Lihat foto ${idx + 1}`}
                  className={`w-12 h-9 rounded-lg overflow-hidden border transition-all cursor-pointer shrink-0 ${
                    idx === activeIdx
                      ? 'border-[#315B4F] ring-2 ring-[#315B4F]/25'
                      : 'border-gray-200 opacity-75 hover:opacity-100'
                  }`}
                >
                  <img
                    src={src}
                    alt={`${title} ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}

          {/* Starting Price Readout */}
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 min-w-0">
            {hasAnyPrice ? (
              <>
                {wniStartingPriceFormatted && (
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[11px] font-medium text-gray-500">{fromPriceLabel} (WNI)</span>
                    <span className="text-base sm:text-lg font-bold text-[#315B4F] tabular-nums">
                      {wniStartingPriceFormatted}
                    </span>
                    <span className="text-[11px] text-gray-500">/pax</span>
                  </div>
                )}
                {wnaStartingPriceFormatted && (
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[11px] font-medium text-gray-500">WNA</span>
                    <span className="text-sm sm:text-base font-bold text-gray-800 tabular-nums">
                      {wnaStartingPriceFormatted}
                    </span>
                    <span className="text-[11px] text-gray-500">/pax</span>
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm font-medium text-amber-800">{priceUnavailableLabel}</p>
            )}
          </div>
        </div>

        {/* Quick Info + Primary CTA */}
        <div className="flex items-center gap-3 shrink-0">
          {rightSlot}
          <button
            type="button"
            onClick={onBookClick}
            disabled={bookingDisabled}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#FFEC8C] hover:bg-[#f5df70] disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed text-[#1A312A] text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shadow-xs"
          >
            <span>{ctaLabel}</span>
            <ArrowDown className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </div>

      {/* Mobile Key Info Strip */}
      {(durationLabel || locationLabel) && (
        <div className="sm:hidden px-4 py-2 bg-[#F8FAF9] border-t border-[#E2E8E5] flex items-center gap-4 text-xs text-gray-600">
          {durationLabel && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <Clock className="w-3.5 h-3.5 text-[#315B4F]" />
              {durationLabel}
            </span>
          )}
          {locationLabel && (
            <span className="inline-flex items-center gap-1 truncate">
              <MapPin className="w-3.5 h-3.5 text-[#315B4F] shrink-0" />
              <span className="truncate">{locationLabel}</span>
            </span>
          )}
        </div>
      )}
    </section>
  );
};
