import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  HardDrive,
  ImageOff,
  Link2,
  RefreshCw,
  RotateCcw,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  MAX_ORIGINAL_FILE_BYTES,
  MAX_TOUR_GALLERY_IMAGES,
  SERVER_MAX_SINGLE_UPLOAD_BYTES,
  estimateBase64DecodedBytes,
  fetchMediaStorageStatus,
  formatBytes,
  isHeicFileNameOrMime,
  isPermanentImageUrl,
  isTemporaryOrUnsafeUrl,
  optimizeImageFile,
  uploadOptimizedImageToServer,
  validateImageFile,
  type GalleryPhotoMeta,
  type MediaStorageStatusInfo,
} from '../utils/imageOptimizer';

export interface GalleryUploadState {
  isUploading: boolean;
  failedCount: number;
  activeCount: number;
}

interface OptimizedGalleryManagerProps {
  gallery: string[];
  onChange: (nextGallery: string[], nextCover: string) => void;
  uploadPrefix: 'tour-gallery' | 'sharetour-gallery';
  inputId: string;
  isDark?: boolean;
  minPhotos?: number;
  onNotify?: (message: string) => void;
  onUploadStateChange?: (state: GalleryUploadState) => void;
}

type QueueStatus = 'waiting' | 'converting-heic' | 'optimizing' | 'uploading' | 'saved' | 'failed';

interface UploadQueueItem {
  id: string;
  file: File;
  previewUrl: string;
  previewBroken?: boolean;
  fileName: string;
  originalBytes: number;
  optimizedBytes?: number;
  savingsPercent?: number;
  width?: number;
  height?: number;
  status: QueueStatus;
  error?: string;
  replaceIndex: number | null;
  uploadedUrl?: string;
}

const ACCEPTED_TYPES =
  'image/jpeg,image/png,image/webp,image/avif,image/gif,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.avif,.gif,.heic,.heif';

const STATUS_LABEL: Record<QueueStatus, string> = {
  waiting: 'Menunggu',
  'converting-heic': 'Mengonversi HEIC',
  optimizing: 'Mengoptimalkan',
  uploading: 'Mengunggah',
  saved: 'Berhasil tersimpan',
  failed: 'Gagal',
};

