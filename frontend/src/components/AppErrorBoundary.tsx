import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from 'antd-mobile';

type Props = { children: ReactNode };
type State = { hasError: boolean };

/** 防止单个页面/接口异常导致整个应用白屏。刷新后可重新加载最新数据。 */
export default class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('页面渲染异常', error, info.componentStack);
  }

  handleReload = () => {
    this.setState({ hasError: false });
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div style={{ minHeight: '100vh', padding: 32, background: 'var(--card)', color: 'var(--text)', textAlign: 'center' }}>
        <h2>页面加载异常</h2>
        <p style={{ color: 'var(--text-secondary)', lineHeight: 1.6 }}>数据加载异常，请刷新后重试。</p>
        <Button color="primary" onClick={this.handleReload}>刷新页面</Button>
      </div>
    );
  }
}
