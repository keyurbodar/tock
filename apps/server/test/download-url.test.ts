import { describe, expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Download from "../src/files/Download.js";
import { zipEntries as zipEntriesEffect } from "../src/files/zip.js";
import { Files } from "../src/files/Files.js";
import type { FileMeta } from "../src/types.js";
import { Workspace, WorkspaceInvalid } from "../src/files/Workspace.js";
import * as Outbound from "../src/platform/Outbound.js";
import { SecretRefused, Vault, VaultKeyMissing } from "../src/storage/Vault.js";

/** The ZIP helpers as promises, for test fixtures. */
const zipEntries = (...args: Parameters<typeof zipEntriesEffect>) => Effect.runPromise(zipEntriesEffect(...args));

function makeMemoryDeps() {
  const storedFiles = new Map<string, { meta: FileMeta; bytes: Uint8Array }>();
  const workspaceFiles = new Map<string, string>();
  let seq = 1;

  const files = {
    put: (name: string, mime: string, bytes: Uint8Array, sourceSessionId?: string | null) =>
      Effect.sync(() => {
        const id = `file-${seq++}`;
        const meta: FileMeta = {
          id,
          name,
          mime,
          size: bytes.byteLength,
          storageKind: "sqlite",
          sessionId: sourceSessionId ?? null,
          createdAt: 0,
        };
        storedFiles.set(id, { meta, bytes });
        return meta;
      }),
  } as unknown as Files["Service"];

  const workspace = {
    write: (path: string, content: string) =>
      Effect.sync(() => {
        workspaceFiles.set(path, content);
        return { path, size: content.length, updatedAt: 0 };
      }),
  } as unknown as Workspace["Service"];

  const vault = {
    injectForUrl: (_targetUrl: string, value: string) => Effect.succeed(value),
    injectRecordForUrl: (_targetUrl: string, record: Record<string, string>) => Effect.succeed(record),
  } as unknown as Vault["Service"];
  return { files, workspace, vault, storedFiles, workspaceFiles };
}

/** Runs the Download service over the in-memory stores, answering every outbound request with `fetcher`. */
function downloadUrlToKiko(
  deps: ReturnType<typeof makeMemoryDeps> & { readonly fetcher?: typeof fetch },
  input: Download.DownloadUrlInput,
) {
  const stores = Layer.mergeAll(
    Layer.succeed(Files, deps.files),
    Layer.succeed(Workspace, deps.workspace),
    Layer.succeed(Vault, deps.vault),
    Outbound.layer,
  );
  return Effect.runPromise(
    Download.Download.use((download) => download.download(input)).pipe(
      Effect.provide(Download.layer.pipe(Layer.provide(stores))),
      Effect.provideService(FetchHttpClient.Fetch, deps.fetcher ?? globalThis.fetch),
    ),
  );
}

function makeTar(entries: Record<string, string>): Uint8Array {
  const blocks: Uint8Array[] = [];
  const enc = new TextEncoder();
  for (const [name, content] of Object.entries(entries)) {
    const body = enc.encode(content);
    const header = new Uint8Array(512);
    header.set(enc.encode(name).subarray(0, 100), 0);
    header.set(enc.encode("0000644\0"), 100);
    header.set(enc.encode("0000000\0"), 108);
    header.set(enc.encode("0000000\0"), 116);
    header.set(enc.encode(`${body.byteLength.toString(8).padStart(11, "0")}\0`), 124);
    header.set(enc.encode("00000000000\0"), 136);
    header[156] = 48; // '0' regular file
    blocks.push(header);
    const padded = new Uint8Array(Math.ceil(body.byteLength / 512) * 512);
    padded.set(body);
    blocks.push(padded);
  }
  blocks.push(new Uint8Array(1024));
  const total = blocks.reduce((acc, b) => acc + b.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const b of blocks) {
    out.set(b, off);
    off += b.byteLength;
  }
  return out;
}

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(bytes as unknown as BufferSource).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

describe("downloadUrlToKiko", () => {
  it("stores binary files in FileStore with inferred name, mime, and @file ref", async () => {
    const deps = makeMemoryDeps();
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const res = await downloadUrlToKiko(
      {
        ...deps,
        fetcher: (async () =>
          new Response(pngBytes, {
            status: 200,
            headers: { "content-type": "image/png" },
          })) as typeof fetch,
      },
      { url: "https://example.com/assets/logo.png" },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file?.name).toBe("logo.png");
    expect(res.file?.mime).toBe("image/png");
    expect(res.file?.ref).toBe(`@file:${res.file?.id}/logo.png`);
    expect(deps.storedFiles.get(res.file!.id)?.bytes).toEqual(pngBytes);
  });

  it("writes text files directly to /workspace when workspacePath is provided", async () => {
    const deps = makeMemoryDeps();
    const res = await downloadUrlToKiko(
      {
        ...deps,
        fetcher: (async () =>
          new Response("# Hello", {
            status: 200,
            headers: { "content-type": "text/markdown" },
          })) as typeof fetch,
      },
      { url: "https://example.com/README.md", workspacePath: "docs/README.md" },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.workspacePath).toBe("docs/README.md");
    expect(deps.workspaceFiles.get("docs/README.md")).toBe("# Hello");
  });

  it("extracts GitHub-style .zip archive into /workspace stripping single top-level folder", async () => {
    const deps = makeMemoryDeps();
    const zip = await zipEntries({
      "my-repo-main/README.md": "# Repo",
      "my-repo-main/src/index.ts": "export const ok = true;\n",
      "my-repo-main/.git/HEAD": "ref: refs/heads/main\n",
    });

    const res = await downloadUrlToKiko(
      {
        ...deps,
        fetcher: (async () =>
          new Response(zip, {
            status: 200,
            headers: { "content-type": "application/zip" },
          })) as typeof fetch,
      },
      { url: "https://github.com/acme/my-repo/archive/refs/heads/main.zip", extractTo: "repos/my-repo" },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.extracted?.count).toBe(2);
    expect(deps.workspaceFiles.get("repos/my-repo/README.md")).toBe("# Repo");
    expect(deps.workspaceFiles.get("repos/my-repo/src/index.ts")).toBe("export const ok = true;\n");
    expect(deps.workspaceFiles.has("repos/my-repo/.git/HEAD")).toBe(false);
  });

  it("extracts npm-style .tgz tarball into /workspace stripping package/ folder", async () => {
    const deps = makeMemoryDeps();
    const tgz = await gzipBytes(
      makeTar({
        "package/package.json": '{"name":"ui-sdk"}',
        "package/dist/index.js": "export default 1;",
      }),
    );

    const res = await downloadUrlToKiko(
      {
        ...deps,
        fetcher: (async () =>
          new Response(tgz, {
            status: 200,
            headers: { "content-type": "application/gzip" },
          })) as typeof fetch,
      },
      { url: "https://registry.npmjs.org/ui-sdk/-/ui-sdk-1.0.0.tgz", extractTo: "vendor/ui-sdk" },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.extracted?.count).toBe(2);
    expect(deps.workspaceFiles.get("vendor/ui-sdk/package.json")).toBe('{"name":"ui-sdk"}');
    expect(deps.workspaceFiles.get("vendor/ui-sdk/dist/index.js")).toBe("export default 1;");
  });

  it("blocks private/loopback SSRF URLs", async () => {
    const deps = makeMemoryDeps();
    const res = await downloadUrlToKiko(deps, { url: "http://127.0.0.1:8787/secret" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe("disallowed_or_invalid_url");
  });

  describe("redirects", () => {
    const seenBy = (respond: (url: string) => Response) => {
      const seen: Array<{ url: string; redirect: RequestInit["redirect"]; authorization: string | null }> = [];
      const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        seen.push({ url: request.url, redirect: init?.redirect, authorization: request.headers.get("authorization") });
        return respond(request.url);
      }) as typeof fetch;
      return { seen, fetcher };
    };
    const redirectTo = (location: string) => new Response(null, { status: 302, headers: { location } });

    it.each(["http://127.0.0.1/admin", "http://169.254.169.254/latest/meta-data", "https://db.internal/rows"])(
      "refuses a redirect to %s without requesting it",
      async (target) => {
        const { seen, fetcher } = seenBy(() => redirectTo(target));
        const res = await downloadUrlToKiko({ ...makeMemoryDeps(), fetcher }, { url: "https://example.com/report.csv" });
        expect(res).toEqual({ ok: false, error: "redirect_to_disallowed_url", status: 302 });
        expect(seen.map((hop) => hop.url)).toEqual(["https://example.com/report.csv"]);
      },
    );

    it("refuses a redirect from https down to http", async () => {
      const { seen, fetcher } = seenBy(() => redirectTo("http://example.org/report.csv"));
      const res = await downloadUrlToKiko({ ...makeMemoryDeps(), fetcher }, { url: "https://example.com/report.csv" });
      expect(res).toEqual({ ok: false, error: "https_to_http_redirect_blocked", status: 302 });
      expect(seen).toHaveLength(1);
    });

    it("follows a redirect to another public URL by hand, sending the caller's headers only to the first host", async () => {
      const deps = makeMemoryDeps();
      const { seen, fetcher } = seenBy((url) =>
        url === "https://example.com/report.csv"
          ? redirectTo("https://cdn.example.net/report.csv")
          : new Response("a,b\n1,2\n", { headers: { "content-type": "text/csv" } }),
      );
      const res = await downloadUrlToKiko(
        { ...deps, fetcher },
        { url: "https://example.com/report.csv", headers: { authorization: "Bearer first-host" } },
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(new TextDecoder().decode(deps.storedFiles.get(res.file!.id)?.bytes)).toBe("a,b\n1,2\n");
      expect(seen).toEqual([
        { url: "https://example.com/report.csv", redirect: "manual", authorization: "Bearer first-host" },
        { url: "https://cdn.example.net/report.csv", redirect: "manual", authorization: null },
      ]);
    });

    it("reports a hop it cannot reach as a failed download with no HTTP status, not as a refused redirect", async () => {
      const { fetcher } = seenBy((url) => {
        if (url === "https://example.com/report.csv") return redirectTo("https://down.example.net/report.csv");
        throw new TypeError("network connection lost");
      });
      const res = await downloadUrlToKiko({ ...makeMemoryDeps(), fetcher }, { url: "https://example.com/report.csv" });
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.status).toBeUndefined();
      expect(["redirect_to_disallowed_url", "https_to_http_redirect_blocked"]).not.toContain(res.error);
    });
  });
});

describe("download failures", () => {
  const ok = (body: BodyInit, type = "text/plain") =>
    (async () => new Response(body, { status: 200, headers: { "content-type": type } })) as typeof fetch;

  it("fails with the workspace's reason when it refuses the target path", async () => {
    const deps = makeMemoryDeps();
    const workspace = {
      write: () => Effect.fail(new WorkspaceInvalid({ reason: "path", detail: "workspace_path_invalid:../notes.md" })),
    } as unknown as Workspace["Service"];
    const res = await downloadUrlToKiko({ ...deps, workspace, fetcher: ok("notes") }, { url: "https://example.com/notes.md", workspacePath: "../notes.md" });
    expect(res).toEqual({ ok: false, error: "workspace_path_invalid:../notes.md" });
  });

  it("refuses to send a header secret the vault will not release for the URL", async () => {
    const refused = new SecretRefused({ reason: "origin_mismatch", secret: "api_key", origin: "https://api.example.com", target: "https://example.com" });
    const deps = makeMemoryDeps();
    const vault = {
      injectForUrl: (_target: string, value: string) => Effect.succeed(value),
      injectRecordForUrl: () => Effect.fail(refused),
    } as unknown as Vault["Service"];
    await expect(
      downloadUrlToKiko({ ...deps, vault, fetcher: ok("data") }, { url: "https://example.com/data.csv", headers: { authorization: "Bearer {{secret:api_key}}" } }),
    ).rejects.toMatchObject({ _tag: "SecretRefused", reason: "origin_mismatch", secret: "api_key" });
  });

  it("fails, without fetching, when a header secret cannot be decrypted", async () => {
    let fetched = false;
    const vault = {
      injectForUrl: (_target: string, value: string) => Effect.succeed(value),
      injectRecordForUrl: () => Effect.fail(new VaultKeyMissing()),
    } as unknown as Vault["Service"];
    const fetcher = (async () => {
      fetched = true;
      return new Response("data");
    }) as typeof fetch;
    await expect(
      downloadUrlToKiko({ ...makeMemoryDeps(), vault, fetcher }, { url: "https://example.com/data.csv", headers: { authorization: "Bearer {{secret:api_key}}" } }),
    ).rejects.toMatchObject({ _tag: "VaultKeyMissing" });
    expect(fetched).toBe(false);
  });

  it("reports a body that breaks off mid-download as a failed download with a reason", async () => {
    const broken = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode("partial"));
        controller.error(new TypeError("connection reset"));
      },
    });
    const res = await downloadUrlToKiko({ ...makeMemoryDeps(), fetcher: ok(broken) }, { url: "https://example.com/big.csv" });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).not.toBe("");
  });

  it("gives up on a server that never answers after the download timeout", async () => {
    vi.useFakeTimers();
    try {
      const pending = downloadUrlToKiko({ ...makeMemoryDeps(), fetcher: (() => new Promise<Response>(() => {})) as typeof fetch }, { url: "https://example.com/slow.csv" });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await pending).toEqual({ ok: false, error: "download_timeout" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips archive entries it would never unpack, however large, instead of failing the whole archive", async () => {
    const deps = makeMemoryDeps();
    const noise = new Uint8Array(2 * 1024 * 1024 + 1);
    for (let at = 0; at < noise.byteLength; at += 65_536) crypto.getRandomValues(noise.subarray(at, Math.min(noise.byteLength, at + 65_536)));
    const zip = await zipEntries({ "kit/README.md": "# Kit", "__MACOSX/kit/._icon.png": noise });
    const res = await downloadUrlToKiko({ ...deps, fetcher: ok(zip, "application/zip") }, { url: "https://example.com/kit.zip", extractTo: "kit" });
    expect(res).toMatchObject({ ok: true, extracted: { count: 1, skipped: 0 } });
    expect(deps.workspaceFiles.get("kit/README.md")).toBe("# Kit");
  });
});

