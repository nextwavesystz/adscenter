import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

registerSW({
  immediate: true,
  onNeedReload() {
    // Keep active user session undisturbed; updated assets apply cleanly on next fresh visit
  },
});

// Lock pinch-to-zoom across mobile browsers (including iOS Safari gesture events)
if (typeof document !== 'undefined') {
  const preventPinchZoom = (event: Event) => {
    event.preventDefault();
  };
  document.addEventListener('gesturestart', preventPinchZoom, { passive: false });
  document.addEventListener('gesturechange', preventPinchZoom, { passive: false });
  document.addEventListener('gestureend', preventPinchZoom, { passive: false });
  document.addEventListener(
    'touchmove',
    (event) => {
      if (event.touches.length > 1) {
        event.preventDefault();
      }
    },
    { passive: false },
  );
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
