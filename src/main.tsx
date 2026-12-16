import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      void registration.update();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void registration.update();
        }
      });
    },
    onRegisterError(error) {
      console.warn('Service worker registration skipped:', error);
    },
  });
}

// Suppress native browser hover description tooltips across all radio controls
if (typeof document !== 'undefined') {
  const stripTitlesFromNode = (node: Element) => {
    if (node.hasAttribute?.('title')) {
      node.removeAttribute('title');
    }
    const svgTitles = node.getElementsByTagName?.('title');
    if (svgTitles) {
      while (svgTitles.length > 0) {
        svgTitles[0].parentNode?.removeChild(svgTitles[0]);
      }
    }
  };

  const stripHoverTitles = (event: Event) => {
    let el = event.target as HTMLElement | SVGElement | null;
    while (el && el !== document.body) {
      stripTitlesFromNode(el);
      el = el.parentElement;
    }
  };

  document.addEventListener('mouseover', stripHoverTitles, { capture: true, passive: true });
  document.addEventListener('pointerover', stripHoverTitles, { capture: true, passive: true });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      document.querySelectorAll('[title]').forEach((el) => el.removeAttribute('title'));
      document.querySelectorAll('svg title').forEach((t) => t.remove());
    });
  } else {
    document.querySelectorAll('[title]').forEach((el) => el.removeAttribute('title'));
    document.querySelectorAll('svg title').forEach((t) => t.remove());
  }
}

createRoot(document.getElementById('root')!).render(<App />);
