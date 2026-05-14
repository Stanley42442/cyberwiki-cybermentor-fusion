// src/components/ErrorBoundary.tsx
// Top-level error boundary — catches any unhandled render error across the app
// and shows a recovery screen instead of a blank white page.

import { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): State {
    const message =
      error instanceof Error ? error.message : 'An unexpected error occurred.';
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary] Uncaught render error:', error, info.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
    window.location.href = '/';
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        style={{
          minHeight: '100vh',
          background: 'hsl(217, 62%, 8%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '2rem',
          fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace",
          color: 'hsl(192, 100%, 50%)',
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⚠</div>
        <h1
          style={{
            fontSize: '1.5rem',
            letterSpacing: '0.06em',
            color: 'hsl(192, 100%, 50%)',
            margin: '0 0 0.5rem 0',
          }}
        >
          Something went wrong
        </h1>
        <p
          style={{
            color: 'hsl(210, 25%, 70%)',
            maxWidth: '480px',
            marginBottom: '0.5rem',
            fontSize: '0.9rem',
          }}
        >
          {this.state.message}
        </p>
        <p
          style={{
            color: 'hsl(215, 20%, 50%)',
            maxWidth: '480px',
            marginBottom: '2rem',
            fontSize: '0.85rem',
          }}
        >
          Refreshing usually fixes this. If it keeps happening, contact your admin.
        </p>
        <button
          onClick={this.handleReset}
          style={{
            background: 'transparent',
            border: '1px solid hsl(192, 100%, 50%)',
            color: 'hsl(192, 100%, 50%)',
            padding: '0.6rem 1.8rem',
            borderRadius: '0.75rem',
            cursor: 'pointer',
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: '0.9rem',
            letterSpacing: '0.04em',
          }}
          onMouseEnter={e => {
            (e.currentTarget as HTMLButtonElement).style.background = 'hsl(192, 100%, 50%)';
            (e.currentTarget as HTMLButtonElement).style.color = 'hsl(217, 62%, 8%)';
          }}
          onMouseLeave={e => {
            (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
            (e.currentTarget as HTMLButtonElement).style.color = 'hsl(192, 100%, 50%)';
          }}
        >
          ↺ Back to home
        </button>
      </div>
    );
  }
}
