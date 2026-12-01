/**
 * Shows a file the user just downloaded, inside the app (full screen hides
 * the browser's download bar, and a new tab would leave the workspace):
 * PDFs and images as they are, CSV / text as text; other types offer to
 * open in a new tab. Opened from the "Downloaded" message's Open button.
 */
import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { openDownloadPreview, subscribeDownloadPreview, type DownloadedFile } from '@/shared/lib/downloadNotice';

function kindOf(f: DownloadedFile): 'pdf' | 'image' | 'text' | 'other' {
  const n = f.name.toLowerCase();
  const t = f.blob.type.toLowerCase();
  if (t === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (t.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/.test(n)) return 'image';
  if (t.startsWith('text/') || t.includes('json') || /\.(csv|txt|json|tsv)$/.test(n)) return 'text';
  return 'other';
}

export function DownloadPreviewHost() {
  const [file, setFile] = useState<DownloadedFile | null>(null);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => subscribeDownloadPreview(setFile), []);
  const url = useMemo(() => (file ? URL.createObjectURL(file.blob) : null), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const kind = file ? kindOf(file) : 'other';
  useEffect(() => {
    setText(null);
    if (!file || kind !== 'text') return;
    let live = true;
    void file.blob.text().then((s) => { if (live) setText((s.charCodeAt(0) === 0xfeff ? s.slice(1) : s)); });
    return () => { live = false; };
  }, [file, kind]);
  useEffect(() => {
    if (!file) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); openDownloadPreview(null); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [file]);
  if (!file || !url) return null;
  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 p-6" onMouseDown={() => openDownloadPreview(null)} data-testid="download-preview">
      <div className="flex h-full max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-2xl" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={`Downloaded file ${file.name}`}>
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-content-primary" title={file.name}>{file.name}</p>
          <span className="text-[11px] text-content-tertiary">Saved to your Downloads folder</span>
          <button type="button" onClick={() => window.open(url, '_blank', 'noopener')} className="flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-content-secondary hover:bg-surface-secondary">
            <ExternalLink size={12} /> New tab
          </button>
          <button type="button" onClick={() => openDownloadPreview(null)} className="rounded p-1 text-content-tertiary hover:bg-surface-secondary hover:text-content-primary" aria-label="Close" data-testid="download-preview-close">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-surface-primary">
          {kind === 'pdf' && <iframe src={url} title={file.name} className="h-full w-full border-0" />}
          {kind === 'image' && <img src={url} alt={file.name} className="mx-auto max-h-full max-w-full object-contain" />}
          {kind === 'text' && <pre className="whitespace-pre p-3 font-mono text-[11px] text-content-primary">{text ?? 'Loading...'}</pre>}
          {kind === 'other' && (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-content-secondary">
              <p>{file.name} is saved in your Downloads folder.</p>
              <p className="text-xs text-content-tertiary">This kind of file cannot be shown inside the page.</p>
              <button type="button" onClick={() => window.open(url, '_blank', 'noopener')} className="rounded bg-oe-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-oe-blue-dark">Open it in a new tab</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
