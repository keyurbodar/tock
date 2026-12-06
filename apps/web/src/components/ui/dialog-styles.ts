// Ported from t3code:apps/web/src/components/ui/dialog-styles.ts @f0a25747 (0ms instant open/close for dialogs & command palette).
const DIALOG_BACKDROP_BASE_CLASS = "fixed inset-0 z-50"

const DIALOG_BACKDROP_CLASS = `dialog-backdrop ${DIALOG_BACKDROP_BASE_CLASS}`
const DIALOG_MEDIA_BACKDROP_CLASS = `${DIALOG_BACKDROP_BASE_CLASS} bg-scrim-veil`

const DIALOG_POPUP_BASE_CLASS =
  "-translate-y-[calc(1.25rem*var(--nested-dialogs))] relative flex min-h-0 w-full min-w-0 scale-[calc(1-0.1*var(--nested-dialogs))] flex-col opacity-[calc(1-0.1*var(--nested-dialogs))] outline-none data-nested-dialog-open:origin-top [-webkit-app-region:no-drag]"

const DIALOG_POPUP_CLASS = `glass-dialog ${DIALOG_POPUP_BASE_CLASS} rounded-dialog shadow-panel`
const DIALOG_MEDIA_POPUP_CLASS = `${DIALOG_POPUP_BASE_CLASS} max-h-[92vh] w-auto max-w-[92vw] overflow-visible rounded-none bg-transparent p-0 shadow-none`

const DIALOG_MOBILE_SHEET_CLASS =
  "max-sm:max-w-none max-sm:rounded-none max-sm:opacity-[calc(1-min(var(--nested-dialogs),1))]"

export {
  DIALOG_BACKDROP_CLASS,
  DIALOG_MEDIA_BACKDROP_CLASS,
  DIALOG_MOBILE_SHEET_CLASS,
  DIALOG_POPUP_CLASS,
  DIALOG_MEDIA_POPUP_CLASS,
}
