import pino from "pino";
import { createRequire } from "node:module";

/**
 * Logger. In a packaged single-file binary we must NOT use the `pino-pretty`
 * transport — transports spawn a worker thread that loads a module by path at
 * runtime, which doesn't exist inside the bundled binary. So we use plain pino
 * (JSON to stdout, no worker) when packaged, and the pretty transport only in
 * dev where it's convenient.
 */

function detectPackaged(): boolean {
  if (process.env.CONNECTOR_PACKAGED === "1") return true;
  // @yao-pkg/pkg sets process.pkg.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((process as any).pkg !== undefined) return true;
  // Node Single Executable App: require('node:sea').isSea().
  try {
    return createRequire(import.meta.url)("node:sea").isSea();
  } catch {
    return false;
  }
}

const isPackaged = detectPackaged();
const level = process.env.LOG_LEVEL || "info";

export const logger = isPackaged
  ? pino({ level })
  : pino({
      level,
      transport: {
        target: "pino-pretty",
        options: {
          colorize: true,
          translateTime: "HH:MM:ss",
          ignore: "pid,hostname",
        },
      },
    });
