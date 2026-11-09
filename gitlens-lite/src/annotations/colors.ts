export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function parseHexColor(value: string): RgbColor | undefined {
  const hex = value.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{3,8}$/i.test(hex)) return undefined;

  if (hex.length === 3 || hex.length === 4) {
    return {
      r: Number.parseInt(`${hex[0]}${hex[0]}`, 16),
      g: Number.parseInt(`${hex[1]}${hex[1]}`, 16),
      b: Number.parseInt(`${hex[2]}${hex[2]}`, 16),
    };
  }

  if (hex.length === 6 || hex.length === 8) {
    return {
      r: Number.parseInt(hex.slice(0, 2), 16),
      g: Number.parseInt(hex.slice(2, 4), 16),
      b: Number.parseInt(hex.slice(4, 6), 16),
    };
  }

  return undefined;
}

export function mixColors(from: RgbColor, to: RgbColor, ratio: number): RgbColor {
  const clamped = Math.max(0, Math.min(1, ratio));
  return {
    r: Math.round(from.r + (to.r - from.r) * clamped),
    g: Math.round(from.g + (to.g - from.g) * clamped),
    b: Math.round(from.b + (to.b - from.b) * clamped),
  };
}

export function toRgba(color: RgbColor, alpha: number): string {
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function mixHexColors(hot: string, cold: string, ratio: number): RgbColor {
  const from = parseHexColor(hot) ?? { r: 246, g: 106, b: 10 };
  const to = parseHexColor(cold) ?? { r: 10, g: 96, b: 246 };
  return mixColors(from, to, ratio);
}
