import { counterRate, parseBytes } from '../services/resourceMetrics.js';

describe('container resource measurements', () => {
  it('converts Docker decimal and binary units to bytes', () => {
    expect(parseBytes('1.5MiB')).toBe(1572864);
    expect(parseBytes(' 2.4 kB ')).toBe(2400);
    expect(parseBytes('0B')).toBe(0);
    expect(parseBytes('--')).toBeNull();
  });

  it('derives rates and waits for a new baseline after a counter reset or long gap', () => {
    expect(counterRate(9000, 4000, 5)).toBe(1000);
    expect(counterRate(0, 4000, 5)).toBeNull();
    expect(counterRate(9000, undefined, 5)).toBeNull();
    expect(counterRate(9000, 4000, 60)).toBeNull();
    expect(counterRate(4000, 4000, 5)).toBe(0);
  });
});
