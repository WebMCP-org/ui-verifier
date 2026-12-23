export const events = {
  query: "ui-verifier/v1/query",
  ready: "ui-verifier/v1/ready",
  changed: "ui-verifier/v1/changed",
  check: "ui-verifier/v1/check",
  cancel: "ui-verifier/v1/cancel",
  result: "ui-verifier/v1/result",
  failure: "ui-verifier/v1/failure",
};
export type Ready = { storyId: string; inputRevision: string };
