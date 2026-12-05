import {
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MIN_HEIGHT,
  validateHtmlRender,
  type HtmlRenderMeta,
} from "@tock/protocol/html-render";

const MAX_STORED_VISUALS = 100;

export interface HtmlVisualRecord extends HtmlRenderMeta {
  readonly channelId: string | null;
  readonly html: string;
}

/**
 * Tiny (~1KB) bridge injected into served HTML visuals, modeled on t3code's HtmlRenderDocument:
 * - applies theme CSS variables sent by the host (and initial scheme from hash)
 * - posts content height via ResizeObserver so the frame fits with zero inner scrollbars
 * - forwards Escape and Cmd/Ctrl chords to the host
 */
const BRIDGE_SCRIPT = `<script>(function(){
var root=document.documentElement;
function applyTheme(t){
  if(!t||typeof t!=="object")return;
  if(t.scheme==="light"||t.scheme==="dark")root.style.colorScheme=t.scheme;
  if(t.vars&&typeof t.vars==="object"){for(var k in t.vars){if(k.indexOf("--")===0)root.style.setProperty(k,String(t.vars[k]));}}
  window.dispatchEvent(new CustomEvent("themechange",{detail:t}));
}
var lastH=0;
function report(){
  var b=document.body;if(!b)return;
  var h=Math.ceil(Math.max(b.scrollHeight,b.offsetHeight));
  if(h>0&&h!==lastH){lastH=h;parent.postMessage({tockHtml:1,type:"height",height:h},"*");}
}
window.addEventListener("message",function(e){
  var d=e.data;if(!d||d.tockHtml!==1)return;
  if(d.type==="theme")applyTheme(d.theme);
  if(d.type==="measure")report();
});
window.addEventListener("keydown",function(e){
  if(e.key==="Escape"||e.metaKey||e.ctrlKey){
    parent.postMessage({tockHtml:1,type:"key",key:e.key,code:e.code,metaKey:e.metaKey,ctrlKey:e.ctrlKey,shiftKey:e.shiftKey,altKey:e.altKey},"*");
  }
});
if(typeof ResizeObserver!=="undefined"){
  var ro=new ResizeObserver(report);
  window.addEventListener("DOMContentLoaded",function(){if(document.body)ro.observe(document.body);report();});
}
window.addEventListener("load",report);
parent.postMessage({tockHtml:1,type:"ready"},"*");
})();</script>`;

const BASE_CSS = `<style>html,body{margin:0;padding:0;background:transparent;color:var(--foreground,#f4f4f6);font-family:var(--font-sans,system-ui,-apple-system,sans-serif);font-size:13px;line-height:1.45;overflow-x:hidden;box-sizing:border-box}*,*::before,*::after{box-sizing:inherit}</style>`;

export function wrapHtmlVisualDocument(title: string, html: string): string {
  const safeTitle = title.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c] ?? c);
  const trimmed = html.trim();
  if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    if (/<\/head>/i.test(trimmed)) {
      return trimmed.replace(/<\/head>/i, `${BASE_CSS}${BRIDGE_SCRIPT}</head>`);
    }
    return `${BASE_CSS}${BRIDGE_SCRIPT}${trimmed}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title>${BASE_CSS}${BRIDGE_SCRIPT}</head><body>${trimmed}</body></html>`;
}

export class HtmlVisualStore {
  private readonly sql: SqlStorage;
  private cache: Map<string, HtmlVisualRecord> | null = null;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  private ensureCache(): Map<string, HtmlVisualRecord> {
    if (this.cache) return this.cache;
    const rows = this.sql
      .exec(`SELECT id, channel_id, title, html, height, version, updated_at FROM tock_html_visuals ORDER BY updated_at DESC`)
      .toArray();
    const map = new Map<string, HtmlVisualRecord>();
    for (const r of rows) {
      const rec = this.mapRow(r);
      map.set(rec.id, rec);
    }
    this.cache = map;
    return map;
  }

  get(id: string): HtmlVisualRecord | undefined {
    return this.ensureCache().get(id);
  }

  upsert(input: {
    id?: string;
    channelId?: string | null;
    title: string;
    html: string;
    height?: number;
  }): { readonly ok: true; readonly visual: HtmlVisualRecord } | { readonly ok: false; readonly problems: readonly string[] } {
    const problems = validateHtmlRender(input.title, input.html);
    if (problems.length > 0) return { ok: false, problems };

    const id = (input.id?.trim().replace(/[^a-zA-Z0-9._-]/g, "-") || crypto.randomUUID()).slice(0, 64);
    const existing = this.get(id);
    const title = input.title.trim().slice(0, 120);
    const height =
      typeof input.height === "number" && Number.isFinite(input.height)
        ? Math.max(HTML_RENDER_MIN_HEIGHT, Math.min(HTML_RENDER_MAX_HEIGHT, Math.round(input.height)))
        : existing?.height;
    const now = Date.now();
    const version = (existing?.version ?? 0) + 1;
    const channelId = input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null);

    this.sql.exec(
      `INSERT INTO tock_html_visuals (id, channel_id, title, html, height, version, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         channel_id = excluded.channel_id,
         title = excluded.title,
         html = excluded.html,
         height = excluded.height,
         version = excluded.version,
         updated_at = excluded.updated_at`,
      id,
      channelId,
      title,
      input.html,
      height ?? null,
      version,
      now,
    );

    const record: HtmlVisualRecord = {
      id,
      channelId,
      title,
      html: input.html,
      ...(height !== undefined ? { height } : {}),
      version,
      updatedAt: now,
    };
    const cache = this.ensureCache();
    cache.set(id, record);

    if (cache.size > MAX_STORED_VISUALS) {
      const sorted = [...cache.values()].sort((a, b) => b.updatedAt - a.updatedAt);
      for (const stale of sorted.slice(MAX_STORED_VISUALS)) {
        cache.delete(stale.id);
        this.sql.exec(`DELETE FROM tock_html_visuals WHERE id = ?`, stale.id);
      }
    }
    return { ok: true, visual: record };
  }

  private mapRow(r: Record<string, unknown>): HtmlVisualRecord {
    const height = r.height === null || r.height === undefined ? undefined : Number(r.height);
    return {
      id: String(r.id),
      channelId: r.channel_id === null || r.channel_id === undefined ? null : String(r.channel_id),
      title: String(r.title ?? ""),
      html: String(r.html ?? ""),
      ...(height !== undefined && Number.isFinite(height) ? { height } : {}),
      version: Number(r.version ?? 1),
      updatedAt: Number(r.updated_at ?? 0),
    };
  }
}
