import React from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/ui.css';
import { PopupApp } from './App.js';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PopupApp />
  </React.StrictMode>,
);
