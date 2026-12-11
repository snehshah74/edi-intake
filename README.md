# Intake check

Checks a health plan's X12 **837 (claims)** and **834 (enrollment)** files before they are loaded, lists exactly what the plan's data team must fix, and drafts the note to them.

## Run
    node server.js        # http://localhost:3000, no dependencies
    npm test              # 8 tests
    node samples/generate.js   # regenerate the synthetic sample files

## What it checks
- Envelope: ISA/IEA, GS/GE, ST/SE control numbers and counts
- 837: billing-provider NPI check digit, member ID, claim ID, duplicate claims, claim total vs line sum, ICD-10 format, procedure code length, dates, amounts, gender, birth date
- 834: member ID, plan ID, birth date, coverage begin/end order, overlapping duplicate member records

## Optional agent step
Set `ANTHROPIC_API_KEY` in the server's environment and the note is also rewritten by Claude (model set by `EDI_MODEL`). Without a key the tool uses its built-in wording. This step is not tested here.

## Limits
- Format and consistency checks only. It does not check eligibility, pricing, code-set versions against a licensed table, or plan-specific companion guides.
- Samples are synthetic. Do not commit real member data.

## Deploy (Vercel)
1. Push this folder to a GitHub repo.
2. In Vercel: Add New, Project, import the repo, Framework Preset "Other", no build command. Deploy.
3. Optional: add `ANTHROPIC_API_KEY` under Settings, Environment Variables, then redeploy.

Vercel limits request bodies to about 4.5 MB, which is plenty for sample files but not a full production month.

## Deploy on GitHub Pages (no server)
`node build-pages.js` writes `docs/`, a static copy where all checks run in the visitor's browser. Commit `docs/`, then in the repo go to Settings, Pages, Source: Deploy from a branch, Branch: main, Folder: /docs. Files never leave the visitor's computer. The optional Claude rewrite is not in this version because an API key cannot be kept secret in a static page.
