import { Sandbox, type SandboxOptions } from "@earendil-works/djs";
import djsWasm from "@earendil-works/djs/wasm/djs.wasm";

export type { Sandbox, SandboxOptions };

export function createDjsSandbox(opts: Omit<SandboxOptions, "module">): Promise<Sandbox> {
  return Sandbox.create({
    ...opts,
    module: djsWasm,
  });
}
