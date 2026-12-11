import { SELF as worker } from "cloudflare:test";
import "../../src/index.js";

/** The Worker under test. Importing src/index.js here lets `vitest related` select every test that calls it. */
export const SELF = worker;
