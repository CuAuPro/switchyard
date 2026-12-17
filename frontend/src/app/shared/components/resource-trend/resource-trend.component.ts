import { AfterViewInit, Component, ElementRef, Input, OnChanges, OnDestroy, ViewChild, signal } from '@angular/core';

export type TrendPoint = { timestamp: string; value: number | null };

@Component({
  selector: 'app-resource-trend',
  template: `
    <canvas #plot role="img" tabindex="0"
      [attr.aria-label]="label + ' trend, last 30 minutes. ' + sampleCount + ' samples. Use left and right arrow keys to inspect samples, Home and End to jump, Escape to dismiss.'"
      (pointermove)="inspect($event)" (pointerdown)="inspect($event)" (pointerleave)="leave($event)"
      (keydown)="navigate($event)" (blur)="clear()"></canvas>
    <div class="time-scale" [style.padding-left.px]="plotInset()" aria-hidden="true"><span>−30m</span><span>−15m</span><span>Latest</span></div>
    @if (selected(); as point) {
      <output class="readout" aria-live="polite">{{ time(point.timestamp) }} · {{ format(point.value) }}</output>
    }
    @if (sampleCount < 2) { <small>Collecting trend…</small> }
  `,
  styles: `
    :host { position: relative; display: block; min-width: 0; color: var(--accent); }
    canvas { display: block; width: 100%; height: 80px; cursor: crosshair; }
    canvas:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 2px; }
    .time-scale { display: flex; justify-content: space-between; gap: .2rem; color: var(--muted); font-size: .65rem; font-weight: 400; }
    .readout { position: absolute; top: 0; right: 0; max-width: 100%; box-sizing: border-box; padding: .25rem .4rem; border: 1px solid var(--line); border-radius: .3rem; background: var(--surface); color: var(--text); font-size: .7rem; font-weight: 500; pointer-events: none; box-shadow: 0 2px 6px #0001; }
    small { display: block; color: var(--muted); font-size: .75rem; font-weight: 400; }
  `,
})
export class ResourceTrendComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() points: TrendPoint[] = [];
  @Input() label = '';
  @Input() unit: 'percent' | 'bytes' | 'bytesPerSecond' = 'percent';
  readonly selected = signal<TrendPoint | null>(null);
  readonly plotInset = signal(40);
  @ViewChild('plot') private plot?: ElementRef<HTMLCanvasElement>;
  private resize?: ResizeObserver;
  private theme?: MutationObserver;

  get sampleCount() { return this.points.filter((point) => point.value !== null).length; }

  ngAfterViewInit() {
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(this.plot!.nativeElement);
    this.theme = new MutationObserver(() => this.draw());
    this.theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    this.draw();
  }
  ngOnChanges() {
    const selected = this.selected();
    if (selected) this.selected.set(this.points.find((point) => point.timestamp === selected.timestamp) ?? null);
    this.draw();
  }
  ngOnDestroy() { this.resize?.disconnect(); this.theme?.disconnect(); }

  time(timestamp: string) { return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }

  format(value: number | null): string {
    if (value === null) return 'No data';
    if (this.unit === 'percent') return value.toFixed(1) + '%';
    const exponent = Math.min(4, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)));
    return (value / 1024 ** exponent).toFixed(exponent ? 1 : 0) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][exponent]
      + (this.unit === 'bytesPerSecond' ? '/s' : '');
  }

  clear() { this.selected.set(null); this.draw(); }
  leave(event: PointerEvent) { if (event.pointerType !== 'touch') this.clear(); }

  inspect(event: PointerEvent) {
    const canvas = this.plot?.nativeElement;
    if (!canvas || !this.points.length) return;
    const bounds = canvas.getBoundingClientRect();
    const end = Date.parse(this.points[this.points.length - 1].timestamp);
    const left = this.plotLeft(canvas.getContext('2d'));
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left - left) / Math.max(1, bounds.width - left - 3)));
    const target = end - (1 - fraction) * 30 * 60 * 1000;
    const nearest = this.points.reduce((best, point) => Math.abs(Date.parse(point.timestamp) - target) < Math.abs(Date.parse(best.timestamp) - target) ? point : best);
    // Leave genuine collection gaps empty rather than showing a distant value.
    this.selected.set(Math.abs(Date.parse(nearest.timestamp) - target) <= 15000 ? nearest : null);
    this.draw();
  }

  navigate(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Escape') { this.clear(); return; }
    if (!this.points.length) return;
    const current = this.points.findIndex((point) => point.timestamp === this.selected()?.timestamp);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? this.points.length - 1
      : current < 0 ? this.points.length - 1 : Math.max(0, Math.min(this.points.length - 1, current + (event.key === 'ArrowLeft' ? -1 : 1)));
    this.selected.set(this.points[index]);
    this.draw();
  }

  private maximum() {
    const largest = Math.max(this.unit === 'percent' ? 1 : 0, ...this.points.map((point) => point.value ?? 0));
    if (!largest) return 1;
    // Round up to a readable bound without assuming CPU is capped at 100%.
    const factor = this.unit === 'percent' ? 1 : 1024 ** Math.min(4, Math.floor(Math.log(Math.max(1, largest)) / Math.log(1024)));
    const step = 10 ** Math.floor(Math.log10(largest / factor)) * factor;
    return Math.ceil(largest / step) * step;
  }

  private plotLeft(context: CanvasRenderingContext2D | null) {
    if (!context) return 40;
    context.font = '10px system-ui, sans-serif';
    return Math.ceil(context.measureText(this.format(this.maximum())).width) + 7;
  }

  private draw() {
    const canvas = this.plot?.nativeElement;
    if (!canvas) return;
    const width = canvas.clientWidth;
    const height = 80;
    const scale = window.devicePixelRatio || 1;
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext('2d');
    if (!context || !width) return;
    context.scale(scale, scale);
    const style = getComputedStyle(canvas);
    const max = this.maximum();
    const left = this.plotLeft(context);
    this.plotInset.set(left);
    const bottom = height - 8;
    const top = 9;
    const plotWidth = Math.max(1, width - left - 3);
    context.fillStyle = style.getPropertyValue('--muted').trim();
    context.textBaseline = 'middle';
    context.fillText(this.format(max), 0, top);
    context.fillText('0', 0, bottom);
    context.strokeStyle = style.getPropertyValue('--line').trim();
    context.beginPath();
    for (const y of [top, (top + bottom) / 2, bottom]) {
      context.moveTo(left, y);
      context.lineTo(width - 3, y);
    }
    context.stroke();
    if (!this.points.length) return;
    const end = Date.parse(this.points[this.points.length - 1].timestamp);
    const start = end - 30 * 60 * 1000;
    const xAt = (time: number) => left + (time - start) / (end - start) * plotWidth;
    const yAt = (value: number) => bottom - value / max * (bottom - top);
    context.strokeStyle = style.color;
    context.fillStyle = style.color;
    context.lineWidth = 1.8;
    context.lineJoin = 'round';
    context.beginPath();
    let before: TrendPoint | undefined;
    for (const point of this.points) {
      const time = Date.parse(point.timestamp);
      if (point.value === null || time < start) { before = undefined; continue; }
      const x = xAt(time);
      const y = yAt(point.value);
      if (!before || time - Date.parse(before.timestamp) > 25000) context.moveTo(x, y);
      else context.lineTo(x, y);
      before = point;
    }
    context.stroke();
    const last = this.points[this.points.length - 1];
    if (last.value !== null) {
      context.beginPath();
      context.arc(width - 3, yAt(last.value), 2, 0, Math.PI * 2);
      context.fill();
    }
    const selected = this.selected();
    if (selected) {
      const x = xAt(Date.parse(selected.timestamp));
      context.lineWidth = 1;
      context.setLineDash([3, 3]);
      context.beginPath();
      context.moveTo(x, top);
      context.lineTo(x, bottom);
      context.stroke();
      context.setLineDash([]);
      if (selected.value !== null) {
        context.beginPath();
        context.arc(x, yAt(selected.value), 3, 0, Math.PI * 2);
        context.fill();
      }
    }
  }
}
