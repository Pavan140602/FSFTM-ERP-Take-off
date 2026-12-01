/**
 * Open an export (CSV / XLSX) straight in desktop Excel (user request
 * 2026-12-01). A web page cannot start Excel itself, so the file is handed
 * to the server for a few minutes and Windows is asked to open it with the
 * `ms-excel:ofe|u|<url>` link Office installs: Excel downloads it and opens
 * it for editing; saving asks where to keep it. Needs desktop Excel.
 */
import { getAuthToken } from '@/shared/lib/api';
import { useToastStore } from '@/stores/useToastStore';

export function canOpenInExcel(fileName: string): boolean {
  return /\.(csv|xlsx)$/i.test(fileName);
}

export async function openInExcel(blob: Blob, fileName: string): Promise<boolean> {
  const toast = useToastStore.getState().addToast;
  try {
    const fd = new FormData();
    fd.append('file', blob, fileName);
    const headers: Record<string, string> = { 'X-DDC-Client': 'OE/1.0' };
    const token = getAuthToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch('/api/v1/takeoff/exports/excel-handoff/', { method: 'POST', headers, body: fd });
    if (!res.ok) {
      const detail = await res.json().then((j: { detail?: string }) => j.detail).catch(() => '');
      toast({ type: 'error', title: 'Could not open in Excel', message: detail || `The server answered ${res.status}.` });
      return false;
    }
    const { token: key, name } = (await res.json()) as { token: string; name: string };
    const url = `${window.location.origin}/api/v1/takeoff/exports/excel-handoff/${key}/${encodeURIComponent(name)}`;
    // Hands the link to Windows; the page itself stays where it is.
    window.location.href = `ms-excel:ofe|u|${url}`;
    toast(
      {
        type: 'info',
        title: 'Opening in Excel',
        message: `${name} - allow "Open Microsoft Excel" if the browser asks. In Excel use File > Save As to keep it. Nothing opens? Desktop Excel is needed.`,
      },
      { duration: 9000 },
    );
    return true;
  } catch (err) {
    toast({ type: 'error', title: 'Could not open in Excel', message: err instanceof Error ? err.message : '' });
    return false;
  }
}
