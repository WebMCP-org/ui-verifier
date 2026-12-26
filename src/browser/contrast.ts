/** One foreground over flat CSS colors, beginning with the deepest layer. */
export type ContrastSample = {
  foreground: string;
  backgrounds: readonly string[];
};

/**
 * Composite resolved CSS colors on an sRGB canvas and return the WCAG contrast
 * ratios in input order. Compare before rounding. The caller identifies the
 * actual layers and decides which threshold applies. Images, effects and
 * overlapping content need separate inspection.
 *
 * Keep this self-contained for page.evaluate(contrastRatios, samples).
 */
export function contrastRatios(samples: readonly ContrastSample[]): number[] {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Measuring contrast requires a 2D canvas.");

  // Invalid CSS silently leaves fillStyle unchanged. A gradient is distinct
  // from every serialized color, even transparent black.
  const unset = context.createLinearGradient(0, 0, 1, 0);
  const paint = (color: string) => {
    if (/(?:\bcurrentcolor\b|\b(?:var|light-dark)\()/i.test(color))
      throw new Error("Resolve context-dependent colors with getComputedStyle first.");
    context.fillStyle = unset;
    context.fillStyle = color;
    if (typeof context.fillStyle !== "string") throw new Error("Expected a resolved CSS color.");
    context.fillRect(0, 0, 1, 1);
  };

  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = () => {
    const rgba = context.getImageData(0, 0, 1, 1).data;
    if (rgba[3] !== 255) throw new Error("Contrast requires an opaque combined background.");
    return 0.2126 * linear(rgba[0]!) + 0.7152 * linear(rgba[1]!) + 0.0722 * linear(rgba[2]!);
  };

  return samples.map(({ foreground, backgrounds }) => {
    context.clearRect(0, 0, 1, 1);
    for (const background of backgrounds) paint(background);
    const back = luminance();
    paint(foreground);
    const front = luminance();
    return (Math.max(back, front) + 0.05) / (Math.min(back, front) + 0.05);
  });
}
