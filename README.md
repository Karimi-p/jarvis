# Baraza

A small installable web app for talking to Baraza, my personal assistant. It knows where each of my projects stands, reads the Youngstar CRM summary and keeps my notes and to-dos.

- Static PWA: `index.html`, `app.js`, `app.css`, `sw.js`, `manifest.webmanifest`
- Backend: an n8n workflow (webhook → passcode check → AI agent with project board, notes and CRM tools)
- Access: a passcode set on first open; only its SHA-256 hash leaves the phone
