// t3code:apps/web/src/components/chat/markdownFragments.ts types its click handler with React's MouseEvent; Tock passes the DOM event, whose currentTarget is the anchor.
export type MouseEvent<T extends EventTarget> = globalThis.MouseEvent & { readonly currentTarget: T }
