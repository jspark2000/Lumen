export type ReaderPerformancePolicy = {
  lowPower: boolean;
  pixelRatio: number;
  canvasPixels: number;
  overscan: number;
  analysisConcurrency: number;
  streamInterval: number;
};

export const PDF_PRELOAD_RADIUS = 2;

// Keep the current page and two neighbors on either side ready. Include the
// viewport too: at small zoom a tall window can show more than five pages.
export function residentPdfPages(
  current: number,
  count: number,
  visible: Iterable<number> = [],
): Set<number> {
  const pages = new Set<number>();
  if (!Number.isSafeInteger(count) || count < 1) return pages;
  for (const number of visible)
    if (Number.isInteger(number) && number >= 1 && number <= count)
      pages.add(number);
  const center = Math.min(
    count,
    Math.max(1, Number.isFinite(current) ? Math.trunc(current) : 1),
  );
  for (
    let number = Math.max(1, center - PDF_PRELOAD_RADIUS);
    number <= Math.min(count, center + PDF_PRELOAD_RADIUS);
    number++
  )
    pages.add(number);
  return pages;
}

export function readerPerformancePolicy({
  cores = 0,
  memory = 0,
  pixelRatio = 1,
}: {
  cores?: number;
  memory?: number;
  pixelRatio?: number;
} = {}): ReaderPerformancePolicy {
  const lowPower = (cores > 0 && cores <= 4) || (memory > 0 && memory <= 4);
  return {
    lowPower,
    pixelRatio: Math.min(Math.max(1, pixelRatio || 1), lowPower ? 1.5 : 2),
    canvasPixels: lowPower ? 4_000_000 : 8_000_000,
    overscan: lowPower ? 300 : 600,
    analysisConcurrency: lowPower ? 1 : 2,
    streamInterval: lowPower ? 100 : 60,
  };
}

export function browserPerformancePolicy(): ReaderPerformancePolicy {
  return readerPerformancePolicy(
    typeof navigator === "undefined"
      ? {}
      : {
          cores: navigator.hardwareConcurrency,
          memory: (navigator as Navigator & { deviceMemory?: number })
            .deviceMemory,
          pixelRatio:
            typeof window === "undefined" ? 1 : window.devicePixelRatio,
        },
  );
}

export function canvasPixelRatio(
  width: number,
  height: number,
  policy: ReaderPerformancePolicy,
) {
  return Math.min(
    policy.pixelRatio,
    Math.sqrt(policy.canvasPixels / Math.max(1, width * height)),
  );
}

// Page geometry is cached on resize; scrolling only needs an O(log n) lookup.
export function pageAtScroll(
  bottoms: readonly number[],
  position: number,
): number {
  let low = 0;
  let high = bottoms.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (bottoms[middle] <= position) low = middle + 1;
    else high = middle;
  }
  return Math.min(low + 1, Math.max(1, bottoms.length));
}
