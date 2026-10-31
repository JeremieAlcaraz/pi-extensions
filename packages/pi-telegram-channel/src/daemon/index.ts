import { PROTOCOL_VERSION } from "../protocol/index.ts";

export interface TelegramDaemonScaffold {
  component: "telegram-daemon";
  protocolVersion: typeof PROTOCOL_VERSION;
  implemented: false;
}

/** Describe the future daemon without opening sockets or starting polling. */
export function createTelegramDaemonScaffold(): TelegramDaemonScaffold {
  return {
    component: "telegram-daemon",
    protocolVersion: PROTOCOL_VERSION,
    implemented: false,
  };
}
