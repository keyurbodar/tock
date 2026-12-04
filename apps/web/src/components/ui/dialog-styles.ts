// Ported from t3code:apps/web/src/components/ui/dialog-styles.ts @f0a25747 (0ms instant open/close for dialogs & command palette).
const DIALOG_BACKDROP_BASE_CLASS = "fixed inset-0 z-50"

const DIALOG_BACKDROP_CLASS = `bg-bgModalOverlay ${DIALOG_BACKDROP_BASE_CLASS}`
const DIALOG_MEDIA_BACKDROP_CLASS = `${DIALOG_BACKDROP_BASE_CLASS} bg-black/75 backdrop-blur-none`

const DIALOG_POPUP_BASE_CLASS =
  "-translate-y-[calc(1.25rem*var(--nested-dialogs))] relative flex min-h-0 w-full min-w-0 scale-[calc(1-0.1*var(--nested-dialogs))] flex-col opacity-[calc(1-0.1*var(--nested-dialogs))] outline-none data-nested-dialog-open:origin-top [-webkit-app-region:no-drag]"

const DIALOG_POPUP_CLASS = `bg-conversationCardBg border-bgBorder shadow-high ${DIALOG_POPUP_BASE_CLASS} rounded-16 border`
const DIALOG_MEDIA_POPUP_CLASS = `${DIALOG_POPUP_BASE_CLASS} max-h-[92vh] w-auto max-w-[92vw] overflow-visible rounded-none border border-transparent bg-transparent p-0 shadow-none`

const DIALOG_MOBILE_SHEET_CLASS =
  "max-sm:max-w-none max-sm:rounded-none max-sm:border-x-0 max-sm:border-t max-sm:border-b-0 max-sm:opacity-[calc(1-min(var(--nested-dialogs),1))] max-sm:data-ending-style:translate-y-4 max-sm:data-starting-style:translate-y-4"

export {
  DIALOG_BACKDROP_CLASS,
  DIALOG_MEDIA_BACKDROP_CLASS,
  DIALOG_MOBILE_SHEET_CLASS,
  DIALOG_POPUP_CLASS,
  DIALOG_MEDIA_POPUP_CLASS,
}
