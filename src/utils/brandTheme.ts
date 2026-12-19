export const DEFAULT_BRAND_PRIMARY = '#0F766E'; // Tailwind teal-700
export const DEFAULT_BRAND_SURFACE = '#0F172A'; // Tailwind slate-900

export interface BrandThemePreset {
  id: string;
  name: string;
  primary: string;
  surface: string;
}

export const BRAND_THEME_PRESETS: BrandThemePreset[] = [
  { id: 'teal', name: 'Teal Slate', primary: '#0F766E', surface: '#0F172A' },
  { id: 'royal', name: 'Royal Blue', primary: '#1D4ED8', surface: '#0F172A' },
  { id: 'emerald', name: 'Emerald', primary: '#047857', surface: '#0B1F1A' },
  { id: 'indigo', name: 'Indigo', primary: '#4338CA', surface: '#12132A' },
  { id: 'crimson', name: 'Crimson', primary: '#BE123C', surface: '#1F1016' },
  { id: 'amber', name: 'Warm Bronze', primary: '#B45309', surface: '#1C1611' },
];

export interface LogoAnalysisResult {
  logoDataUrl: string;
  extractedColors: string[];
  primaryColor: string;
  surfaceColor: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function isValidHexColor(hex?: string | null): hex is string {
  return typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex.trim());
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = isValidHexColor(hex) ? hex.trim().slice(1) : '0F766E';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hn < 60) {
    rp = c;
    gp = x;
  } else if (hn < 120) {
    rp = x;
    gp = c;
  } else if (hn < 180) {
    gp = c;
    bp = x;
  } else if (hn < 240) {
    gp = x;
    bp = c;
  } else if (hn < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }
  return [
    Math.round((rp + m) * 255),
    Math.round((gp + m) * 255),
    Math.round((bp + m) * 255),
  ];
}

function hslToHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, clamp(s, 0, 1), clamp(l, 0, 1));
  return rgbToHex(r, g, b);
}

function colorDistanceSq(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

/**
 * Ensures primary brand color is rich enough for white button text (WCAG AA contrast).
 */
export function normalizeAccessiblePrimary(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const safeL = clamp(l, 0.24, 0.42);
  const safeS = s < 0.08 ? s : clamp(s, 0.35, 0.88);
  return hslToHex(h, safeS, safeL);
}

/**
 * Generates a deep dark slate/charcoal surface tinted subtly with a brand color's hue.
 */
export function deriveDarkSurfaceFromColor(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s] = rgbToHsl(r, g, b);
  const surfaceSat = s < 0.08 ? 0.12 : clamp(s * 0.42, 0.18, 0.38);
  return hslToHex(h, surfaceSat, 0.12);
}

/**
 * Applies custom brand colors dynamically to Tailwind v4 CSS variables across the entire app.
 * Reverts cleanly to defaults when matching DEFAULT_BRAND_PRIMARY / DEFAULT_BRAND_SURFACE.
 */
export function applyBrandTheme(primaryHex?: string, surfaceHex?: string): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const primary = isValidHexColor(primaryHex) ? primaryHex.trim().toUpperCase() : DEFAULT_BRAND_PRIMARY;
  const surface = isValidHexColor(surfaceHex) ? surfaceHex.trim().toUpperCase() : DEFAULT_BRAND_SURFACE;

  const tealKeys = [
    '--color-teal-50',
    '--color-teal-100',
    '--color-teal-200',
    '--color-teal-300',
    '--color-teal-400',
    '--color-teal-500',
    '--color-teal-600',
    '--color-teal-700',
    '--color-teal-800',
    '--color-teal-900',
    '--color-teal-950',
  ];

  if (primary === DEFAULT_BRAND_PRIMARY) {
    tealKeys.forEach((k) => root.style.removeProperty(k));
  } else {
    const [r, g, b] = hexToRgb(primary);
    const [h, s, l] = rgbToHsl(r, g, b);
    const baseL = clamp(l, 0.25, 0.43);
    const tintS = s < 0.1 ? s : clamp(s, 0.28, 0.92);

    const scale: Record<string, string> = {
      '--color-teal-50': hslToHex(h, Math.min(tintS, 0.72), 0.96),
      '--color-teal-100': hslToHex(h, Math.min(tintS, 0.72), 0.91),
      '--color-teal-200': hslToHex(h, Math.min(tintS, 0.72), 0.82),
      '--color-teal-300': hslToHex(h, Math.min(tintS, 0.76), 0.70),
      '--color-teal-400': hslToHex(h, Math.min(tintS, 0.82), 0.58),
      '--color-teal-500': hslToHex(h, tintS, clamp(baseL + 0.12, 0.40, 0.54)),
      '--color-teal-600': hslToHex(h, tintS, clamp(baseL + 0.05, 0.32, 0.48)),
      '--color-teal-700': hslToHex(h, tintS, baseL),
      '--color-teal-800': hslToHex(h, tintS, clamp(baseL - 0.06, 0.18, 0.36)),
      '--color-teal-900': hslToHex(h, tintS, clamp(baseL - 0.12, 0.13, 0.28)),
      '--color-teal-950': hslToHex(h, tintS, clamp(baseL - 0.18, 0.08, 0.20)),
    };

    Object.entries(scale).forEach(([k, v]) => root.style.setProperty(k, v));
  }

  const surfaceKeys = ['--color-slate-800', '--color-slate-900', '--color-slate-950'];
  if (surface === DEFAULT_BRAND_SURFACE) {
    surfaceKeys.forEach((k) => root.style.removeProperty(k));
  } else {
    const [sr, sg, sb] = hexToRgb(surface);
    const [sh, ss, sl] = rgbToHsl(sr, sg, sb);
    const darkL = clamp(sl, 0.09, 0.20);
    const darkS = clamp(ss, 0.05, 0.55);
    root.style.setProperty('--color-slate-800', hslToHex(sh, darkS, clamp(darkL + 0.07, 0.16, 0.30)));
    root.style.setProperty('--color-slate-900', hslToHex(sh, darkS, darkL));
    root.style.setProperty('--color-slate-950', hslToHex(sh, darkS, clamp(darkL - 0.05, 0.04, 0.14)));
  }

  // Sync mobile browser / Android status bar theme-color meta tag
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', surface);
  }
}

