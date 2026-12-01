/**
 * In full screen the browser hides its own download bar, so a user cannot
 * see that a file was saved. Every download the app starts calls
 * {@link noteDownload}; in full screen it shows an in-app message naming the
 * file with an "Open" button that shows the file right there, over the
 * workspace (outside full screen the browser's own download bar does the job).
 */
import { useToastStore } from '@/stores/useToastStore';
import { canOpenInExcel, openInExcel } from '@/features/takeoff/lib/open-in-excel';

export interface DownloadedFile {
  name: string;
  blob: Blob;
}

type Listener = (file: DownloadedFile | null) => void;
const listeners = new Set<Listener>();
let current: DownloadedFile | null = null;

/** The preview host (mounted on pages that want in-app previews) listens here. */
export function subscribeDownloadPreview(fn: Listener): () => void {
  listeners.add(fn);
  fn(current);
  return () => {
    listeners.delete(fn);
  };
}

/** Show a downloaded file in the app, or in a new tab when no host is mounted. */
export function openDownloadPreview(file: DownloadedFile | null): void {
  if (file && listeners.size === 0) {
    const url = URL.createObjectURL(file.blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  current = file;
  for (const fn of listeners) fn(file);
}

export function noteDownload(fileName: string, file?: Blob): void {
  if (typeof document === 'undefined') return;
  // Full screen, or the takeoff workspace: the browser's download bar is out of sight.
  if (!document.fullscreenElement && document.documentElement.dataset.oeWorkspace !== '1') return;
  try {
    useToastStore.getState().addToast(
      {
        type: 'success',
        title: 'Downloaded',
        message: `${fileName} - saved to your Downloads folder.`,
        ...(file
          ? {
              action: canOpenInExcel(fileName)
                ? { label: 'Open in Excel', onClick: () => { void openInExcel(file, fileName); } }
                : { label: 'Open', onClick: () => openDownloadPreview({ name: fileName, blob: file }) },
            }
          : {}),
      },
      { duration: 10_000 },
    );
  } catch {
    /* a notice must never break the download */
  }
}
