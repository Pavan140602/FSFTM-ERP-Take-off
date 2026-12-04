import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, degrees } from 'pdf-lib';
import { cloudOps, editPages, extractPages, planPageMap, makeSnapshot, saveVectorPdf, rotatePoint, type AnnotInput } from './pdf-pages';
import type { Measurement } from '../../../features/takeoff/lib/takeoff-types';

async function threePages(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.addPage([600, 400]);
  d.addPage([600, 400]);
  d.addPage([300, 300]);
  return d.save();
}
const sizes = async (b: Uint8Array) => (await PDFDocument.load(b)).getPages().map((p) => Math.round(p.getWidth()));

describe('pdf-pages', () => {
  it('extracts pages in order', async () => {
    const out = await extractPages(await threePages(), [3, 1]);
    expect(await sizes(out)).toEqual([300, 600]);
  });
  it('deletes and maps', async () => {
    const r = await editPages(await threePages(), { kind: 'delete', pages: [2] });
    expect(r.numPages).toBe(2);
    expect(r.pageMap).toEqual({ 1: 1, 3: 2 });
  });
  it('inserts blank after a page and at the start', async () => {
    const r = await editPages(await threePages(), { kind: 'insertBlank', after: 1, count: 2 });
    expect(r.numPages).toBe(5);
    expect(r.pageMap).toEqual({ 1: 1, 2: 4, 3: 5 });
    const r0 = await editPages(await threePages(), { kind: 'insertBlank', after: 0, count: 1 });
    expect(r0.pageMap).toEqual({ 1: 2, 2: 3, 3: 4 });
  });
  it('makes an inserted blank page match the selected page as displayed (rotated sheet)', async () => {
    // A sheet stored portrait (400 x 600) with /Rotate 90 reads landscape.
    const d = await PDFDocument.create();
    d.addPage([600, 400]);
    d.addPage([400, 600]).setRotation(degrees(90));
    d.addPage([600, 400]);
    const r = await editPages(await d.save(), { kind: 'insertBlank', after: 2, count: 1 });
    const out = await PDFDocument.load(r.bytes);
    const blank = out.getPage(2); // right after page 2
    expect([Math.round(blank.getWidth()), Math.round(blank.getHeight())]).toEqual([600, 400]);
    expect(blank.getRotation().angle).toBe(0);
    expect(r.pageMap).toEqual({ 1: 1, 2: 2, 3: 4 });
  });
  it('plans the same page map the byte-level edit produces', async () => {
    const edits = [
      { kind: 'reorder', order: [3, 1, 2] },
      { kind: 'rotate', pages: [2], deg: 90 },
      { kind: 'delete', pages: [2] },
      { kind: 'insertBlank', after: 1, count: 2 },
      { kind: 'insertBlank', after: 0, count: 1 },
      { kind: 'insertBlank', after: 3, count: 1 },
    ] as const;
    for (const edit of edits) {
      const real = await editPages(await threePages(), edit as never);
      const plan = planPageMap(edit as never, 3);
      expect(plan.pageMap).toEqual(real.pageMap);
      expect(plan.numPages).toBe(real.numPages);
    }
  });
  it('reorders pages and maps where each one went', async () => {
    const r = await editPages(await threePages(), { kind: 'reorder', order: [3, 1, 2] });
    expect(await sizes(r.bytes)).toEqual([300, 600, 600]);
    expect(r.pageMap).toEqual({ 3: 1, 1: 2, 2: 3 });
    await expect(editPages(await threePages(), { kind: 'reorder', order: [1, 1, 2] })).rejects.toThrow();
  });
  it('inserts and replaces from another PDF', async () => {
    const other = await extractPages(await threePages(), [3]);
    const ins = await editPages(await threePages(), { kind: 'insertPdf', after: 3, other });
    expect(await sizes(ins.bytes)).toEqual([600, 600, 300, 300]);
    const rep = await editPages(await threePages(), { kind: 'replace', pages: [1], other });
    expect(await sizes(rep.bytes)).toEqual([300, 600, 300]);
    expect(rep.pageMap).toEqual({ 2: 2, 3: 3 });
  });
  it('rotates', async () => {
    const r = await editPages(await threePages(), { kind: 'rotate', pages: [1], deg: 90 });
    const d = await PDFDocument.load(r.bytes);
    expect(d.getPage(0).getRotation().angle).toBe(90);
    expect(rotatePoint({ x: 10, y: 20 }, 90, 600, 400)).toEqual({ x: 380, y: 10 });
  });
  it('saves markups as annotations + snapshot, and a re-save does not stack them', async () => {
    const m = { id: 'a1', type: 'polyline', page: 1, points: [{ x: 10, y: 10 }, { x: 100, y: 50 }, { x: 200, y: 10 }], value: 1, unit: 'm', label: '', annotation: 'W12x26', group: 'General' } as unknown as Measurement;
    const c = { id: 'c1', type: 'cloud', page: 2, points: [{ x: 10, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 80 }], value: 0, unit: '', label: '', annotation: '', group: 'General' } as unknown as Measurement;
    const toPdf = (p: { x: number; y: number }) => ({ x: p.x, y: 400 - p.y });
    const byPage = new Map<number, AnnotInput[]>([
      [1, [{ m, color: '#00ff00', toPdf, text: 'W12x26' }]],
      [2, [{ m: c, color: '#ff0000', toPdf, text: '' }]],
    ]);
    const snap = makeSnapshot([m, c], { 1: 1, 2: 2 }, { 1: { w: 600, h: 400 }, 2: { w: 600, h: 400 } });
    const first = await saveVectorPdf(await threePages(), byPage, snap);
    expect(first.annots).toBe(2);
    const again = await saveVectorPdf(first.bytes, byPage, snap);
    const d = await PDFDocument.load(again.bytes);
    const a1 = d.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    expect(a1.size()).toBe(1);
    expect(d.getPageCount()).toBe(3);
    expect(d.getKeywords()?.startsWith('OE-TAKEOFF:')).toBe(true);
  });
  it('puts a placed legend on the sheet as its picture (and a re-save does not stack it)', async () => {
    // 1 x 1 PNG.
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
    const lg = { id: 'L1', type: 'legend', page: 1, points: [{ x: 50, y: 60 }], value: 0, unit: '', label: '', annotation: 'Legend', group: 'General' } as unknown as Measurement;
    const toPdf = (p: { x: number; y: number }) => ({ x: p.x, y: 400 - p.y });
    const byPage = new Map<number, AnnotInput[]>([
      [1, [{ m: lg, color: '#000000', toPdf, text: '', image: { png, x: 50, y: 60, w: 200, h: 80 } }]],
    ]);
    const snap = makeSnapshot([lg], { 1: 1 }, { 1: { w: 600, h: 400 } });
    const first = await saveVectorPdf(await threePages(), byPage, snap);
    expect(first.annots).toBe(1);
    const again = await saveVectorPdf(first.bytes, byPage, snap);
    const d = await PDFDocument.load(again.bytes);
    const annots = d.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    expect(annots.size()).toBe(1);
    const a = d.context.lookup(annots.get(0)) as unknown as { get: (k: PDFName) => unknown; lookup: (k: PDFName) => unknown };
    expect(String(a.get(PDFName.of('Subtype')))).toBe('/Stamp');
    // Box on the sheet: x 50..250, y (PDF, y up) 260..340.
    const rect = (a.lookup(PDFName.of('Rect')) as PDFArray).asArray().map((v) => Math.round(Number(String(v))));
    expect(rect).toEqual([50, 260, 250, 340]);
  });
  it('names markups the way other PDF apps list them, with dates, and groups the value text under its markup', async () => {
    const m = { id: 'p1', type: 'polyline', page: 1, points: [{ x: 10, y: 10 }, { x: 100, y: 50 }], value: 3, unit: 'm', label: '', annotation: '', group: 'General', createdAt: '2026-11-30T10:20:30Z' } as unknown as Measurement;
    const toPdf = (p: { x: number; y: number }) => ({ x: p.x, y: 400 - p.y });
    const byPage = new Map<number, AnnotInput[]>([[1, [{ m, color: '#ff0000', toPdf, text: '', dim: '3 m' }]]]);
    const r = await saveVectorPdf(await threePages(), byPage, makeSnapshot([m], { 1: 1 }, { 1: { w: 600, h: 400 } }));
    const d = await PDFDocument.load(r.bytes);
    const annots = d.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    const dicts = annots.asArray().map((ref) => d.context.lookup(ref) as unknown as { get: (k: PDFName) => unknown; lookup: (k: PDFName) => unknown });
    const head = dicts[0]!;
    expect((head.lookup(PDFName.of('Subj')) as PDFHexString).decodeText()).toBe('Polylength Measurement');
    expect(String(head.lookup(PDFName.of('CreationDate')))).toBe('(D:20261130102030Z)');
    expect(String(head.lookup(PDFName.of('C')))).toBe('[ 1 0 0 ]');
    // The value text is grouped under the markup.
    expect(dicts.length).toBe(2);
    expect(String(dicts[1]!.get(PDFName.of('RT')))).toBe('/Group');
    expect(String(dicts[1]!.get(PDFName.of('IRT')))).toBe(String(annots.get(0)));
  });
  it('writes no dimension text when the caption is switched off (an empty caption), but still does with no caption', async () => {
    const m = { id: 'p2', type: 'polyline', page: 1, points: [{ x: 10, y: 10 }, { x: 100, y: 50 }], value: 3, unit: 'm', label: '', annotation: '', group: 'General' } as unknown as Measurement;
    const toPdf = (p: { x: number; y: number }) => ({ x: p.x, y: 400 - p.y });
    const count = async (caption: AnnotInput['caption']) => {
      const byPage = new Map<number, AnnotInput[]>([[1, [{ m, color: '#ff0000', toPdf, text: '', dim: '3 m', caption }]]]);
      const r = await saveVectorPdf(await threePages(), byPage, makeSnapshot([m], { 1: 1 }, { 1: { w: 600, h: 400 } }));
      const d = await PDFDocument.load(r.bytes);
      return d.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray).size();
    };
    expect(await count(undefined)).toBe(2);
    expect(await count({ center: { x: 50, y: 300 }, angle: 0, lines: [] })).toBe(1);
  });
  it('puts a styled text box on the sheet as its on-screen picture, with its text kept', async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
    const tb = { id: 'T1', type: 'text', page: 1, points: [{ x: 20, y: 30 }], width: 120, height: 40, text: 'Hello', textStyle: { font: 'Calibri' }, value: 0, unit: '', label: '', annotation: 'Text 1', group: 'General' } as unknown as Measurement;
    const toPdf = (p: { x: number; y: number }) => ({ x: p.x, y: 400 - p.y });
    const r = await saveVectorPdf(await threePages(), new Map([[1, [{ m: tb, color: '#000000', toPdf, text: '', image: { png, x: 20, y: 30, w: 120, h: 40 } }]]]), makeSnapshot([tb], { 1: 1 }, { 1: { w: 600, h: 400 } }));
    expect(r.annots).toBe(1);
    const d = await PDFDocument.load(r.bytes);
    const a = d.context.lookup(d.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray).get(0)) as unknown as { get: (k: PDFName) => unknown; lookup: (k: PDFName) => unknown };
    expect(String(a.get(PDFName.of('Subtype')))).toBe('/FreeText');
    expect((a.lookup(PDFName.of('Contents')) as PDFHexString).decodeText()).toBe('Hello');
  });
  it('skips a legend that has no picture', async () => {
    const lg = { id: 'L2', type: 'legend', page: 1, points: [{ x: 50, y: 60 }], value: 0, unit: '', label: '', annotation: 'Legend', group: 'General' } as unknown as Measurement;
    const toPdf = (p: { x: number; y: number }) => ({ x: p.x, y: 400 - p.y });
    const r = await saveVectorPdf(await threePages(), new Map([[1, [{ m: lg, color: '#000000', toPdf, text: '' }]]]), makeSnapshot([lg], { 1: 1 }, { 1: { w: 600, h: 400 } }));
    expect(r.annots).toBe(0);
  });
});

