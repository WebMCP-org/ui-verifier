# Reporting a vulnerability

Use [GitHub’s private reporting form](https://github.com/WebMCP-org/ui-verifier/security/advisories/new). Include the affected version or commit, what you expected, what happened and a minimal reproduction with synthetic data. If you cannot access the form, open an issue asking for a private contact and leave out the vulnerability details.

## Using UI Verifier safely

- Verify a build you trust. Storybook config, presets, stories and play functions run project code. The addon can click controls, change form values and reset fixtures. Point them at local handlers.
- Keep CI credentials away from untrusted contributions. Run checks with read-only permissions and avoid production services and customer data.
- Inspect what you publish. Storybook assets, `ui-verifier.json`, `health.json`, screenshots, finding details and saved reports can contain project paths, fixture values and source excerpts. A standalone dashboard includes its report.
- Commit the lockfile with the manifest. For a GitHub install, check the archive against the [release checksum](https://github.com/WebMCP-org/ui-verifier/releases) before committing it. Treat a mismatch as a failed install.
