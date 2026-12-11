import { runInDurableObject } from "cloudflare:test";
import type { TockDO } from "../../src/do/index.js";
import { Memory } from "../../src/memory/Memory.js";
import { Djs } from "../../src/runtime/Djs.js";

type Stub = DurableObjectStub<TockDO>;

export const codemode = (stub: Stub, code: string, params: Record<string, unknown> = {}) =>
  runInDurableObject(stub, async (instance: TockDO) => {
    await instance.lifecycle.start();
    return instance.domain.runPromise(Djs.use((djs) => djs.runCode(code, params)));
  });

export const remember = (stub: Stub, batch: Parameters<Memory["Service"]["applyBatch"]>[0]) =>
  runInDurableObject(stub, async (instance: TockDO) => {
    await instance.lifecycle.start();
    return instance.domain.runSync(Memory.use((memory) => memory.applyBatch(batch)));
  });
