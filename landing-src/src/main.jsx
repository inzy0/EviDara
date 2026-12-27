import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App, { Legal } from './App.jsx';

// Privacy and Terms live at #/privacy and #/terms. Every other hash is an in-page anchor, which the browser scrolls
// to natively, so the page (and the atlas) is never remounted by a click on the navigation.
function Root() {
  const [h, setH] = useState(window.location.hash);
  useEffect(() => { const f = () => setH(window.location.hash); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  if (h === '#/privacy') return <Legal kind="privacy" />;
  if (h === '#/terms') return <Legal kind="terms" />;
  return <App />;
}
createRoot(document.getElementById('root')).render(<StrictMode><Root /></StrictMode>);
