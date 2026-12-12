# Fiori guideline studio (test)

Public test repo for the guideline workflow. Content lives in `content/<slug>/`.

- **Editor:** GitHub Pages, served from `docs/`. Open it, paste a GitHub token (top right), pick a guideline.
- **Versions:** "Save version" makes one commit on `update/<slug>`. "Sent for review" opens a pull request. Approvals are pull request reviews. "Approve and ship" merges to `main`.
- **Published content:** whatever is on `main`.

No server. Jira and AEM are not connected yet.

## What this is
The editor for the SAP Fiori guideline articles. Text is stored on GitHub. Designers, UX writers and the editor work in one role each.

## Features
- Edit articles in the page (text, headings, lists, tables, pictures).
- Save versions (one commit each).
- Review through pull requests. Only the editor approves and merges.
- Rule check (fixed rules) and AI check (wording). You decide each fix.
- Import a guideline from Figma. Send an approved page to AEM (Chrome extension).
- AI chat assistant: a separate page at `docs/v3/assistant/`. Each user pastes their own Anthropic API key. The key stays in the browser tab only.

## Roles
Designer, UX writer, Editor. The role decides which buttons you see. GitHub write access is the real control.

## Full help
Open `docs/help.html` (on the site: Help and manual). It has setup, the work flow, the AI chat assistant (install and use) and questions and answers.
