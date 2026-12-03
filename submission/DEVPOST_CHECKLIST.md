# Devpost checklist / Lista de verificación para Devpost

**Hackathon:** Kiroween 2026 · **Category / Categoría:** Frankenstein
**Deadline / Fecha límite:** 4 December 2026, 19:00 Paraguay time (hora de Paraguay). Confirm the exact time zone conversion on the official Devpost page.
**Judging criteria / Criterios:** potential impact, technological implementation, design, innovation, presentation.

All boxes are unchecked on purpose. Tick them only after doing each step. / Todas las casillas están sin marcar a propósito.

## 1. Repository / Repositorio
- [ ] Owner approves the MIT license draft in `LICENSE` (or chooses another approved open-source license) [PENDIENTE: aprobación de la licencia]
- [ ] Untrack files that `.gitignore` now excludes but were already versioned (manual git step described in the header comments of `.gitignore` and in `docs/SECURITY_NOTES.md` §7)
- [ ] Remove absolute paths with the user name from versioned files before publishing (see `docs/SECURITY_NOTES.md` §7, finding on `.kiro/specs/tasks.md`)
- [ ] Decide whether private files already in the git history must be removed from it before making the repository public
- [ ] Confirm `Kiro/`, `INFORME_TECNICO*.md`, `.env` files, `node_modules` and virtual environments are not in the public repository
- [ ] Confirm `.kiro/specs/` is in the public repository
- [ ] Repository is public: [PENDIENTE: URL del repositorio público]
- [ ] `README.md` (English) renders correctly on the repository page

## 2. Manual verification still pending / Verificaciones manuales pendientes
- [ ] End-to-end walkthrough in a browser: register installation → equipment → readings → calculate → EHDE → simulate → optimize → recommend → report → demo mode [PENDIENTE: recorrido en navegador]
- [ ] Switch UI language ES ↔ EN on every page
- [x] Run `experiments/compare_detectors.py` on evaluation seeds 100–129 (baseline published in `docs/EHDE_METHOD.md` §9; the EHDE has many false positives and no method is claimed to be superior)
- [x] Reproduce the 100–129 baseline with the original rules (MATCH for all four methods)
- [x] Final evaluation on seeds 130–159 (corrected EHDE with revised rule: F1 0.745, FP 1 524; synthetic data only, results in `docs/EHDE_METHOD.md` §9)
- [x] Re-run the backend test suite after the last changes (owner: 2 628 passed, 0 failed, 1 warning)
- [ ] Re-run `tsc --noEmit`, ESLint and `next build` if the frontend changes again (last owner run succeeded)
- [ ] Review `docs/SECURITY_NOTES.md` and apply the safe remediation for the moderate dependency vulnerability

## 3. Optional deployment / Despliegue opcional
- [ ] Deploy backend on Render with `render.yaml` and set `CORS_ORIGINS`
- [ ] Deploy frontend on Vercel (Root Directory `frontend`) with `NEXT_PUBLIC_API_URL` set before build
- [ ] Test the deployed site, including the cold start of the backend [PENDIENTE: URL de despliegue, si se publica]

## 4. Media / Multimedia
- [ ] Record the video following `DEMO_VIDEO_SCRIPT.md`, under 3:00
- [ ] Upload the video (YouTube, Vimeo or another platform Devpost accepts) and check it is public or unlisted as required [PENDIENTE: URL del video]
- [ ] Take the screenshots in `SCREENSHOTS_GUIDE.md` and run its privacy checklist [PENDIENTE: capturas]

## 5. Devpost form / Formulario de Devpost
- [ ] **Title / Título:** ENERGIAVIVA AI
- [ ] **Tagline:** [PENDIENTE: tagline final elegido por la propietaria]. Suggested: "A Frankenstein energy engine that stitches statistics, machine learning, physics and context into explainable findings."
- [ ] **Description / Descripción:** paste from `PROJECT_DESCRIPTION_EN.md` (and add `FRANKENSTEIN.md`, `KIRO_USAGE.md` sections)
- [ ] **Category / Categoría:** Frankenstein
- [ ] **Built with:** Python, FastAPI, Pydantic, NumPy, SciPy, scikit-learn, pandas, TypeScript, Next.js, React, Recharts, Kiro
- [ ] **Repository link / Enlace al repositorio:** [PENDIENTE: URL del repositorio público]
- [ ] **Video link / Enlace al video:** [PENDIENTE: URL del video]
- [ ] **Screenshots / Capturas:** uploaded with captions
- [ ] **Live demo link (optional) / Enlace a la demo (opcional):** [PENDIENTE: URL de despliegue, si se publica]
- [ ] **License / Licencia:** stated as approved by the owner
- [ ] Explain Kiro usage in the field Devpost provides, using only `KIRO_USAGE.md`
- [ ] Read the official rules once more for any extra required field [PENDIENTE: revisar reglas oficiales de Kiroween 2026]

## 6. Final check / Revisión final
- [ ] No invented customers, users, awards, real savings or experiment results anywhere in the submission
- [ ] Every `[PENDIENTE: ...]` marker in `submission/` is either resolved or removed from the text pasted into Devpost
- [ ] Submit before the deadline and keep the confirmation
