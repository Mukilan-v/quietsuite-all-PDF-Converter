# QuietSuite.all

**Live App (Desktop, Android & iPhone PWA):** [https://mukilan-v.github.io/quietsuite-all-PDF-Converter/](https://mukilan-v.github.io/quietsuite-all-PDF-Converter/)

**QuietSuite.all** is a 100% offline-ready all-in-one **PDF Studio, Image Lab, Doc Writer, and Universal Format Converter** PWA built with **React, HTML5, CSS3, JavaScript, and optional Java Spring Boot REST API**.

## Screenshots
**Workspace Overview**
![Workspace Overview](docs/screenshots/workspace-overview.jpg)

**High-Quality Format Converter & Size Reducers**
![Format Converter](docs/screenshots/format-converter.jpg)

## Host Free on GitHub Pages (Works Offline on Android & iPhone)
1. Fork or upload this repository to your GitHub account (personal `workspace-storage/`, `node_modules/`, `dist/`, and `target/` are automatically excluded by `.gitignore`).
2. In your GitHub repository, open **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Once `.github/workflows/deploy-pages.yml` finishes, open [https://mukilan-v.github.io/quietsuite-all-PDF-Converter/](https://mukilan-v.github.io/quietsuite-all-PDF-Converter/) (or your own `https://<your-username>.github.io/<repo-name>/` link) on your phone and tap **Install / Add to Home Screen** — all tools precache automatically for 100% offline use.

## Run Locally on Windows
1. Double-click **`start-quietsuite.bat`**.
2. Your browser will open **`http://127.0.0.1:8085`** (keep the terminal window open while using the local Java server, or click **Install** in the top bar).

## Features
- **PDF Studio:** Annotate text, freehand sign, highlight, redact, rotate/reorder/delete pages, merge PDFs, and export to PDF, Word (`.docx`), or PNG.
- **Image Lab:** Draw, stamp text & shapes, crop, rotate/flip, resize `W × H`, reduce or increase KB size, apply color filters, and export PNG/JPG/WebP/BMP/ICO/PDF/DOCX.
- **Doc Writer:** Rich text editor with tables, checklists, templates, Markdown/DOCX import, and `.docx` / `.pdf` / `.png` / `.html` export.
- **Format Converter:** High-DPI (up to 300 DPI) PDF ↔ Word ↔ Image conversion, PDF/Word/Image size reducer & KB adjustment, batch `.zip` download, and automatic browser storage (`Recent Browser Files`).
- **6 Color Modes:** Daylight Paper, Warm Sandstone, Calm Sage, Nordic Slate, Matte Charcoal, Midnight Navy.

## Technology Stack (Java Full-Stack + Offline-First PWA)
- **Frontend:** React 18, Vite 6, HTML5, CSS3, Lucide React
- **Offline PWA & Storage:** Custom Service Worker (`sw.js`) with build-time full asset precaching, Web App Manifest, and browser **IndexedDB** (`omnistudio-pwa-vault`)
- **In-Browser Document & Media Engines:**
  - **PDF:** `pdfjs-dist` (PDF.js + Web Worker) and `pdf-lib`
  - **Rich Text / Word (`.docx`):** TipTap 2 (`@tiptap/react`), `mammoth`, `docx`, and `jszip`
  - **Image Processing:** HTML5 Canvas 2D API, custom BMP/ICO encoders, and KB target compression
- **Backend (Local Java Full-Stack Mode):** Java 21, Spring Boot 4.0.0 (`spring-boot-starter-webmvc`), Maven Wrapper, Apache PDFBox 3.0.3, and local file/JSON blob store (`workspace-storage/`, excluded from Git)
- **Deployment & Hosting:** GitHub Actions + GitHub Pages (`frontend/` static PWA runs directly in the browser; running locally with `start-quietsuite.bat` runs both React and Spring Boot together on port `8085`)

## Dev Mode (Optional)
- Backend (`backend/`): `./mvnw spring-boot:run` (or `.\mvnw.cmd spring-boot:run` on Windows)
- Frontend (`frontend/`): `npm run dev` (proxies `/api` to `:8085`)
