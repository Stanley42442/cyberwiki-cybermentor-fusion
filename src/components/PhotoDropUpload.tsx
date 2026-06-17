// src/components/PhotoDropUpload.tsx
// Drag-and-drop (or click-to-browse) image uploader. Resizes/compresses
// client-side to WebP before upload, so a large phone photo doesn't ship
// 4-8MB to a Supabase bucket. Used by the admin About Page editor for the
// founder photo, but written generically enough to reuse elsewhere.

import { useRef, useState, useCallback } from 'react';
import { UploadCloud, ImageOff, Loader2, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_SOURCE_BYTES = 10 * 1024 * 1024; // 10MB raw upload cap, before compression

interface PhotoDropUploadProps {
  bucket: string;
  path: string; // storage path within the bucket, e.g. 'main/founder-photo.webp'
  currentUrl: string | null;
  onUploaded: (url: string | null) => void;
  /** Longest edge, in px, to resize to before upload. Default 1600 — large enough for a hero photo. */
  maxDimension?: number;
  aspect?: 'square' | 'portrait';
  label?: string;
}

function resizeAndCompress(file: File, maxDimension: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        if (width >= height) {
          height = Math.round((height / width) * maxDimension);
          width = maxDimension;
        } else {
          width = Math.round((width / height) * maxDimension);
          height = maxDimension;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('Canvas not supported')); return; }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        blob => (blob ? resolve(blob) : reject(new Error('Image compression failed'))),
        'image/webp',
        0.9,
      );
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Could not read image file')); };
    img.src = objectUrl;
  });
}

export default function PhotoDropUpload({
  bucket,
  path,
  currentUrl,
  onUploaded,
  maxDimension = 1600,
  aspect = 'square',
  label = 'Photo',
}: PhotoDropUploadProps) {
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback(async (file: File) => {
    if (!ACCEPTED_TYPES.includes(file.type)) {
      toast.error('Only JPEG, PNG, WebP, or GIF images are allowed');
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      toast.error('Image is too large — please use a file under 10MB');
      return;
    }
    setUploading(true);
    try {
      const blob = await resizeAndCompress(file, maxDimension);
      const { error: uploadErr } = await supabase.storage
        .from(bucket)
        .upload(path, blob, { upsert: true, contentType: 'image/webp' });
      if (uploadErr) throw new Error(uploadErr.message);

      const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(path);
      const publicUrl = `${urlData.publicUrl}?t=${Date.now()}`;
      onUploaded(publicUrl);
      toast.success(`${label} updated`);
    } catch (err) {
      toast.error((err as Error).message || `Failed to upload ${label.toLowerCase()}`);
    }
    setUploading(false);
  }, [bucket, path, maxDimension, label, onUploaded]);

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!dragActive) setDragActive(true);
  };

  const onDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
  };

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    if (inputRef.current) inputRef.current.value = '';
  };

  const aspectClass = aspect === 'square' ? 'aspect-square' : 'aspect-[3/4]';

  return (
    <div
      onDrop={onDrop}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onClick={() => !uploading && inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
      className={`relative w-full max-w-[220px] ${aspectClass} rounded-2xl border-2 border-dashed overflow-hidden cursor-pointer transition-colors
        ${dragActive ? 'border-primary bg-primary/10' : 'border-border bg-background hover:border-primary/50'}`}
    >
      {currentUrl ? (
        <img src={currentUrl} alt="Current" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-muted-foreground p-3 text-center">
          <ImageOff className="h-6 w-6" />
          <span className="text-[11px]">No photo yet</span>
        </div>
      )}

      {/* Hover / drag overlay */}
      <div
        className={`absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center px-3 transition-opacity bg-black/60
          ${dragActive || uploading ? 'opacity-100' : 'opacity-0 hover:opacity-100'}`}
      >
        {uploading ? (
          <>
            <Loader2 className="h-5 w-5 text-white animate-spin" />
            <span className="text-[11px] text-white font-medium">Uploading…</span>
          </>
        ) : (
          <>
            <UploadCloud className="h-5 w-5 text-white" />
            <span className="text-[11px] text-white font-medium">
              {dragActive ? 'Drop to upload' : 'Drag & drop or click to browse'}
            </span>
          </>
        )}
      </div>

      {currentUrl && !uploading && (
        <button
          type="button"
          onClick={e => { e.stopPropagation(); onUploaded(null); }}
          title="Remove photo"
          className="absolute top-2 right-2 z-10 h-6 w-6 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-destructive transition-colors"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_TYPES.join(',')}
        className="hidden"
        onChange={onInputChange}
      />
    </div>
  );
}