function makeQueueId(): string {
  return `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const OptimizedGalleryManager: React.FC<OptimizedGalleryManagerProps> = ({
  gallery,
  onChange,
  uploadPrefix,
  inputId,
  isDark = true,
  minPhotos = 0,
  onNotify,
  onUploadStateChange,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdxRef = useRef<number | null>(null);
  const galleryRef = useRef<string[]>(gallery);
  const isBatchRunningRef = useRef(false);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const [isDragging, setIsDragging] = useState(false);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [photoMetaMap, setPhotoMetaMap] = useState<Record<string, GalleryPhotoMeta>>({});
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});
  const [storageStatus, setStorageStatus] = useState<MediaStorageStatusInfo | null>(null);

  // Optional collapsed URL paste helper
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const [manualUrlError, setManualUrlError] = useState('');

  // Keep latest gallery ref synchronized so sequential uploads never overwrite state
  useEffect(() => {
    galleryRef.current = gallery;
  }, [gallery]);

  // Fetch honest storage status once on mount
  useEffect(() => {
    let active = true;
    fetchMediaStorageStatus().then((status) => {
      if (active && status) setStorageStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  // Revoke any local preview object URLs on unmount to prevent memory leaks
  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      urls.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      });
      urls.clear();
    };
  }, []);

  const uploadState = useMemo<GalleryUploadState>(() => {
    let activeCount = 0;
    let failedCount = 0;
    for (const item of queue) {
      if (
        item.status === 'waiting' ||
        item.status === 'converting-heic' ||
        item.status === 'optimizing' ||
        item.status === 'uploading'
      ) {
        activeCount++;
      } else if (item.status === 'failed') {
        failedCount++;
      }
    }
    return {
      isUploading: activeCount > 0,
      failedCount,
      activeCount,
    };
  }, [queue]);

  useEffect(() => {
    onUploadStateChange?.(uploadState);
  }, [uploadState, onUploadStateChange]);

  const summary = useMemo(() => {
    let totalOriginal = 0;
    let totalOptimized = 0;
    let trackedCount = 0;
    let legacyBase64Bytes = 0;
    let lastStorageMode = storageStatus?.mode || '';

    for (const url of gallery) {
      const meta = photoMetaMap[url];
      if (meta) {
        totalOriginal += meta.originalBytes;
        totalOptimized += meta.optimizedBytes;
        trackedCount++;
        if (meta.storageMode) lastStorageMode = meta.storageMode;
      } else if (url && url.startsWith('data:image/')) {
        legacyBase64Bytes += estimateBase64DecodedBytes(url);
      }
    }

    const savingsPercent =
      totalOriginal > 0
        ? Math.max(0, Math.round(((totalOriginal - totalOptimized) / totalOriginal) * 100))
        : 0;

    return {
      totalOriginal,
      totalOptimized,
      trackedCount,
      legacyBase64Bytes,
      savingsPercent,
      lastStorageMode,
      needsMorePhotos: minPhotos > 0 && gallery.length < minPhotos,
    };
  }, [gallery, photoMetaMap, storageStatus, minPhotos]);

  const notify = (msg: string) => {
    onNotify?.(msg);
  };

  const revokePreview = (url: string) => {
    if (!url) return;
    previewUrlsRef.current.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {}
  };

  const updateQueueItem = (id: string, patch: Partial<UploadQueueItem>) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const removeQueueItem = (id: string) => {
    setQueue((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) revokePreview(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const commitUploadedUrl = (url: string, meta: GalleryPhotoMeta, replaceIndex: number | null) => {
    setPhotoMetaMap((prev) => ({ ...prev, [url]: meta }));
    const current = [...galleryRef.current];

    if (replaceIndex !== null && replaceIndex >= 0 && replaceIndex < current.length) {
      const next = current.map((existing, i) => (i === replaceIndex ? url : existing));
      // Deduplicate keeping first occurrence
      const deduped = Array.from(new Set(next.filter(Boolean)));
      galleryRef.current = deduped;
      onChange(deduped, deduped[0] || '');
      return;
    }

    if (current.includes(url)) {
      return;
    }
    if (current.length >= MAX_TOUR_GALLERY_IMAGES) {
      return;
    }
    const next = [...current, url];
    galleryRef.current = next;
    onChange(next, next[0] || '');
  };

  const runQueueItem = async (item: UploadQueueItem): Promise<boolean> => {
    const validation = validateImageFile(item.file);
    if (!validation.valid) {
      updateQueueItem(item.id, {
        status: 'failed',
        error: validation.error || 'File gambar tidak valid.',
      });
      return false;
    }

    if (item.replaceIndex === null && galleryRef.current.length >= MAX_TOUR_GALLERY_IMAGES) {
      updateQueueItem(item.id, {
        status: 'failed',
        error: `Batas maksimal ${MAX_TOUR_GALLERY_IMAGES} foto sudah tercapai.`,
      });
      return false;
    }

    try {
      updateQueueItem(item.id, {
        status: isHeicFileNameOrMime(item.file) ? 'converting-heic' : 'optimizing',
        error: undefined,
      });
      const optimized = await optimizeImageFile(item.file, (stage) => {
        updateQueueItem(item.id, { status: stage, error: undefined });
      });

      updateQueueItem(item.id, {
        status: 'uploading',
        optimizedBytes: optimized.optimizedBytes,
        savingsPercent: optimized.savingsPercent,
        width: optimized.width,
        height: optimized.height,
        error: undefined,
      });

      const uploaded = await uploadOptimizedImageToServer(optimized, uploadPrefix);
      const finalBytes =
        typeof uploaded.optimizedBytes === 'number' && uploaded.optimizedBytes > 0
          ? uploaded.optimizedBytes
          : optimized.optimizedBytes;
      const finalSavings =
        item.file.size > 0
          ? Math.max(0, Math.round(((item.file.size - finalBytes) / item.file.size) * 100))
          : optimized.savingsPercent;

      const meta: GalleryPhotoMeta = {
        url: uploaded.url,
        fileName: item.fileName,
        originalBytes: item.file.size,
        optimizedBytes: finalBytes,
        width: optimized.width,
        height: optimized.height,
        mimeType: uploaded.format ? `image/${uploaded.format === 'jpg' ? 'jpeg' : uploaded.format}` : optimized.mimeType,
        wasSkipped: optimized.wasSkipped && finalBytes === item.file.size,
        savingsPercent: finalSavings,
        uploadedToServer: true,
        storageMode: uploaded.storageMode,
      };

      commitUploadedUrl(uploaded.url, meta, item.replaceIndex);

      updateQueueItem(item.id, {
        status: 'saved',
        uploadedUrl: uploaded.url,
        optimizedBytes: finalBytes,
        savingsPercent: finalSavings,
        error: undefined,
      });

      // Automatically clean up succeeded queue item after brief moment so saved photo stands cleanly in grid
      window.setTimeout(() => {
        removeQueueItem(item.id);
      }, 1800);

      return true;
    } catch (err: any) {
      updateQueueItem(item.id, {
        status: 'failed',
        error: err?.message || 'Gagal mengoptimalkan atau mengunggah foto.',
      });
      return false;
    }
  };

  const enqueueAndProcess = async (files: FileList | File[], replaceIndex: number | null = null) => {
    const rawFiles = Array.from(files);
    if (rawFiles.length === 0) return;

    setErrors([]);
    const newErrors: string[] = [];

    const activePendingAdds = queue.filter(
      (q) =>
        q.replaceIndex === null &&
        (q.status === 'waiting' ||
          q.status === 'converting-heic' ||
          q.status === 'optimizing' ||
          q.status === 'uploading')
    ).length;

    let selectedFiles = rawFiles;
    if (replaceIndex !== null) {
      selectedFiles = rawFiles.slice(0, 1);
    } else {
      const remainingSlots = Math.max(0, MAX_TOUR_GALLERY_IMAGES - galleryRef.current.length - activePendingAdds);
      if (remainingSlots <= 0) {
        setErrors([
          `Batas maksimal ${MAX_TOUR_GALLERY_IMAGES} foto (termasuk cover) sudah tercapai. Hapus foto lama terlebih dahulu untuk menambah yang baru.`,
        ]);
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }
      if (rawFiles.length > remainingSlots) {
        newErrors.push(
          `Hanya ${remainingSlots} slot tersisa (maksimal ${MAX_TOUR_GALLERY_IMAGES} foto). ${rawFiles.length - remainingSlots} foto berlebih tidak ditambahkan.`
        );
        selectedFiles = rawFiles.slice(0, remainingSlots);
      }
    }

    const newItems: UploadQueueItem[] = selectedFiles.map((file) => {
      let previewUrl = '';
      try {
        previewUrl = URL.createObjectURL(file);
        previewUrlsRef.current.add(previewUrl);
      } catch {}
      return {
        id: makeQueueId(),
        file,
        previewUrl,
        fileName: file.name || 'foto',
        originalBytes: file.size,
        status: 'waiting',
        replaceIndex,
      };
    });

    if (newErrors.length > 0) setErrors(newErrors);
    setQueue((prev) => [...prev, ...newItems]);

    if (fileInputRef.current) fileInputRef.current.value = '';
    if (replaceInputRef.current) replaceInputRef.current.value = '';
    replaceTargetIdxRef.current = null;

    if (isBatchRunningRef.current) return;
    isBatchRunningRef.current = true;
    let successCount = 0;

    try {
      for (const item of newItems) {
        const ok = await runQueueItem(item);
        if (ok) successCount++;
      }
      if (successCount > 0) {
        notify(
          replaceIndex !== null
            ? `Foto #${replaceIndex + 1} berhasil diganti & tersimpan di server.`
            : `${successCount} foto berhasil dioptimalkan & tersimpan di server.`
        );
      }
    } finally {
      isBatchRunningRef.current = false;
    }
  };

  const handleRetryItem = async (id: string) => {
    const target = queue.find((item) => item.id === id);
    if (!target || target.status !== 'failed') return;
    const ok = await runQueueItem(target);
    if (ok) {
      notify(`Foto "${target.fileName}" berhasil diunggah ulang.`);
    }
  };

  const handleMove = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= gallery.length || fromIdx === toIdx) return;
    const next = [...gallery];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    galleryRef.current = next;
    onChange(next, next[0] || '');
    notify(toIdx === 0 ? 'Foto dijadikan Cover utama (#1).' : 'Urutan galeri diperbarui.');
  };

  const handleSetCover = (idx: number) => {
    if (idx <= 0 || idx >= gallery.length) return;
    handleMove(idx, 0);
  };

  const handleRemove = (idx: number) => {
    const next = gallery.filter((_, i) => i !== idx);
    galleryRef.current = next;
    onChange(next, next[0] || '');
    notify('Foto dihapus dari daftar. Perubahan berlaku permanen setelah klik Simpan.');
  };

  const handleTriggerReplace = (idx: number) => {
    if (uploadState.isUploading) return;
    replaceTargetIdxRef.current = idx;
    replaceInputRef.current?.click();
  };

  const handleAddManualUrl = () => {
    const trimmed = manualUrl.trim();
    setManualUrlError('');
    if (!trimmed) {
      setManualUrlError('Masukkan URL gambar yang valid.');
      return;
    }
    if (isTemporaryOrUnsafeUrl(trimmed)) {
      setManualUrlError('URL sementara (blob/SVG/javascript) tidak boleh digunakan.');
      return;
    }
    if (!isPermanentImageUrl(trimmed) || !(trimmed.startsWith('https://') || trimmed.startsWith('/uploads/'))) {
      setManualUrlError('Gunakan URL HTTPS (https://...) atau path /uploads/... yang valid.');
      return;
    }
    if (gallery.includes(trimmed)) {
      setManualUrlError('Foto dengan URL tersebut sudah ada di galeri.');
      return;
    }
    if (gallery.length >= MAX_TOUR_GALLERY_IMAGES) {
      setManualUrlError(`Batas maksimal ${MAX_TOUR_GALLERY_IMAGES} foto sudah tercapai.`);
      return;
    }
    const next = [...gallery, trimmed];
    galleryRef.current = next;
    onChange(next, next[0] || '');
    setManualUrl('');
    setShowUrlInput(false);
    notify('Foto dari URL berhasil ditambahkan ke galeri.');
  };

  const remainingSlots = Math.max(0, MAX_TOUR_GALLERY_IMAGES - gallery.length);
  const completedCount = queue.filter((q) => q.status === 'saved').length;
  const totalQueueCount = queue.length;

  const storageBadge = useMemo(() => {
    if (storageStatus?.mode === 'vercel-blob') {
      return {
        label: 'Penyimpanan permanen: Vercel Blob',
        tone: isDark ? 'text-emerald-400' : 'text-emerald-700',
      };
    }
    if (storageStatus?.mode === 'unconfigured-serverless') {
      return {
        label: 'Peringatan: BLOB_READ_WRITE_TOKEN belum diatur di Vercel — upload file akan ditolak',
        tone: isDark ? 'text-red-400' : 'text-red-700',
      };
    }
    if (storageStatus?.mode === 'local-disk') {
      return {
        label: storageStatus.localWritable
          ? 'Penyimpanan lokal server (/uploads) aktif'
          : 'Peringatan: folder /uploads tidak dapat ditulis',
        tone: storageStatus.localWritable
          ? isDark
            ? 'text-amber-400'
            : 'text-amber-700'
          : isDark
            ? 'text-red-400'
            : 'text-red-700',
      };
    }
    return null;
  }, [storageStatus, isDark]);

  return (
    <div className="space-y-4">
      {/* Hidden native inputs (supports desktop & mobile multi-select) */}
      <input
        ref={fileInputRef}
        type="file"
        id={inputId}
        multiple
        accept={ACCEPTED_TYPES}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            void enqueueAndProcess(e.target.files, null);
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
            void enqueueAndProcess(e.target.files, replaceTargetIdxRef.current);
          }
        }}
      />

      {/* Unconfigured Vercel Blob Warning */}
      {storageStatus?.mode === 'unconfigured-serverless' && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 flex items-start gap-2.5 text-xs text-red-400">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold">Penyimpanan Permanen Belum Terhubung</div>
            <p className="text-[11px] opacity-90">
              Environment Vercel ini belum memiliki <code>BLOB_READ_WRITE_TOKEN</code>. Hubungkan Vercel Blob agar foto tersimpan permanen dan tidak hilang saat redeploy.
            </p>
          </div>
        </div>
      )}

      {/* Drag & Drop + Tap Upload Zone */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          if (remainingSlots > 0) fileInputRef.current?.click();
        }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && remainingSlots > 0) {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (remainingSlots > 0) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files && remainingSlots > 0) {
            void enqueueAndProcess(e.dataTransfer.files, null);
          }
        }}
        className={`rounded-2xl border-2 border-dashed p-5 sm:p-7 text-center transition-all ${
          remainingSlots === 0
            ? isDark
              ? 'border-neutral-800 bg-neutral-900/30 opacity-75 cursor-not-allowed'
              : 'border-slate-200 bg-slate-50 opacity-75 cursor-not-allowed'
            : isDragging
              ? 'border-amber-500 bg-amber-500/10 cursor-pointer'
              : isDark
                ? 'border-neutral-700 hover:border-amber-500 hover:bg-neutral-900/60 cursor-pointer'
                : 'border-slate-300 hover:border-amber-500 hover:bg-slate-50 cursor-pointer'
        }`}
      >
        <div className="space-y-2.5">
          <div
            className={`h-11 w-11 rounded-full flex items-center justify-center mx-auto ${
              isDragging
                ? 'bg-amber-500 text-neutral-950'
                : 'bg-amber-500/15 text-amber-500'
            }`}
          >
            <Upload className="h-5 w-5" />
          </div>
          <div className={`text-sm font-bold ${isDark ? 'text-neutral-100' : 'text-slate-900'}`}>
            {remainingSlots === 0
              ? `Galeri Penuh (${MAX_TOUR_GALLERY_IMAGES}/${MAX_TOUR_GALLERY_IMAGES} foto)`
              : 'Pilih atau Tarik 1–10 Foto Sekaligus'}
          </div>
          <p className={`text-xs ${isDark ? 'text-neutral-400' : 'text-slate-600'}`}>
            JPG, PNG, WebP, AVIF, GIF, HEIC/HEIF • Sumber maks. {formatBytes(MAX_ORIGINAL_FILE_BYTES)} → hasil upload maks. {formatBytes(SERVER_MAX_SINGLE_UPLOAD_BYTES)} • Maks. {MAX_TOUR_GALLERY_IMAGES} foto total
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              disabled={remainingSlots === 0}
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-neutral-700 disabled:text-neutral-400 text-neutral-950 text-xs font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Upload className="h-3.5 w-3.5" />
              Pilih Foto ({remainingSlots} slot tersisa)
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowUrlInput((prev) => !prev);
                setManualUrlError('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                isDark
                  ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                  : 'border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Tambah URL HTTPS
            </button>
          </div>
        </div>
      </div>

      {/* Optional URL paste helper */}
      {showUrlInput && (
        <div
          className={`rounded-xl border p-3 space-y-2 ${
            isDark ? 'border-neutral-800 bg-neutral-900/70' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={manualUrl}
              onChange={(e) => {
                setManualUrl(e.target.value);
                if (manualUrlError) setManualUrlError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddManualUrl();
                }
              }}
              placeholder="https://... atau /uploads/..."
              className={`flex-1 px-3 py-2 rounded-lg border text-xs focus:outline-none focus:border-amber-500 ${
                isDark
                  ? 'bg-neutral-950 border-neutral-700 text-white placeholder:text-neutral-500'
                  : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
              }`}
            />
            <button
              type="button"
              onClick={handleAddManualUrl}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-bold cursor-pointer"
            >
              Tambahkan
            </button>
          </div>
          {manualUrlError && (
            <p className="text-[11px] text-red-400 font-medium">{manualUrlError}</p>
          )}
        </div>
      )}

      {/* Honest Summary & Storage Indicator */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[11px] ${
          summary.needsMorePhotos
            ? isDark
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
              : 'border-amber-300 bg-amber-50 text-amber-800'
            : isDark
              ? 'border-neutral-800 bg-neutral-900/60 text-neutral-300'
              : 'border-slate-200 bg-slate-50 text-slate-700'
        }`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-bold">
            Total: <span className="text-amber-500">{gallery.length}</span>/{MAX_TOUR_GALLERY_IMAGES} foto
            {summary.needsMorePhotos ? ` (minimal ${minPhotos} foto)` : ''}
          </span>
          {summary.trackedCount > 0 && (
            <span className={`inline-flex items-center gap-1 font-medium ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              {formatBytes(summary.totalOriginal)} → {formatBytes(summary.totalOptimized)}
              {summary.savingsPercent > 0 ? ` (hemat ${summary.savingsPercent}%)` : ''}
            </span>
          )}
          {summary.legacyBase64Bytes > 0 && (
            <span className="font-medium text-amber-400">
              Foto lama Base64: ~{formatBytes(summary.legacyBase64Bytes)}
            </span>
          )}
        </div>
        {storageBadge && (
          <span className={`inline-flex items-center gap-1.5 font-medium ${storageBadge.tone}`}>
            <HardDrive className="h-3.5 w-3.5 shrink-0" />
            {storageBadge.label}
          </span>
        )}
      </div>

      {/* General Validation Errors */}
      {errors.length > 0 && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-red-400">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Catatan pemilihan foto</span>
            </div>
            <button
              type="button"
              onClick={() => setErrors([])}
              className="text-red-400 hover:text-red-300 cursor-pointer"
              aria-label="Tutup pesan"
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

      {/* Real Per-Photo Upload Queue */}
      {queue.length > 0 && (
        <div
          className={`rounded-xl border p-3 space-y-2.5 ${
            isDark ? 'border-neutral-800 bg-neutral-900/70' : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xs font-bold ${isDark ? 'text-neutral-200' : 'text-slate-800'}`}>
              Antrean Upload ({completedCount}/{totalQueueCount} selesai)
              {uploadState.failedCount > 0 && (
                <span className="ml-2 text-red-400">• {uploadState.failedCount} gagal</span>
              )}
            </span>
            {uploadState.failedCount > 0 && !uploadState.isUploading && (
              <button
                type="button"
                onClick={() => {
                  queue.filter((q) => q.status === 'failed').forEach((q) => removeQueueItem(q.id));
                }}
                className="text-[11px] text-neutral-400 hover:text-neutral-200 cursor-pointer"
              >
                Bersihkan yang gagal
              </button>
            )}
          </div>

          <div className="space-y-2">
            {queue.map((item) => {
              const isActive =
                item.status === 'converting-heic' ||
                item.status === 'optimizing' ||
                item.status === 'uploading';
              const isFailed = item.status === 'failed';
              const isSaved = item.status === 'saved';

              return (
                <div
                  key={item.id}
                  className={`flex items-center gap-3 rounded-lg border p-2 text-xs ${
                    isFailed
                      ? 'border-red-500/40 bg-red-500/10'
                      : isSaved
                        ? 'border-emerald-500/35 bg-emerald-500/10'
                        : isDark
                          ? 'border-neutral-800 bg-neutral-950/60'
                          : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="w-11 h-11 rounded-md overflow-hidden bg-neutral-800 shrink-0 flex items-center justify-center">
                    {item.previewUrl && !item.previewBroken ? (
                      <img
                        src={item.previewUrl}
                        alt={item.fileName}
                        onError={() => updateQueueItem(item.id, { previewBroken: true })}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-[9px] font-bold text-neutral-400 uppercase px-1 text-center leading-tight">
                        {isHeicFileNameOrMime(item.file) ? 'HEIC' : 'IMG'}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className={`font-semibold truncate ${isDark ? 'text-neutral-100' : 'text-slate-900'}`}>
                      {item.fileName}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] mt-0.5">
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          isFailed
                            ? 'text-red-400'
                            : isSaved
                              ? 'text-emerald-400'
                              : isActive
                                ? 'text-amber-400'
                                : 'text-neutral-400'
                        }`}
                      >
                        {isActive && <RefreshCw className="h-3 w-3 animate-spin" />}
                        {isSaved && <CheckCircle2 className="h-3 w-3" />}
                        {isFailed && <AlertCircle className="h-3 w-3" />}
                        {STATUS_LABEL[item.status]}
                      </span>
                      <span className={isDark ? 'text-neutral-400' : 'text-slate-500'}>
                        {item.optimizedBytes
                          ? `${formatBytes(item.originalBytes)} → ${formatBytes(item.optimizedBytes)}`
                          : formatBytes(item.originalBytes)}
                      </span>
                      {item.replaceIndex !== null && (
                        <span className="text-amber-500 font-medium">
                          (ganti #{item.replaceIndex + 1})
                        </span>
                      )}
                    </div>
                    {isFailed && item.error && (
                      <p className="text-[11px] text-red-400 mt-1 break-words">{item.error}</p>
                    )}
                  </div>

                  {isFailed && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleRetryItem(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-bold cursor-pointer"
                        title="Coba upload ulang foto ini"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Coba Lagi
                      </button>
                      <button
                        type="button"
                        onClick={() => removeQueueItem(item.id)}
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-red-400 cursor-pointer"
                        title="Hapus dari antrean"
                        aria-label="Hapus dari antrean"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Gallery Grid — Mobile & Desktop Friendly (Always-Visible Actions) */}
      {gallery.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`text-xs font-bold uppercase tracking-wider ${isDark ? 'text-neutral-300' : 'text-slate-700'}`}>
              Galeri Foto ({gallery.length}/{MAX_TOUR_GALLERY_IMAGES})
            </span>
            <span className="text-[11px] text-amber-500 font-semibold">
              Foto #1 otomatis menjadi Cover utama
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {gallery.map((imgUrl, idx) => {
              const isCover = idx === 0;
              const meta = photoMetaMap[imgUrl];
              const isBroken = Boolean(brokenUrls[imgUrl]);
              const isLegacyBase64 = imgUrl.startsWith('data:image/');

              return (
                <div
                  key={`${idx}-${imgUrl.slice(-24)}`}
                  className={`rounded-xl overflow-hidden border transition-all flex flex-col ${
                    isCover
                      ? 'border-amber-500 ring-1 ring-amber-500/40'
                      : isDark
                        ? 'border-neutral-800 bg-neutral-900/70'
                        : 'border-slate-200 bg-white'
                  }`}
                >
                  {/* Thumbnail Preview */}
                  <div className={`relative aspect-[4/3] ${isDark ? 'bg-neutral-950' : 'bg-slate-100'}`}>
                    {isBroken ? (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-1 p-3 text-center">
                        <ImageOff className="h-6 w-6 text-red-400" />
                        <span className="text-[11px] font-semibold text-red-400">
                          Gambar gagal dimuat
                        </span>
                      </div>
                    ) : (
                      <img
                        src={imgUrl}
                        alt={`Foto ${idx + 1}${isCover ? ' (Cover)' : ''}`}
                        loading="lazy"
                        onError={() => setBrokenUrls((prev) => ({ ...prev, [imgUrl]: true }))}
                        onLoad={() => {
                          if (brokenUrls[imgUrl]) {
                            setBrokenUrls((prev) => {
                              const next = { ...prev };
                              delete next[imgUrl];
                              return next;
                            });
                          }
                        }}
                        className="w-full h-full object-cover"
                      />
                    )}

                    {/* Top badges: sequence number + cover marker */}
                    <div className="absolute top-2 left-2 flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-black/75 text-white text-[10px] font-bold">
                        #{idx + 1}
                      </span>
                      {isCover && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500 text-neutral-950 text-[10px] font-black uppercase tracking-wider">
                          Cover
                        </span>
                      )}
                    </div>

                    {/* Bottom size/status strip */}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px] text-white">
                      <span className="truncate font-medium">
                        {meta
                          ? `${formatBytes(meta.optimizedBytes)}${meta.savingsPercent > 0 ? ` (-${meta.savingsPercent}%)` : ''}`
                          : isLegacyBase64
                            ? `Base64 ~${formatBytes(estimateBase64DecodedBytes(imgUrl))}`
                            : imgUrl.startsWith('/uploads/')
                              ? 'Tersimpan lokal'
                              : 'URL tersimpan'}
                      </span>
                      {meta?.width && meta?.height ? (
                        <span className="shrink-0 text-emerald-300 font-medium">
                          {meta.width}×{meta.height}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Always-visible, touch-friendly action bar */}
                  <div
                    className={`p-2 flex flex-wrap items-center justify-between gap-1.5 border-t ${
                      isDark ? 'border-neutral-800 bg-neutral-900' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0 || uploadState.isUploading}
                        onClick={() => handleMove(idx, idx - 1)}
                        className={`p-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                          isDark
                            ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-200'
                        }`}
                        title="Geser kiri"
                        aria-label="Geser kiri"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === gallery.length - 1 || uploadState.isUploading}
                        onClick={() => handleMove(idx, idx + 1)}
                        className={`p-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                          isDark
                            ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-200'
                        }`}
                        title="Geser kanan"
                        aria-label="Geser kanan"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                      {!isCover && (
                        <button
                          type="button"
                          disabled={uploadState.isUploading}
                          onClick={() => handleSetCover(idx)}
                          className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            isDark
                              ? 'border-amber-500/40 text-amber-400 hover:bg-amber-500/15'
                              : 'border-amber-400 text-amber-700 hover:bg-amber-50'
                          }`}
                          title="Jadikan Cover utama"
                        >
                          <Star className="h-3 w-3" />
                          Cover
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={uploadState.isUploading}
                        onClick={() => handleTriggerReplace(idx)}
                        className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          isDark
                            ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-200'
                        }`}
                        title="Ganti foto ini"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Ganti
                      </button>
                      <button
                        type="button"
                        disabled={uploadState.isUploading}
                        onClick={() => handleRemove(idx)}
                        className="p-1.5 rounded-lg border border-red-500/35 text-red-400 hover:bg-red-500/15 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        title="Hapus foto"
                        aria-label="Hapus foto"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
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
