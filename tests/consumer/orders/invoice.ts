export interface InvoiceLoad {
  record: string;
  request: string;
}

// A new visit to the same order can have a different invoice total.
export function isCurrent(active: InvoiceLoad, reply: InvoiceLoad) {
  return active.request === reply.request;
}
