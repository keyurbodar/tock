import { Component, type ErrorInfo, type ReactNode } from "react"
import { OpenUIRenderer } from "./OpenUIRenderer"

export interface OpenUIBlockProps {
  readonly code: string
  readonly isStreaming?: boolean
  readonly sessionId?: string
  readonly onSend?: (text: string) => void
}

interface ErrorBoundaryProps {
  readonly code: string
  readonly children: ReactNode
}

interface ErrorBoundaryState {
  readonly hasError: boolean
  readonly message: string
}

class OpenUIErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, message: "" }
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : "Failed to render interactive visual."
    return { hasError: true, message }
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.code !== this.props.code) {
      this.setState({ hasError: false, message: "" })
    }
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error captured in boundary state for calm fallback UI.
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="tk-viz-in flex flex-col gap-2 rounded-card border border-line bg-surface-panel p-3.5 text-caption text-secondary shadow-sm">
          <p className="font-medium text-primary">Couldn&apos;t render interactive visual</p>
          {this.state.message ? <p>{this.state.message}</p> : null}
          <details className="mt-1">
            <summary className="cursor-pointer select-none text-caption text-secondary hover:text-primary">
              View source
            </summary>
            <pre className="mt-1.5 max-h-48 overflow-auto rounded-md bg-code p-2 font-mono text-2xs text-secondary">
              {this.props.code}
            </pre>
          </details>
        </div>
      )
    }
    return this.props.children
  }
}

/**
 * Error-boundary-wrapped entry point for ```openui fenced blocks in ChatMarkdown.
 * Designed to be loaded via React.lazy(...) so ECharts and OpenUI stay off the initial bundle.
 */
export function OpenUIBlock({ code, isStreaming, sessionId, onSend }: OpenUIBlockProps) {
  return (
    <OpenUIErrorBoundary code={code}>
      <OpenUIRenderer
        code={code}
        isStreaming={isStreaming}
        sessionId={sessionId}
        onSend={onSend}
      />
    </OpenUIErrorBoundary>
  )
}

export default OpenUIBlock
