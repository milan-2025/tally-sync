declare module "node-windows" {
  interface ServiceOptions {
    name: string;
    description?: string;
    script: string;
    nodeOptions?: string[];
    env?: { name: string; value: string } | { name: string; value: string }[];
    workingDirectory?: string;
  }
  export class Service {
    constructor(opts: ServiceOptions);
    on(event: string, cb: (...args: unknown[]) => void): void;
    install(): void;
    uninstall(): void;
    start(): void;
    stop(): void;
    exists: boolean;
  }
}
