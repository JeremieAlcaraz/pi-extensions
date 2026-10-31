import type { RuntimeDescriptor } from "../protocol/index.ts";

/** Metadata exposed by a future attached Pi extension to the daemon. */
export interface AttachedSessionRegistration extends RuntimeDescriptor {
  kind: "pi-attached";
}
