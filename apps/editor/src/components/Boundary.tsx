import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * A display error must never leave a blank window. Everything that was confirmed is already saved by the application core, so
 * the way out is to draw the window again, and the message says exactly that.
 */
export class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error): { error: Error } { return { error }; }
  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    // only an error code is logged: a message or a component trace could carry names or sequence text
    console.error('display-error', (error as { code?: string }).code ?? 'unknown');
  }
  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <main className="fatal" role="alert" data-testid="display-error">
        <h1>This window could not be drawn</h1>
        <div className="card err">
          <div style={{ fontWeight: 600 }}>The editor hit an unexpected display problem ({this.state.error.name}).</div>
          <div className="sub">Everything you confirmed is saved. An unfinished edit may need to be typed again.</div>
        </div>
        <button type="button" className="primary" onClick={() => location.reload()} data-testid="display-error-reload">Draw the window again</button>
      </main>
    );
  }
}
