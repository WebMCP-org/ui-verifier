/** A caller-provided source. Paths are stable, workspace-relative identifiers. */
export interface Source {
  owner: string;
  path: string;
  text: string;
}
