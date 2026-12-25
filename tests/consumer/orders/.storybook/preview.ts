import { definePreview } from "@storybook/react-vite";
import addonDocs from "@storybook/addon-docs";
import uiVerifier from "@mcp-b/ui-verifier/storybook/addon";

export default definePreview({ addons: [addonDocs(), uiVerifier()] });
