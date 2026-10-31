import type { RuntimeDescriptor } from "../protocol/index.ts";

/** Metadata exposed by a future autonomous Pi SDK worker to the daemon. */
export interface IsolatedSessionRegistration extends RuntimeDescriptor {
  kind: "pi-isolated";
}
