import React from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/ui.css';
import { OptionsApp } from './App.js';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <OptionsApp />
  </React.StrictMode>,
);
