import { describe, expect, it } from 'vitest';
import {
  MeasuredVirtualGeometry,
  type VirtualStreamRecord,
} from './variable-virtual-scroll';

function createRecords(count: number): VirtualStreamRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `record-${index}`,
    text: index === 5_000 ? `${'x'.repeat(1_998)}\nX` : `Eintrag ${index}`,
  }));
}

describe('MeasuredVirtualGeometry', () => {
  it('preserves the stable visible anchor when content is inserted above it', () => {
    const records = createRecords(10_000);
    const geometry = new MeasuredVirtualGeometry(records, 44);
    geometry.setMeasuredHeight('record-5_000', 612);

    const before = geometry.captureAnchor(220_044);
    geometry.replaceRecords([
      { id: 'remote-above', text: 'Remote oberhalb des Ankers' },
      ...records,
    ]);
    geometry.setMeasuredHeight('remote-above', 88);

    expect(geometry.restoreAnchor(before)).toBe(220_132);
  });

  it('keeps a 2,000-character multiline record and calculates the initial bottom offset', () => {
    const records = createRecords(10_000);
    const geometry = new MeasuredVirtualGeometry(records, 44);
    geometry.setMeasuredHeight('record-5_000', 612);

    expect(records[5_000]?.text).toHaveLength(2_000);
    expect(records[5_000]?.text).toContain('\n');
    expect(geometry.totalHeight - 600).toBe(439_400);
  });

  it('resolves a stable ID to its target offset after variable-height measurements', () => {
    const geometry = new MeasuredVirtualGeometry(createRecords(10_000), 44);
    geometry.setMeasuredHeight('record-1', 120);
    geometry.setMeasuredHeight('record-2', 88);

    expect(geometry.offsetForId('record-3')).toBe(252);
    expect(geometry.offsetForId('missing-record')).toBeNull();
  });
});
