# Super Mega Crossword 2026 — Mobile Web Solver

A mobile-first, NYT Crossword–style web app for solving the **2026 New York Times Super Mega Crossword** (50×50 grid, 708 clues) on your phone or desktop. Built as a zero-dependency static Progressive Web App (PWA) ready for GitHub Pages.

## Features
- **NYT Crossword UI & Feel:** Active word & square highlights, sticky clue bar with `<`/`>` navigation, tap-to-toggle Across/Down, smart skip-filled auto-advance, built-in on-screen QWERTY keyboard, **Pencil (draft) mode**, **Rebus (multi-letter) mode**, timer, and **Light / Dark mode**.
- **Built for 50×50 on a Phone:** Silky GPU pinch-to-zoom & one-finger pan, auto-centering on the active square, floating zoom controls, and an interactive **50×50 Mini-Map** with quadrant shortcuts and "Next Empty" jump.
- **Searchable Clues Drawer:** Filter by Across/Down, Unfilled, Completed, or the 11 Blank/Theme clues, with live letter-pattern previews (`D A · T`).
- **Inline Clue Editing:** Tap the `✎` icon on the clue bar to add notes for the blank clues or fix any transcription typos — saved locally and included in backups.
- **Local Storage + Backups:**
  - Auto-saves every entry to `localStorage` on your device.
  - **Download / Share `.json` Backup File** (supports iOS/Android native Share sheet).
  - **Import with Merge or Replace:** Merge lets you combine progress made on your phone and laptop without losing answers.
  - **Compact `SM26:...` Sync Code:** Copy/paste your entire 50×50 grid state between devices via Messages or Notes.
- **Lightweight Passphrase Protection (AES-256-GCM):**
  - `puzzle-data.js` is encrypted client-side with **PBKDF2-SHA256 (150,000 iterations) + AES-256-GCM** so no plaintext clues sit in your GitHub repo.
  - `puzzle-plain.json` is excluded via `.gitignore` so it won't be pushed.
  - Includes `robots.txt` and `noindex, nofollow` to prevent search indexing.
  - Unlock once on your phone with **"Remember on this device"** checked — subsequent opens unlock instantly offline, and you can re-lock anytime under **Settings → Privacy Lock**.
- **Works Offline (PWA):** Add to your iPhone or Android Home Screen to launch fullscreen without a browser bar, even without cell reception.

## Set Your Own Passphrase (Before Pushing to GitHub)
`puzzle-data.js` is initially encrypted with the starter passphrase `supermega2026`. Before publishing to GitHub Pages, set your own private passphrase:

```bash
node encrypt-puzzle.js "your-own-passphrase"
```

This overwrites `puzzle-data.js` with a fresh random salt & IV (automatically locking out any previously unlocked devices until the new passphrase is entered).

## Hosting on GitHub Pages
1. Initialize git and push this folder to a GitHub repository (`puzzle-plain.json` is automatically ignored by `.gitignore`).
2. In your repository on GitHub, go to **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**, select `main` and `/ (root)`, and click **Save**.
4. Open your GitHub Pages HTTPS URL on your phone, unlock once with your passphrase, and install it:
   - **iPhone (Safari):** Tap **Share → Add to Home Screen**
   - **Android (Chrome):** Tap **⋮ → Install app / Add to Home screen**
