// t3code:apps/web/src/vite-env.d.ts declares its desktop shell's bridge on window. Tock runs only in the browser,
// so the bridge is always absent; the declaration keeps the ported timestampFormat.ts verbatim.
interface Window {
  desktopBridge?: { getSystemLocale(): string | null };
}
