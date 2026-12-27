import { Component, createRef, type ErrorInfo, type ReactNode } from 'react';
import { Loader2, Save } from 'lucide-react';
import { reportBrowserFailure } from '@/utils/browserMonitoring';

type Props = {
  children: ReactNode;
  title: string;
  message: string;
  reloadLabel: string;
  retryLabel?: string;
  panelTitleId?: string;
  saveLabel?: string;
  savingLabel?: string;
  saveErrorMessage?: string;
  canSave?: boolean;
  onSave?: () => Promise<void> | void;
};

type State = {
  view: 'panel' | 'error' | 'retry';
  saving: boolean;
  saveFailed: boolean;
};

/** Keep a failed lazy panel from unmounting the map and the rest of the app. */
export class PanelErrorBoundary extends Component<Props, State> {
  state: State = { view: 'panel', saving: false, saveFailed: false };
  private mounted = false;
  private retryButton = createRef<HTMLButtonElement>();
  private restoreRetryFocus = false;

  componentDidMount() {
    this.mounted = true;
  }

  componentWillUnmount() {
    this.mounted = false;
  }

  static getDerivedStateFromError(): Partial<State> {
    return { view: 'error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Sidebar panel failed to load:', error, info.componentStack);
    reportBrowserFailure('react_panel');
    if (this.restoreRetryFocus && document.activeElement === document.body) {
      this.retryButton.current?.focus();
    }
    this.restoreRetryFocus = false;
  }

  private handleRetry = () => {
    this.restoreRetryFocus = document.activeElement === this.retryButton.current;
    this.setState({ view: 'retry', saveFailed: false });
  };

  // The target survives the switch from loading to content. Focus it once,
  // before the download completes, so a later response cannot take focus back.
  private focusRetryPanel = (panel: HTMLDivElement | null) => {
    if (panel && this.restoreRetryFocus && document.activeElement === document.body) {
      panel.focus({ preventScroll: true });
    }
  };

  private handleSave = async () => {
    if (!this.props.onSave || this.state.saving) return;
    this.setState({ saving: true, saveFailed: false });
    try {
      await this.props.onSave();
    } catch (error) {
      console.error('Failed to save project from panel error recovery:', error);
      if (this.mounted) this.setState({ saveFailed: true });
    } finally {
      if (this.mounted) this.setState({ saving: false });
    }
  };

  render() {
    if (this.state.view === 'panel') return this.props.children;
    if (this.state.view === 'retry') {
      return (
        <div
          ref={this.focusRetryPanel}
          role="group"
          aria-labelledby={this.props.panelTitleId}
          tabIndex={-1}
          onBlur={(event) => {
            if (event.relatedTarget) this.restoreRetryFocus = false;
          }}
          className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--trail-orange)]"
        >
          {this.props.children}
        </div>
      );
    }
    const canRetry = Boolean(this.props.retryLabel);
    const canSave = Boolean(this.props.canSave && this.props.onSave && this.props.saveLabel);
    return (
      <div role="alert" className="space-y-3 rounded-xl border border-[var(--evergreen)]/20 p-4 text-sm text-[var(--evergreen)]">
        <p className="font-semibold">{this.props.title}</p>
        <p className="text-xs text-[var(--evergreen-60)]">{this.props.message}</p>
        {this.state.saveFailed && this.props.saveErrorMessage && (
          <p className="text-xs text-red-700">{this.props.saveErrorMessage}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {canRetry && (
            <button ref={this.retryButton} type="button" onClick={this.handleRetry} className="tr-btn tr-btn-primary text-xs">
              {this.props.retryLabel}
            </button>
          )}
          {canSave && (
            <button
              type="button"
              onClick={this.handleSave}
              disabled={this.state.saving}
              className="tr-btn tr-btn-secondary inline-flex items-center gap-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
            >
              {this.state.saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {this.state.saving ? (this.props.savingLabel ?? this.props.saveLabel) : this.props.saveLabel}
            </button>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={`tr-btn text-xs ${canRetry ? 'tr-btn-secondary' : 'tr-btn-primary'}`}
          >
            {this.props.reloadLabel}
          </button>
        </div>
      </div>
    );
  }
}
