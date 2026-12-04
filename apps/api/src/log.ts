export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

const stamp = () => new Date().toISOString();

export const consoleLogger: Logger = {
  info: (message) => console.log(`${stamp()} INFO  ${message}`),
  warn: (message) => console.warn(`${stamp()} WARN  ${message}`),
  error: (message, error) => {
    const detail = error === undefined ? "" : `: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
    console.error(`${stamp()} ERROR ${message}${detail}`);
  },
};

export const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };
