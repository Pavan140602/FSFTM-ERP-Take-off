// OE-DELIVERY: 2026-11-07-multi-select
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MeasurementLedger } from './MeasurementLedger';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type M = any;

const ms: M[] = Array.from({ length: 12 }, (_, i) => ({
  id: `m${String(i + 1).padStart(2, '0')}`,
  type: 'count',
  points: [{ x: 10 * i, y: 10 }],
  value: 1,
  unit: 'pcs',
  label: '1',
  annotation: `Column ${String(i + 1).padStart(2, '0')}`,
  page: 1,
  group: 'Columns',
}));

function Harness({ onRow }: { onRow: (id: string) => void }) {
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      <MeasurementLedger
        measurements={ms}
        groupColorMap={{ Columns: '#16A34A' }}
        selectedIds={sel}
        onToggleSelect={(id) =>
          setSel((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        onToggleSelectAll={() => {}}
        onRowClick={(m: M) => onRow(m.id)}
      />
      <output data-testid="sel">{[...sel].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).join(',')}</output>
    </>
  );
}

function rowsOf() {
  return screen.getAllByRole('row').filter((r) => r.getAttribute('aria-selected') !== null);
}

describe('Markups list: multi-select', () => {
  it('Ctrl+click toggles rows; a plain click still opens the markup', () => {
    const onRow = vi.fn();
    render(<Harness onRow={onRow} />);
    const r = rowsOf();
    fireEvent.click(r[0]!);
    expect(onRow).toHaveBeenCalledWith('m01');
    fireEvent.click(r[1]!, { ctrlKey: true });
    fireEvent.click(r[3]!, { ctrlKey: true });
    expect(screen.getByTestId('sel').textContent).toBe('m02,m04');
    fireEvent.click(r[1]!, { metaKey: true });
    expect(screen.getByTestId('sel').textContent).toBe('m04');
  });

  it('Shift+click selects the run of rows', () => {
    render(<Harness onRow={() => {}} />);
    const r = rowsOf();
    fireEvent.click(r[0]!);
    fireEvent.click(r[9]!, { shiftKey: true });
    expect(screen.getByTestId('sel').textContent).toBe('m01,m02,m03,m04,m05,m06,m07,m08,m09,m10');
  });
});

function ExcelHarness() {
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      <MeasurementLedger
        measurements={ms}
        groupColorMap={{ Columns: '#16A34A' }}
        selectedIds={sel}
        onToggleSelect={(id) =>
          setSel((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        onToggleSelectAll={() => {}}
        onSetSelection={(ids) => setSel(new Set(ids))}
      />
      <output data-testid="sel">{[...sel].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).join(',')}</output>
    </>
  );
}

describe('Markups list: Excel-style selection, filter and CSV columns', () => {
  it('a plain click selects one row; Shift+click selects exactly the run', () => {
    render(<ExcelHarness />);
    const r = rowsOf();
    fireEvent.click(r[0]!, { ctrlKey: true });
    fireEvent.click(r[6]!, { ctrlKey: true });
    fireEvent.click(r[1]!);
    expect(screen.getByTestId('sel').textContent).toBe('m02');
    fireEvent.click(r[4]!, { shiftKey: true });
    expect(screen.getByTestId('sel').textContent).toBe('m02,m03,m04,m05');
    fireEvent.click(r[2]!, { shiftKey: true });
    expect(screen.getByTestId('sel').textContent).toBe('m02,m03');
  });

  it('every selected row is highlighted', () => {
    render(<ExcelHarness />);
    const r = rowsOf();
    fireEvent.click(r[0]!);
    fireEvent.click(r[2]!, { shiftKey: true });
    const on = rowsOf().filter((row) => row.getAttribute('aria-selected') === 'true').length;
    expect(on).toBe(3);
  });

  it('filters the list on a chosen column', () => {
    render(<ExcelHarness />);
    fireEvent.change(screen.getByTestId('ledger-text-filter-column'), { target: { value: 'label' } });
    fireEvent.change(screen.getByTestId('ledger-text-filter-input'), { target: { value: 'Column 1' } });
    // Labels are "Column 01" .. "Column 12": only 10, 11 and 12 contain "Column 1".
    expect(rowsOf().map((row) => row.getAttribute('data-measurement-id'))).toEqual(['m10', 'm11', 'm12']);
  });

  it('CSV export first asks which columns, all ticked by default', () => {
    render(<ExcelHarness />);
    fireEvent.click(screen.getByTestId('ledger-export-csv'));
    const dlg = screen.getByTestId('ledger-csv-dialog');
    const boxes = dlg.querySelectorAll('input[type="checkbox"]');
    expect(boxes.length).toBeGreaterThan(5);
    expect([...boxes].every((b) => (b as HTMLInputElement).checked)).toBe(true);
  });
});

function SheetHarness() {
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      <MeasurementLedger
        measurements={ms}
        groupColorMap={{ Columns: '#16A34A' }}
        selectedIds={sel}
        onToggleSelect={() => {}}
        onToggleSelectAll={() => {}}
        onSetSelection={(ids) => setSel(new Set(ids))}
        checkboxes={false}
        onFieldChange={() => {}}
      />
      <output data-testid="sel">{[...sel].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).join(',')}</output>
    </>
  );
}

describe('Markups list: spreadsheet-style selection (no tick boxes)', () => {
  it('shows no tick boxes', () => {
    render(<SheetHarness />);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('row 1 then Shift+row 10 selects all ten rows', () => {
    render(<SheetHarness />);
    const r = rowsOf();
    fireEvent.click(r[0]!);
    fireEvent.click(r[9]!, { shiftKey: true });
    expect(screen.getByTestId('sel').textContent).toBe('m01,m02,m03,m04,m05,m06,m07,m08,m09,m10');
  });

  it('row 1 then Ctrl+row 10 selects only those two', () => {
    render(<SheetHarness />);
    const r = rowsOf();
    fireEvent.click(r[0]!);
    fireEvent.click(r[9]!, { ctrlKey: true });
    expect(screen.getByTestId('sel').textContent).toBe('m01,m10');
    fireEvent.click(r[0]!, { ctrlKey: true });
    expect(screen.getByTestId('sel').textContent).toBe('m10');
  });

  it('a click on a Label cell selects the row; a double-click edits it', () => {
    render(<SheetHarness />);
    fireEvent.click(screen.getByTestId('ledger-label-m03'));
    expect(screen.getByTestId('sel').textContent).toBe('m03');
    fireEvent.doubleClick(screen.getByTestId('ledger-label-m03'));
    expect(screen.getByDisplayValue('Column 03')).toBeTruthy();
  });

  it('Ctrl+A selects every listed row', () => {
    render(<SheetHarness />);
    fireEvent.keyDown(rowsOf()[0]!, { key: 'a', ctrlKey: true });
    expect(screen.getByTestId('sel').textContent!.split(',')).toHaveLength(12);
  });
});