/**
 * Reads an uploaded company logo file, scales it cleanly into a compact PNG data URL,
 * and extracts up to 6 distinct brand colors + auto-selected Primary & Dark Surface theme colors.
 */
export async function analyzeCompanyLogoFile(file: File): Promise<LogoAnalysisResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (PNG, JPG, WebP, or SVG).');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Logo image is too large (max 5 MB).');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode logo image.'));
    el.src = rawDataUrl;
  });

  // 1. Render crisp compact PNG data URL (max 192px) for fast UI & PDF embedding
  const maxDim = 192;
  const ratio = Math.min(maxDim / Math.max(1, img.naturalWidth || 192), maxDim / Math.max(1, img.naturalHeight || 192), 1);
  const outW = Math.max(16, Math.round((img.naturalWidth || 192) * ratio));
  const outH = Math.max(16, Math.round((img.naturalHeight || 192) * ratio));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('Canvas unavailable in this browser.');
  }
  outCtx.clearRect(0, 0, outW, outH);
  outCtx.drawImage(img, 0, 0, outW, outH);
  const logoDataUrl = outCanvas.toDataURL('image/png');

  // 2. Sample downscaled 64x64 grid for fast quantized color clustering
  const sampleSize = 64;
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sampleSize;
  sampleCanvas.height = sampleSize;
  const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) {
    return {
      logoDataUrl,
      extractedColors: [DEFAULT_BRAND_PRIMARY, DEFAULT_BRAND_SURFACE],
      primaryColor: DEFAULT_BRAND_PRIMARY,
      surfaceColor: DEFAULT_BRAND_SURFACE,
    };
  }
  sCtx.clearRect(0, 0, sampleSize, sampleSize);
  sCtx.drawImage(img, 0, 0, sampleSize, sampleSize);
  const { data } = sCtx.getImageData(0, 0, sampleSize, sampleSize);

  interface Bucket {
    count: number;
    rSum: number;
    gSum: number;
    bSum: number;
  }

  const vibrantBuckets = new Map<string, Bucket>();
  const neutralBuckets = new Map<string, Bucket>();

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 140) continue; // skip transparent pixels
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [, s, l] = rgbToHsl(r, g, b);

    // Skip pure white / paper background
    if (l > 0.93) continue;

    // Quantize into 24-step RGB buckets
    const key = `${Math.floor(r / 24)}_${Math.floor(g / 24)}_${Math.floor(b / 24)}`;
    const targetMap = s >= 0.16 && l >= 0.10 && l <= 0.86 ? vibrantBuckets : neutralBuckets;
    const prev = targetMap.get(key);
    if (prev) {
      prev.count += 1;
      prev.rSum += r;
      prev.gSum += g;
      prev.bSum += b;
    } else {
      targetMap.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
    }
  }

  const scoreBucket = (b: Bucket) => {
    const r = b.rSum / b.count;
    const g = b.gSum / b.count;
    const bl = b.bSum / b.count;
    const [, s, l] = rgbToHsl(r, g, bl);
    const midLightBonus = 1 - Math.abs(l - 0.45);
    return b.count * (0.4 + s * 1.8) * (0.5 + midLightBonus);
  };

  const candidates = [
    ...Array.from(vibrantBuckets.values()).sort((a, b) => scoreBucket(b) - scoreBucket(a)),
    ...Array.from(neutralBuckets.values()).sort((a, b) => b.count - a.count),
  ];

  const pickedRgb: Array<[number, number, number]> = [];
  for (const bucket of candidates) {
    if (pickedRgb.length >= 6) break;
    const avg: [number, number, number] = [
      Math.round(bucket.rSum / bucket.count),
      Math.round(bucket.gSum / bucket.count),
      Math.round(bucket.bSum / bucket.count),
    ];
    // Keep colors perceptually distinct (min Euclidean distance ~42)
    const tooClose = pickedRgb.some((existing) => colorDistanceSq(existing, avg) < 42 * 42);
    if (!tooClose) {
      pickedRgb.push(avg);
    }
  }

  const extractedColors =
    pickedRgb.length > 0
      ? pickedRgb.map(([r, g, b]) => rgbToHex(r, g, b))
      : [DEFAULT_BRAND_PRIMARY, DEFAULT_BRAND_SURFACE];

  const primaryColor = normalizeAccessiblePrimary(extractedColors[0]);
  const secondaryRaw = extractedColors.find((hex, idx) => {
    if (idx === 0) return false;
    const [r, g, b] = hexToRgb(hex);
    const [, , l] = rgbToHsl(r, g, b);
    return l < 0.45;
  });
  const surfaceColor = deriveDarkSurfaceFromColor(secondaryRaw || extractedColors[0]);

  return {
    logoDataUrl,
    extractedColors,
    primaryColor,
    surfaceColor,
  };
}
