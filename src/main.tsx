import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles.css';
import { initializeTheme } from "./lib/theme";

const legacyPath = { "admin.localhost": "/admin", "rank.localhost": "/rank" }[location.hostname];
if (legacyPath) {
  location.replace(`${location.protocol}//probe.localhost${location.port ? ':' + location.port : ''}${legacyPath}`);
} else {
  initializeTheme();
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><BrowserRouter><App /></BrowserRouter></React.StrictMode>);
}
