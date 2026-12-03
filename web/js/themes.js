// Theme list: id, menu/panel name, default 3D background.
export const THEMES = [
  { id: 'classic', name: 'Classic (light)', bg: '#e8e8e8' },
  { id: 'dark', name: 'Classic (dark)', bg: '#2b2b2b' },
  { id: 'modern', name: 'Modern light', bg: '#f1f3f5' },
  { id: 'moderndark', name: 'Modern dark', bg: '#181b20' },
  { id: 'fluent', name: 'Fluent (Windows)', bg: '#eef1f5' },
  { id: 'm3', name: 'Material 3 (Google)', bg: '#fef7ff' },
  { id: 'glass', name: 'Liquid glass (Apple)', bg: '#dfe7f5' },
];
export const THEME_BG = Object.fromEntries(THEMES.map((t) => [t.id, t.bg]));
