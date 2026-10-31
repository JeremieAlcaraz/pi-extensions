import { applyProfileMimiRemindEnvironment } from "./profile.ts";
import { IsolatedPiWorker, profileFromArgs } from "./worker.ts";

const { profile, socketPath } = profileFromArgs();
applyProfileMimiRemindEnvironment(profile, process.env);
const worker = new IsolatedPiWorker(profile, {
  socketPath,
  socketTokenPath: process.env.PI_TELEGRAM_SOCKET_TOKEN_FILE ?? `${socketPath}.token`,
});

const shutdown = async () => {
  await worker.stop();
  process.exit(0);
};

process.once("SIGINT", () => { void shutdown(); });
process.once("SIGTERM", () => { void shutdown(); });
worker.start();
