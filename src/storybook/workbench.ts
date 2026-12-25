import type { GlobalTypes } from "storybook/internal/types";
import type { State, addons } from "storybook/manager-api";

export function managerConfig({
  landing,
  collapsedRoots,
}: {
  landing?: string;
  collapsedRoots?: readonly string[];
} = {}): Parameters<typeof addons.setConfig>[0] {
  return {
    layout: {
      navSize: 300,
      bottomPanelHeight: 300,
      rightPanelWidth: 300,
      panelPosition: "bottom",
      showToolbar: true,
      initialActive: "sidebar",
    },
    ui: { enableShortcuts: true },
    layoutCustomisations: {
      showSidebar(state: State, defaultValue: boolean) {
        return landing && state.storyId === landing ? false : defaultValue;
      },
      showToolbar(state: State, defaultValue: boolean) {
        return state.viewMode === "docs" ? false : defaultValue;
      },
    },
    ...(collapsedRoots
      ? { sidebar: { showRoots: true, collapsedRoots: [...collapsedRoots] } }
      : {}),
    toolbar: {
      title: { hidden: false },
      zoom: { hidden: false },
      eject: { hidden: false },
      copy: { hidden: false },
      fullscreen: { hidden: false },
    },
  };
}

/**
 * Cap a frame to the viewport less the canvas padding. In a centered
 * Storybook the shrink-to-fit root makes percentage widths collapse to the
 * content on wide screens. Pair this cap with `/storybook/canvas.css` so
 * a frame can also shrink inside a narrow host or beside a scrollbar.
 */
export function storyWidth(size: string, totalPadding = "2rem") {
  return `min(${size}, calc(100dvi - ${totalPadding}))`;
}

export function assertNoBrowserDefaultButtonChrome(scope: ParentNode = document) {
  const controls = scope.querySelectorAll<HTMLElement>(
    'button, input[type="button"], input[type="submit"], input[type="reset"]',
  );
  const browserStyledControls = Array.from(controls).filter(
    (control) => getComputedStyle(control).borderTopStyle === "outset",
  );

  if (browserStyledControls.length === 0) return;

  const descriptions = browserStyledControls.map((control) => {
    const slot = control.dataset.slot ? `[data-slot="${control.dataset.slot}"]` : null;
    const label = control.getAttribute("aria-label") ?? control.textContent?.trim();
    return [slot ?? control.tagName.toLowerCase(), label ? `“${label}”` : null]
      .filter(Boolean)
      .join(" ");
  });

  throw new Error(
    `Browser-default button chrome detected: ${descriptions.join(", ")}. ` +
      "Apply the button styles or reset the native control.",
  );
}

type Choice = { value: string; title: string };

/** Share one toolbar and dataset defaults across renderers.
 * Each optional menu uses its first choice as its reset value. */
export function previewPreferences({
  styles,
  presets,
  locales,
}: {
  styles?: readonly Choice[];
  presets?: readonly string[];
  locales?: readonly Choice[];
} = {}) {
  const defaultLocale = locales?.[0];
  const defaultStyle = styles?.[0];
  const defaultPreset = presets?.[0];
  const initialGlobals = {
    ...(defaultLocale && { locale: defaultLocale.value }),
    ...(defaultStyle && { style: defaultStyle.value }),
    ...(defaultPreset !== undefined && { preset: defaultPreset }),
    theme: "system",
    motion: "full",
  };
  const globalTypes: GlobalTypes = {
    theme: {
      description: "Global theme for components",
      toolbar: {
        title: "Theme",
        icon: "circlehollow",
        items: [
          { value: "light", icon: "sun", title: "Light" },
          { value: "dark", icon: "moon", title: "Dark" },
          { value: "system", icon: "browser", title: "System" },
        ],
        dynamicTitle: true,
      },
    },
    motion: {
      description: "Motion preference used when reviewing component states",
      toolbar: {
        title: "Motion",
        icon: "time",
        items: [
          { value: "full", title: "Full motion" },
          { value: "reduce", title: "Reduced motion" },
        ],
        dynamicTitle: true,
      },
    },
  };
  if (locales?.length)
    globalTypes.locale = {
      description: "Locale for components",
      toolbar: { title: "Locale", icon: "globe", items: [...locales], dynamicTitle: true },
    };
  if (styles?.length)
    globalTypes.style = {
      description: "Design-language preset (shape, elevation, typography, density)",
      toolbar: {
        title: "Style",
        icon: "component",
        items: [...styles],
        dynamicTitle: true,
      },
    };
  if (presets?.length)
    globalTypes.preset = {
      description: "Accent color preset for components",
      toolbar: {
        title: "Preset",
        icon: "paintbrush",
        items: presets.map((preset) => ({
          value: preset,
          title: preset.charAt(0).toUpperCase() + preset.slice(1),
        })),
        dynamicTitle: true,
      },
    };
  function apply(
    globals: { theme?: string; motion?: string; style?: string; preset?: string; locale?: string },
    root = document.documentElement,
  ) {
    const { theme, motion, preset, style, locale } = globals;
    if (theme === "dark" || theme === "light") root.dataset.theme = theme;
    else delete root.dataset.theme;
    if (motion === "reduce") root.dataset.motion = "reduce";
    else delete root.dataset.motion;
    if (presets?.length) {
      if (preset && preset !== initialGlobals.preset && presets.includes(preset))
        root.dataset.preset = preset;
      else delete root.dataset.preset;
    }
    if (styles?.length) {
      if (style && style !== initialGlobals.style && styles.some((s) => s.value === style))
        root.dataset.style = style;
      else delete root.dataset.style;
    }
    if (defaultLocale)
      root.lang = locales?.find((l) => l.value === locale)?.value ?? defaultLocale.value;
  }
  return { initialGlobals, globalTypes, apply };
}
