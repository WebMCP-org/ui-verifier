export interface Search {
  tenant: string;
  query: string;
}
export function selectTenant(state: Search, broad: boolean) {
  return broad ? state : state.tenant;
}
