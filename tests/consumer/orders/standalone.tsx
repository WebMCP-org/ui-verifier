import * as React from "react";
import { createRoot } from "react-dom/client";
import { HealthDashboard, readHealthPage } from "@mcp-b/ui-verifier/dashboard";
import "@mcp-b/ui-verifier/storybook/health.css";
import { options } from "./health.tsx";

const { root, file } = readHealthPage();
createRoot(root).render(<HealthDashboard book="shop" options={options} file={file} />);
