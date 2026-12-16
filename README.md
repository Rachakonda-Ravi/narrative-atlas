# Narrative Atlas

Narrative Atlas imports chapters from folders and checks grammar, timeline consistency, characterization, lore, and canon. The library keeps each fiction separate and links findings to the passages and references behind them.

[Open Narrative Atlas on Sites](https://narrative-atlas.guidingdock8.chatgpt.site)

## Browser edition

Choose **Import**, then select a local folder. The browser keeps imported chapters and review records on the current device. The app reads supported files whose names start with Chapter, including nested folders. Browsers that grant directory access can refresh while the app is open. Other browsers can import a new snapshot by choosing the folder again.

Browser Drive access uses one publisher-owned Google Web OAuth client for the deployment. Set `VITE_NARRATIVE_ATLAS_GOOGLE_CLIENT_ID` at build time, register the deployed HTTPS origin, enable Drive API, and obtain Google approval for the restricted read-only scope. The client ID is public by design. Leave OAuth client secrets and refresh tokens outside the browser build. Google classifies recursive folder access under the same read-only scope as browsing Drive. [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

## Desktop source build

Install Node.js 24 or later and pnpm. Run `pnpm install` and `pnpm start`, then open [the local app](http://127.0.0.1:4173). Run `pnpm test` to check the source and `pnpm build:public` to compile the browser edition.

The local server supports Google Drive. Under **Browse Drive**, open a folder and choose **Import and sync this folder**. The app scans descendants using the read-only Drive grant and checks again while the server runs. Google Picker can grant access to individual files. Google’s file grant does not automatically cover descendants. [Drive access scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

For a distributed desktop build, configure a publisher-owned Desktop OAuth client through `NARRATIVE_ATLAS_DRIVE_CLIENT_FILE`. Enable the Drive and Picker APIs and arrange Google’s production verification for the broad read-only scope. Keep client files outside version control. [Desktop OAuth setup](https://developers.google.com/identity/protocols/oauth2/native-app)

## Review and data

Chapters populate the Character Registry with source-linked observations. Import a master guide in the Knowledge Vault to learn explicit character profiles, timeline entries, and lore rules. Review findings and suggestions use those passages locally. Publishing keeps release plans and opens AO3 in a new tab in the current browser. Automatic uploads are paused.

Desktop data and credentials are created in `.local/`. The browser edition uses IndexedDB. Distribution artifacts exclude runtime data. Clearing the app’s local data removes imported copies and stored connections. Source files remain in their original locations.
