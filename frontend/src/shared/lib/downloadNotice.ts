/**
 * In full screen the browser hides its own download bar, so a user cannot
 * see that a file was saved. Every download the app starts calls
 * {@link noteDownload}; in full screen it shows an in-app message naming the
 * file (outside full screen the browser's own download bar does the job).
 */
import { useToastStore } from '@/stores/useToastStore';

export function noteDownload(fileName: string): void {
  if (typeof document === 'undefined' || !document.fullscreenElement) return;
  try {
    useToastStore.getState().addToast(
      {
        type: 'success',
        title: 'Downloaded',
        message: `${fileName} - saved to your Downloads folder.`,
      },
      { duration: 6000 },
    );
  } catch {
    /* a notice must never break the download */
  }
}
