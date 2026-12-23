import { definePreviewAddon } from "storybook/internal/csf";
import "./preview.ts";

// Factory previews compose their own addons instead of reading previewAnnotations.
// The channel listener must be installed before the first render phase.
export default function uiVerifier() {
  return definePreviewAddon({});
}