describe("download names and contents", () => {
  const serve = (body: BodyInit, headers: Record<string, string>) =>
    (async () => new Response(body, { status: 200, headers })) as typeof fetch;
  const storedName = async (headers: Record<string, string>, input: Partial<Download.DownloadUrlInput> = {}) => {
    const res = await downloadUrlToKiko({ ...makeMemoryDeps(), fetcher: serve("%PDF-1.4", headers) }, { url: "https://files.example.com/download", ...input });
    return res.ok ? res.file?.name : res.error;
  };

  it("names the stored file as the server's Content-Disposition does, decoding an RFC 5987 name", async () => {
    expect(await storedName({ "content-type": "application/pdf", "content-disposition": 'attachment; filename="Q4 report.pdf"' })).toBe("Q4 report.pdf");
    expect(await storedName({ "content-type": "application/pdf", "content-disposition": "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf" })).toBe("résumé.pdf");
    expect(await storedName({ "content-type": "application/pdf" })).toBe("download.pdf");
  });

  it("keeps a name as sent when its percent-encoding is broken", async () => {
    expect(await storedName({ "content-type": "application/pdf", "content-disposition": "attachment; filename*=UTF-8''r%E9sum%C3.pdf" })).toBe("r%E9sum%C3.pdf");
    expect(await storedName({ "content-type": "application/pdf" }, { url: "https://files.example.com/q%E0report.pdf" })).toBe("q%E0report.pdf");
  });

  it("keeps only a safe base name of a name that points into other folders", async () => {
    expect(await storedName({ "content-type": "text/plain" }, { name: "../../etc/pass?wd" })).toBe("pass_wd");
  });

  it("writes text into the workspace but refuses bytes that are not UTF-8 text", async () => {
    const save = async (bytes: Uint8Array) => {
      const deps = makeMemoryDeps();
      const res = await downloadUrlToKiko({ ...deps, fetcher: serve(bytes, { "content-type": "text/plain" }) }, { url: "https://example.com/notes.txt", workspacePath: "notes.txt" });
      return res.ok ? deps.workspaceFiles.get("notes.txt") : res.error;
    };
    const binary = "binary_cannot_write_to_workspace_omit_workspacePath_to_store";
    expect(await save(new TextEncoder().encode("plain notes ✓"))).toBe("plain notes ✓");
    expect(await save(new Uint8Array([0x68, 0x00, 0x69]))).toBe(binary);
    expect(await save(new Uint8Array([0xff, 0xfe, 0xfd]))).toBe(binary);
  });

  it("unpacks a tarball only when its bytes are gzip, whatever its name says", async () => {
    const extract = async (bytes: Uint8Array, url: string) => {
      const deps = makeMemoryDeps();
      const res = await downloadUrlToKiko({ ...deps, fetcher: serve(bytes, { "content-type": "application/octet-stream" }) }, { url, extractTo: "site" });
      return res.ok ? [...deps.workspaceFiles.keys()] : res.error;
    };
    expect(await extract(await gzipBytes(makeTar({ "index.html": "<h1>hi</h1>" })), "https://example.com/site.tar.gz")).toEqual(["site/index.html"]);
    expect(await extract(new TextEncoder().encode("not gzip at all"), "https://example.com/site.tgz")).toBe("unsupported_archive_format");
  });

  it("refuses a tarball that unpacks past the size cap, and one whose gzip is damaged", async () => {
    const extract = async (bytes: Uint8Array) => {
      const res = await downloadUrlToKiko({ ...makeMemoryDeps(), fetcher: serve(bytes, { "content-type": "application/gzip" }) }, { url: "https://example.com/site.tgz", extractTo: "site" });
      return res.ok ? "unpacked" : res.error;
    };
    expect(await extract(await gzipBytes(new Uint8Array(33 * 1024 * 1024)))).toBe("archive_total_size_exceeded");
    const damaged = await extract(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef, 0x00, 0x00, 0x01, 0x02, 0x03]));
    expect(damaged).toBe("archive_gzip_invalid");
  });
});