describe('combine + blank (u21)', () => {
  it('combines in order with offsets', async () => {
    const { combinePdfs, createBlankPdf } = await import('./pdf-pages');
    const a = await createBlankPdf(612, 792, 2);
    const b = await createBlankPdf(1224, 792, 3);
    const r = await combinePdfs([a, b]);
    expect(r.numPages).toBe(5);
    expect(r.offsets).toEqual([0, 2]);
    const d = await PDFDocument.load(r.bytes);
    expect(Math.round(d.getPage(2).getWidth())).toBe(1224);
  });
});

describe('multi-point lines in the saved PDF', () => {
  const toPdf = (p: { x: number; y: number }) => ({ x: p.x, y: 400 - p.y });
  const one = async (m: Measurement) => {
    const base = await threePages();
    const snap = makeSnapshot([m], { 1: 1 }, { 1: { w: 600, h: 400 } });
    const out = await saveVectorPdf(base, new Map<number, AnnotInput[]>([[1, [{ m, color: '#ff0000', toPdf, text: '' }]]]), snap);
    const d = await PDFDocument.load(out.bytes);
    const an = d.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    const a = an.lookup(0, PDFDict);
    return { subtype: String(a.get(PDFName.of('Subtype'))), vertices: (a.lookup(PDFName.of('Vertices')) as PDFArray | undefined)?.size() ?? 0, count: an.size() };
  };
  const mk = (type: string, points: { x: number; y: number }[]) => ({ id: 'x', type, page: 1, points, value: 0, unit: '', label: '', annotation: '', group: 'General' } as unknown as Measurement);
  it('a Polyline (type line with several points) keeps every corner', async () => {
    const r = await one(mk('line', [{ x: 10, y: 10 }, { x: 60, y: 80 }, { x: 110, y: 10 }, { x: 160, y: 90 }]));
    expect(r.subtype).toBe('/PolyLine');
    expect(r.vertices).toBe(8);
  });
  it('a two-point line stays a plain Line', async () => {
    expect((await one(mk('line', [{ x: 10, y: 10 }, { x: 160, y: 90 }]))).subtype).toBe('/Line');
  });
  it('an arc follows its curve', async () => {
    const r = await one(mk('arc', [{ x: 10, y: 100 }, { x: 100, y: 20 }, { x: 190, y: 100 }]));
    expect(r.subtype).toBe('/PolyLine');
    expect(r.vertices).toBe(2 * 49);
  });
  it('an angle keeps both arms', async () => {
    const r = await one(mk('angle', [{ x: 10, y: 10 }, { x: 100, y: 100 }, { x: 190, y: 20 }]));
    expect(r.subtype).toBe('/PolyLine');
    expect(r.vertices).toBe(6);
  });
});

describe('cloud outline in the saved PDF', () => {
  const square = [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }, { x: 100, y: 200 }];
  /** Farthest any bump control point sits from the middle, minus the half-side: > 0 means it bulges out. */
  const bulge = (ring: { x: number; y: number }[]) => {
    const nums = cloudOps(ring).split('\n').filter((l) => l.endsWith(' c')).flatMap((l) => l.split(' ').slice(0, 4).map(Number));
    let worst = Infinity;
    for (let i = 0; i < nums.length; i += 2) {
      const d = Math.max(Math.abs(nums[i]! - 150), Math.abs(nums[i + 1]! - 150));
      worst = Math.min(worst, d);
    }
    return worst;
  };
  it('bumps outward whichever way the corners were clicked', () => {
    expect(bulge(square)).toBeGreaterThanOrEqual(50);
    expect(bulge([...square].reverse())).toBeGreaterThanOrEqual(50);
  });
  it('puts about one bump every 18 units', () => {
    const bumps = cloudOps(square).split('\n').filter((l) => l.endsWith(' c')).length;
    expect(bumps).toBe(4 * Math.round(100 / 18));
  });
});
