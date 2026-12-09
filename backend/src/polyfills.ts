/**
 * Minimal browser globals some PDF libraries expect.
 * Safe no-ops when already defined (Node 22+ / browsers).
 */
export function ensurePdfDomPolyfills(): void {
  const g = globalThis as typeof globalThis & {
    DOMMatrix?: unknown;
    ImageData?: unknown;
    Path2D?: unknown;
  };

  if (typeof g.DOMMatrix === "undefined") {
    // Lightweight stub — enough for pdfjs module init on older Node.
    g.DOMMatrix = class DOMMatrix {
      constructor(_init?: string) {}
      multiplySelf() {
        return this;
      }
      inverse() {
        return this;
      }
      transformPoint(p: unknown) {
        return p;
      }
    };
  }
  if (typeof g.ImageData === "undefined") {
    g.ImageData = class ImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    };
  }
  if (typeof g.Path2D === "undefined") {
    g.Path2D = class Path2D {};
  }
}
