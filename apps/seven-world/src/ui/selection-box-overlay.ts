/**
 * Lightweight screen-space marquee rectangle for LMB drag box selection.
 * Uses pure DOM fixed positioning (`pointer-events: none`) for zero canvas overhead.
 */
export class SelectionBoxOverlay {
  private readonly boxEl: HTMLDivElement;

  public constructor(root: HTMLElement) {
    this.boxEl = document.createElement('div');
    this.boxEl.className = 'sw-select-box';
    this.boxEl.style.display = 'none';
    root.appendChild(this.boxEl);
  }

  public show(x0: number, y0: number, x1: number, y1: number): void {
    const left = Math.min(x0, x1);
    const top = Math.min(y0, y1);
    const width = Math.abs(x1 - x0);
    const height = Math.abs(y1 - y0);
    this.boxEl.style.display = 'block';
    this.boxEl.style.left = `${left}px`;
    this.boxEl.style.top = `${top}px`;
    this.boxEl.style.width = `${width}px`;
    this.boxEl.style.height = `${height}px`;
  }

  public hide(): void {
    if (this.boxEl.style.display !== 'none') {
      this.boxEl.style.display = 'none';
    }
  }
}
