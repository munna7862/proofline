# Publishing the VS Code extension

Two stores, both free: the VS Code Marketplace (VS Code itself) and Open VSX (Antigravity, Cursor, VSCodium, Windsurf). The founder owns both accounts and presses publish. Checked against the VS Code and Open VSX documentation on 2026-12-27.

## Decide first: the publisher id

`vscode-extension/package.json` says `munna7862`, a placeholder that matches the GitHub account. The id is part of the extension's address (`munna7862.proofline-lens`) and the Marketplace says it cannot be changed once created, so settle it before the first upload. If another id is chosen, change `publisher`, and use the same one in both stores.

## Get the file to publish

Every CI run on `main` packs the extension on Linux and on Windows, and each time installs the packed file in a clean VS Code and runs it there. The Linux one is kept for 90 days as the `proofline-lens-vsix` artifact: download it from the run, unzip it, and use `proofline-lens.vsix`. Or build it:

```bash
cd vscode-extension
npm ci
npm run package -- --out proofline-lens.vsix
```

Try it once by hand on Windows before publishing: `code --install-extension proofline-lens.vsix`, open a project with a scan, and click both lenses.

## VS Code Marketplace

The first version needs no token:

1. Sign in with a Microsoft account at https://marketplace.visualstudio.com/manage and choose **Create publisher**. Use the id from above.
2. Choose **New extension**, then **Visual Studio Code**, and upload the `.vsix`.
3. The Marketplace checks the file, which can take a few minutes. Then look at the page: icon, screenshot, README links.

For later versions, upload the next `.vsix` on the same page (**Update** in the extension's menu), or set up Trusted Publishing from GitHub Actions (`vsce publish --oidc`). Do not build on a personal access token that covers all organizations: Azure DevOps retires those on 2027-01-27.

## Open VSX

1. Sign in at https://open-vsx.org with GitHub.
2. Create an Eclipse account at https://accounts.eclipse.org with the same GitHub user name in its profile.
3. On open-vsx.org, under Settings, choose **Log in with Eclipse**, then read and accept the Publisher Agreement.
4. Create an access token under Settings, **Access Tokens**. It is shown once.
5. Create the namespace and publish. In PowerShell, with the token kept out of the command history (`npx.cmd`, because Windows PowerShell can block plain `npx`):

   ```powershell
   $env:OVSX_PAT = Read-Host "Open VSX token"
   npx.cmd ovsx create-namespace munna7862
   npx.cmd ovsx publish proofline-lens.vsix
   Remove-Item Env:OVSX_PAT
   ```

The page shows the namespace as unverified until its ownership is claimed, as the Open VSX wiki describes under Namespace Access.

## Each release

1. Raise `version` in `vscode-extension/package.json` and add an entry to `vscode-extension/CHANGELOG.md`.
2. Merge, wait for CI on `main`, take its `.vsix`.
3. Upload the same file to both stores.
4. Install from each store once and open a scanned project.

If the engine raises `SUMMARY_SCHEMA_VERSION` (ADR-007), first publish an extension that reads both the old and the new version, then the engine. VS Code updates extensions by itself, so an extension that reads only the new version would drop the lenses of everyone who has not updated `proofline-pw` yet.
