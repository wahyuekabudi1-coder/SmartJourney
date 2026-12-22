import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  MAX_TOUR_GALLERY_IMAGES,
  SAFE_TOUR_PAYLOAD_BYTES,
  SERVER_MAX_PAYLOAD_BYTES,
  estimateBase64DecodedBytes,
  estimateJsonPayloadBytes,
  formatBytes,
  optimizeImageFile,
  uploadOptimizedImageToServer,
  validateImageFile,
  type GalleryPhotoMeta,
} from '../utils/imageOptimizer';

interface OptimizedGalleryManagerProps {
  gallery: string[];
  onChange: (nextGallery: string[], nextCover: string) => void;
  uploadPrefix: 'tour-gallery' | 'sharetour-gallery';
  inputId: string;
  isDark?: boolean;
  onNotify?: (message: string) => void;
}

const ACCEPTED_TYPES =
  'image/jpeg,image/png,image/webp,image/avif,image/gif,.jpg,.jpeg,.png,.webp,.avif,.gif';

export const OptimizedGalleryManager: React.FC<OptimizedGalleryManagerProps> = ({
  gallery,
  onChange,
  uploadPrefix,
  inputId,
  isDark = true,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdxRef = useRef<number | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');
  const [progress, setProgress] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [photoMetaMap, setPhotoMetaMap] = useState<Record<string, GalleryPhotoMeta>>({});

  const summary = useMemo(() => {
    let totalOriginal = 0;
    let totalOptimized = 0;
    let trackedCount = 0;
    let legacyBase64Bytes = 0;

    for (const url of gallery) {
      const meta = photoMetaMap[url];
      if (meta) {
        totalOriginal += meta.originalBytes;
        totalOptimized += meta.optimizedBytes;
        trackedCount++;
      } else if (url && url.startsWith('data:image/')) {
        legacyBase64Bytes += estimateBase64DecodedBytes(url);
      }
    }

    const totalPayloadBytes = estimateJsonPayloadBytes({ gallery });
    const savingsPercent =
      totalOriginal > 0
        ? Math.max(0, Math.round(((totalOriginal - totalOptimized) / totalOriginal) * 100))
        : 0;

    return {
      totalOriginal,
      totalOptimized,
      trackedCount,
      legacyBase64Bytes,
      totalPayloadBytes,
      savingsPercent,
      isOverSafeLimit: totalPayloadBytes > SAFE_TOUR_PAYLOAD_BYTES,
      isOverServerLimit: totalPayloadBytes > SERVER_MAX_PAYLOAD_BYTES,
    };
  }, [gallery, photoMetaMap]);

  const notify = (msg: string) => {
    if (onNotify) onNotify(msg);
  };

  const processBatch = async (files: FileList | File[], replaceIndex: number | null = null) => {
    if (isProcessing) return;
    const rawFiles = Array.from(files);
    if (rawFiles.length === 0) return;

    setErrors([]);
    const newErrors: string[] = [];

    if (replaceIndex === null) {
      const remainingSlots = MAX_TOUR_GALLERY_IMAGES - gallery.length;
      if (remainingSlots <= 0) {
        setErrors([`Batas maksimal galeri tercapai (${MAX_TOUR_GALLERY_IMAGES} foto). Hapus foto lama terlebih dahulu untuk menambah yang baru.`]);
        return;
      }
      if (rawFiles.length > remainingSlots) {
        newErrors.push(
          `Hanya ${remainingSlots} slot tersisa (maksimal ${MAX_TOUR_GALLERY_IMAGES} foto). Hanya ${remainingSlots} foto pertama yang diproses.`
        );
      }
    }

    const filesToProcess =
      replaceIndex !== null
        ? rawFiles.slice(0, 1)
        : rawFiles.slice(0, Math.max(0, MAX_TOUR_GALLERY_IMAGES - gallery.length));

    setIsProcessing(true);
    setProgress(0);

    const addedUrls: string[] = [];
    const addedMeta: Record<string, GalleryPhotoMeta> = {};

    try {
      for (let i = 0; i < filesToProcess.length; i++) {
        const file = filesToProcess[i];
        const stepBase = (i / filesToProcess.length) * 100;
        const stepSpan = 100 / filesToProcess.length;

        const validation = validateImageFile(file);
        if (!validation.valid) {
          newErrors.push(validation.error || `File "${file.name}" tidak valid.`);
          setProgress(Math.round(stepBase + stepSpan));
          continue;
        }

        try {
          setStatusLabel(`Mengompres foto ${i + 1}/${filesToProcess.length}: ${file.name}`);
          setProgress(Math.round(stepBase + stepSpan * 0.25));
          const optimized = await optimizeImageFile(file);

          setStatusLabel(`Mengunggah foto ${i + 1}/${filesToProcess.length} (${formatBytes(optimized.optimizedBytes)})...`);
          setProgress(Math.round(stepBase + stepSpan * 0.7));
          const uploaded = await uploadOptimizedImageToServer(optimized, uploadPrefix);

          addedUrls.push(uploaded.url);
          addedMeta[uploaded.url] = {
            url: uploaded.url,
            fileName: file.name,
            originalBytes: optimized.originalBytes,
            optimizedBytes: optimized.optimizedBytes,
            width: optimized.width,
            height: optimized.height,
            mimeType: optimized.mimeType,
            wasSkipped: optimized.wasSkipped,
            savingsPercent: optimized.savingsPercent,
            uploadedToServer: true,
            storageMode: uploaded.storageMode,
          };
          setProgress(Math.round(stepBase + stepSpan));
        } catch (err: any) {
          const msg = err?.message || 'Gagal memproses atau mengunggah foto.';
          newErrors.push(`"${file.name}": ${msg}`);
          setProgress(Math.round(stepBase + stepSpan));
        }
      }

      if (addedUrls.length > 0) {
        setPhotoMetaMap((prev) => ({ ...prev, ...addedMeta }));
        if (replaceIndex !== null && replaceIndex >= 0 && replaceIndex < gallery.length) {
          const nextGallery = [...gallery];
          nextGallery[replaceIndex] = addedUrls[0];
          onChange(nextGallery, nextGallery[0] || '');
          notify(`Foto slide #${replaceIndex + 1} berhasil diganti & dioptimalkan!`);
        } else {
          const nextGallery = [...gallery, ...addedUrls];
          onChange(nextGallery, nextGallery[0] || '');
          notify(`Berhasil mengoptimalkan & mengunggah ${addedUrls.length} foto ke galeri!`);
        }
      }

      if (newErrors.length > 0) {
        setErrors(newErrors);
      }
    } finally {
      setIsProcessing(false);
      setStatusLabel('');
      setProgress(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (replaceInputRef.current) replaceInputRef.current.value = '';
      replaceTargetIdxRef.current = null;
    }
  };

  const handleMove = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= gallery.length) return;
    const next = [...gallery];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onChange(next, next[0] || '');
    notify(toIdx === 0 ? 'Foto dipindah ke Slide 1 (Thumbnail utama)' : 'Urutan galeri diperbarui');
  };

  const handleRemove = (idx: number) => {
    const next = gallery.filter((_, i) => i !== idx);
    onChange(next, next[0] || '');
    notify('Foto dihapus dari galeri');
  };

  const handleTriggerReplace = (idx: number) => {
    if (isProcessing) return;
    replaceTargetIdxRef.current = idx;
    replaceInputRef.current?.click();
  };

  const remainingSlots = Math.max(0, MAX_TOUR_GALLERY_IMAGES - gallery.length);

  return (
    <div className="space-y-4">
      {/* Hidden native inputs */}
      <input
        ref={fileInputRef}
        type="file"
        id={inputId}
        multiple
        accept={ACCEPTED_TYPES}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            void processBatch(e.target.files, null);
          }
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept={ACCEPTED_TYPES}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && replaceTargetIdxRef.current !== null) {
            void processBatch(e.target.files, replaceTargetIdxRef.current);
          }
        }}
      />

      {/* Drag & Drop Upload Zone */}
      <div
        onClick={() => {
          if (!isProcessing) fileInputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!isProcessing) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (!isProcessing && e.dataTransfer.files) {
            void processBatch(e.dataTransfer.files, null);
          }
        }}
        className={`border-2 border-dashed rounded-xl p-6 sm:p-8 text-center transition-all ${
          isProcessing ? 'cursor-wait opacity-95 border-amber-500/60 bg-amber-500/5' : 'cursor-pointer'
        } ${
          isDragging
            ? 'border-amber-500 bg-amber-500/10'
            : isDark
              ? 'border-neutral-700 hover:border-amber-500 hover:bg-neutral-900/60'
              : 'border-slate-300 hover:border-amber-500 hover:bg-slate-50'
        }`}
      >
        {isProcessing ? (
          <div className="space-y-3">
            <RefreshCw className="h-8 w-8 text-amber-500 animate-spin mx-auto" />
            <div className={`text-xs font-bold ${isDark ? 'text-neutral-200' : 'text-slate-800'}`}>
              {statusLabel || 'Mengoptimalkan & mengunggah foto...'}
            </div>
            <div className={`w-64 max-w-full ${isDark ? 'bg-neutral-800' : 'bg-slate-200'} h-2 rounded-full overflow-hidden mx-auto`}>
              <div
                className="bg-amber-500 h-full transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="text-[10px] font-mono text-neutral-400">{progress}% Selesai</span>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="h-10 w-10 bg-amber-500/10 text-amber-500 rounded-full flex items-center justify-center mx-auto">
              <Upload className="h-5 w-5" />
            </div>
            <div className={`text-xs font-bold ${isDark ? 'text-neutral-200' : 'text-slate-800'}`}>
              Drag &amp; Drop Foto di Sini, atau <span className="text-amber-500 underline">Pilih File dari Perangkat</span>
            </div>
            <p className="text-[10px] text-neutral-400">
              JPG, PNG, WebP, AVIF, GIF • Otomatis dikompres ke WebP (maks. 1920px, target ≤1–1.5 MB/foto) • Sisa {remainingSlots} dari {MAX_TOUR_GALLERY_IMAGES} slot
            </p>
          </div>
        )}
      </div>

      {/* Summary Bar: count, compression savings & JSON payload estimate */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[11px] ${
          summary.isOverServerLimit
            ? 'border-red-500/50 bg-red-500/10 text-red-400'
            : summary.isOverSafeLimit
              ? 'border-amber-500/50 bg-amber-500/10 text-amber-400'
              : isDark
                ? 'border-neutral-800 bg-neutral-900/60 text-neutral-300'
                : 'border-slate-200 bg-slate-50 text-slate-700'
        }`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono font-bold">
            Foto: <span className="text-amber-500">{gallery.length}</span>/{MAX_TOUR_GALLERY_IMAGES}
          </span>
          {summary.trackedCount > 0 && (
            <span className="flex items-center gap-1 font-mono text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              {formatBytes(summary.totalOriginal)} → {formatBytes(summary.totalOptimized)}
              {summary.savingsPercent > 0 ? ` (-${summary.savingsPercent}%)` : ''}
            </span>
          )}
          {summary.legacyBase64Bytes > 0 && (
            <span className="font-mono text-amber-400">
              Foto lama Base64: ~{formatBytes(summary.legacyBase64Bytes)}
            </span>
          )}
        </div>
        <span className="font-mono font-bold">
          Payload galeri: {formatBytes(summary.totalPayloadBytes)} / {formatBytes(SAFE_TOUR_PAYLOAD_BYTES)} aman
        </span>
      </div>

      {/* Per-file validation / upload errors */}
      {errors.length > 0 && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-red-400">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Beberapa foto tidak dapat diproses ({errors.length})</span>
            </div>
            <button
              type="button"
              onClick={() => setErrors([])}
              className="text-red-400 hover:text-red-300 cursor-pointer"
              title="Tutup pesan error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="list-disc list-inside space-y-0.5 text-[11px] text-red-300">
            {errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Gallery Grid Preview */}
      {gallery.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <span className="text-[10px] font-black text-neutral-400 uppercase tracking-wider">
              Preview Galeri ({gallery.length} Foto)
            </span>
            <span className="text-[9px] text-amber-500 font-bold font-mono uppercase tracking-wider">
              Slide 1 otomatis menjadi Thumbnail (Cover)
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {gallery.map((imgUrl, idx) => {
              const isCover = idx === 0;
              const meta = photoMetaMap[imgUrl];
              const isLegacyBase64 = imgUrl.startsWith('data:image/');

              return (
                <div
                  key={`${idx}-${imgUrl.slice(-24)}`}
                  className={`group relative aspect-[4/3] rounded-xl overflow-hidden border transition-all ${
                    isCover
                      ? 'border-amber-500 ring-2 ring-amber-500/25'
                      : isDark
                        ? 'border-neutral-800 bg-neutral-900'
                        : 'border-slate-200 bg-slate-100'
                  }`}
                >
                  <img
                    src={imgUrl}
                    alt={`Galeri foto ${idx + 1}`}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />

                  {/* Top Cover Badge */}
                  {isCover && (
                    <div className="absolute top-1.5 left-1.5 bg-amber-500 text-neutral-950 font-black font-mono text-[8px] uppercase tracking-wider px-1.5 py-0.5 rounded shadow">
                      Cover #1
                    </div>
                  )}

                  {/* Bottom Info Badge (always readable) */}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 py-1.5 flex items-center justify-between gap-1">
                    <span className="text-[9px] font-mono text-neutral-200 truncate">
                      {meta
                        ? `${formatBytes(meta.optimizedBytes)}${meta.wasSkipped ? ' (optimal)' : ` (-${meta.savingsPercent}%)`}`
                        : isLegacyBase64
                          ? `Base64 ~${formatBytes(estimateBase64DecodedBytes(imgUrl))}`
                          : `Slide #${idx + 1}`}
                    </span>
                    {meta && (
                      <span className="text-[8px] font-mono text-emerald-400 shrink-0">
                        {meta.width}×{meta.height}
                      </span>
                    )}
                  </div>

                  {/* Hover Action Overlay */}
                  <div className="absolute inset-0 bg-black/65 opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex flex-col justify-between p-2 transition-opacity">
                    <div className="flex justify-between items-center gap-1">
                      <div className="flex gap-1">
                        <button
                          type="button"
                          disabled={idx === 0 || isProcessing}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMove(idx, idx - 1);
                          }}
                          className={`p-1.5 rounded bg-neutral-900/90 text-white hover:bg-neutral-700 transition-colors cursor-pointer ${
                            idx === 0 ? 'opacity-30 cursor-not-allowed' : ''
                          }`}
                          title="Geser Kiri (Jadikan Thumbnail)"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === gallery.length - 1 || isProcessing}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMove(idx, idx + 1);
                          }}
                          className={`p-1.5 rounded bg-neutral-900/90 text-white hover:bg-neutral-700 transition-colors cursor-pointer ${
                            idx === gallery.length - 1 ? 'opacity-30 cursor-not-allowed' : ''
                          }`}
                          title="Geser Kanan"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex gap-1">
                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleTriggerReplace(idx);
                          }}
                          className="p-1.5 rounded bg-amber-500/90 hover:bg-amber-500 text-neutral-950 cursor-pointer"
                          title="Ganti Foto Ini"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemove(idx);
                          }}
                          className="p-1.5 rounded bg-red-500/90 hover:bg-red-500 text-white cursor-pointer"
                          title="Hapus Foto"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="text-[9px] font-mono text-neutral-200 truncate">
                      {meta ? `${formatBytes(meta.originalBytes)} → ${formatBytes(meta.optimizedBytes)}` : `Slide #${idx + 1}`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
