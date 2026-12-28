# Narrative Atlas

Narrative Atlas is a writing and publishing workspace for fanfiction authors preparing chapters for Archive of Our Own (AO3). Write in your preferred editor, import the chapter, check grammar and continuity, and prepare it for upload. The library keeps each fiction separate and links findings to their source passages.

[Open Narrative Atlas on Sites](https://narrative-atlas.guidingdock8.chatgpt.site)

[Open Google Drive import on GitHub Pages](https://rachakonda-ravi.github.io/narrative-atlas/?page=import&source=drive). Choose a folder, sign in with the authorized Google account, browse or paste a folder link, then choose **Import and sync this folder**. Each hosting origin has a separate browser library.

## Browser edition

Choose **Import**, then select a local folder. The browser keeps imported chapters and review records on the current device. The app reads supported files whose names start with Chapter, including nested folders. Browsers that grant directory access can refresh while the app is open. Other browsers can import a new snapshot by choosing the folder again.

Both editions support local folder import and chapter conversion. The Pages release uses the publisher's Web client. Build it with `pnpm build:public --base /narrative-atlas/` and publish the contents of `dist/` under `docs/` on main with an empty `.nojekyll`. For a personal build configure your own client below.

## Prepare a chapter for publication

The hosted Google Drive tab accepts pasted Google Docs chapters and multiple downloaded chapter files without sign-in. Editing a paste switches to plain text. For AO3, enter the work URL or ID and choose **Copy HTML and open Add Chapter**. Atlas remembers the work ID per fiction in this browser. Paste into the HTML editor, preview and save on AO3.

1. Write your chapter in Google Docs, Word, or another editor. Import it as a local file or bring it in from Google Drive.
2. Open the fiction in **Library**. Review the chapter's formatting, grammar, character evidence, timeline, and canon notes.
3. For **AO3**, open **Publishing → AO3 drafts**, select the chapter, and choose **Copy AO3 HTML**. Open your work on AO3, choose **Add Chapter**, and paste into the HTML editor. Review the preview and save it as a draft.
4. For **FanFiction.Net**, open **Publishing → FanFiction.Net**, select the chapter, and choose **Download FanFiction.Net HTML**. Upload the standalone HTML as a Story document in **Publish → Doc Manager**, then add it through **Manage Stories**. [FanFiction.Net guidelines](https://www.fanfiction.net/guidelines/)

The release schedule saves publishing plans in Atlas. Authors complete uploads and publishing in the destination site.

## Connect your own Google Drive

You need a Google account, Git, Node.js 24 or later, and pnpm. One Google Cloud project serves your whole build. During testing, people you add to its test audience sign in with their ordinary Google accounts.

### 1. Enable Google Drive and configure consent

1. In the [Google Cloud Console](https://console.cloud.google.com/), use the project picker to create a project. Give it a recognizable name, such as **Narrative Atlas Drive Test**. Select that project for each of the following steps.
2. Open the [Google Drive API library page](https://console.cloud.google.com/apis/library/drive.googleapis.com) and select **Enable**. If it shows **Manage**, Drive API is already enabled.
3. Go to **Google Auth Platform → Branding**. If Google shows **Get started**, select it. Enter your app name, a support email you control, and a developer contact email. Google can display the support address on the consent screen, so use a dedicated project address if you want to keep your personal email private.
4. Go to **Audience**, choose **External**, and leave the publishing status as **Testing**. Under **Test users**, choose **Add users**, enter the Google account you will use in the demo, and save. Repeat for any invited testers.
5. Go to **Data Access → Add or remove scopes**. Select or manually add the following scope, then choose **Update** and save the Data Access page.

   ```text
   https://www.googleapis.com/auth/drive.readonly
   ```

Google Picker's per-file `drive.file` scope does not give this app access to all descendants of a selected folder. Atlas uses the read-only scope for Drive browsing and recursive folder sync. It reads file metadata to show the browser and downloads chapters you select or chapters inside folders you choose to sync. [Google Auth Platform setup](https://support.google.com/cloud/answer/15544987) · [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

### 2. Create a Web OAuth client

1. Choose **Google Auth Platform → Clients → Create client**.
2. Set **Application type** to **Web application** and name it **Narrative Atlas Browser**.
3. Under **Authorized JavaScript origins**, add both `http://localhost` and `http://localhost:4173`. Open the app at the same hostname and port after building.
4. Leave **Authorized redirect URIs** empty. The browser edition uses Google's account chooser and token pop-up.
5. Create the client and copy the **Client ID** ending in `.apps.googleusercontent.com`. The browser build uses this ID only. Keep the client secret, downloaded client JSON, and access tokens private.

If you have permission to host a copy, register its HTTPS origin as well, for example `https://your-account.github.io`. Provide only the origin, with no path or query. [Google Web client setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid)

### 3. Build and start the browser edition

Clone the source and install its locked dependencies.

```sh
git clone https://github.com/Rachakonda-Ravi/narrative-atlas.git
cd narrative-atlas
pnpm install --frozen-lockfile
```

In the repository root, create a file named `.env.public.local` and replace the example with your Client ID. This file is ignored by Git.

```dotenv
VITE_NARRATIVE_ATLAS_GOOGLE_CLIENT_ID=1234567890-example.apps.googleusercontent.com
VITE_NARRATIVE_ATLAS_GOOGLE_TESTING=true
```

```sh
pnpm build:public
pnpm exec vite preview --host localhost --port 4173 --strictPort
```

Open [the local Drive import page](http://localhost:4173/?page=import&source=drive) in a regular browser. Rebuild after changing the Client ID. If port 4173 is busy, stop the other local server or register and use the same alternate port in Google Cloud and Vite.

### 4. Try Browse Drive and recursive folder sync

Create this sample folder in Google Drive. Put a paragraph of sample text in each Google Doc.

```text
Atlas Drive Demo/
  Chapter 1 - Lighthouse
  Act 1/
    Chapter 2 - Storm
  Outline
```

1. In **Import → Google Drive**, choose **Browse Drive**. Sign in with the test account and grant the read-only permission. Check that **My Drive** opens, navigate to **Atlas Drive Demo → Act 1**, and select **Chapter 2 - Storm** to import that single file.
2. Choose **Choose a folder**, open **Atlas Drive Demo**, and select **Import and sync this folder**. Open **Library** and confirm that the folder import picked up Chapters 1 and 2, including the nested file. **Outline** is skipped because its name does not begin with **Chapter**. A separate single-file import can remain as an unfiled copy.
3. Edit **Chapter 2 - Storm** in Drive or add **Chapter 3 - Harbor** under **Act 1**. Keep Atlas open in a visible tab. It checks watched folders roughly every 30 seconds while the Google session is active.
4. To end the session, use **Disconnect**. Imported copies stay in the browser library. You can revoke the app's access through [Google Account connections](https://myaccount.google.com/connections).

If Google reports `origin_mismatch`, check the exact scheme, hostname, and port in **Clients**. If it reports `access_denied`, check which account signed in and whether it is on the test-user list. If the buttons cannot open sign-in, allow Google's pop-up for the app and try in a regular browser.

### 5. Configure an authorized hosted copy

If the project maintainers have given you written permission to host a copy, deploy the contents of `dist/` at the root of an HTTPS site you control. For GitHub Pages, select your publishing branch and root directory under **Settings → Pages** and include an empty `.nojekyll` file. Register the hosted origin on your Web client and keep the privacy policy and terms available alongside the app.

Testing restricts the app to the Google accounts you list. To open Drive sign-in to the general public, the publisher must verify the hosting domain and complete Google's review for the restricted read-only Drive scope. Users can then authorize the publisher's client using their own Google accounts. [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site) · [Google verification requirements](https://support.google.com/cloud/answer/13464321)

## Desktop source build

Install Node.js 24 or later and pnpm. Run `pnpm install` and `pnpm start`, then open [the local app](http://127.0.0.1:4173). Run `pnpm test` to check the source and `pnpm build:public` to compile the browser edition.

The local server supports Google Drive. Under **Browse Drive**, open a folder and choose **Import and sync this folder**. The app scans descendants using the read-only Drive grant and checks again while the server runs. Google Picker can grant access to individual files. Google’s file grant does not automatically cover descendants. [Drive access scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

For a distributed desktop build, configure a publisher-owned Desktop OAuth client through `NARRATIVE_ATLAS_DRIVE_CLIENT_FILE`. Enable the Drive and Picker APIs and arrange Google’s production verification for the broad read-only scope. Keep client files outside version control. [Desktop OAuth setup](https://developers.google.com/identity/protocols/oauth2/native-app)

## Review and data

Chapters populate the Character Registry with source-linked observations. Import a master guide in the Knowledge Vault to learn explicit character profiles, timeline entries, and lore rules. Review findings and suggestions use those passages locally.

Atlas checks the local library when it opens and refreshes the affected fiction after an import or sync. Reference changes refresh the review. **Continuity Center** combines grammar, timeline, character, lore, and canon findings, with chapter filters and links to the passages involved. The rules cover common wording issues and explicit evidence in the available sources. Review suggestions in context before revising a chapter.

Desktop data and credentials are created in `.local/`. The browser edition uses IndexedDB. Distribution artifacts exclude runtime data. Clearing the app’s local data removes imported copies and stored connections. Source files remain in their original locations.

## License and contributions

Source is available for personal, noncommercial use. You may use an official hosted copy or run a local copy. To contribute, make a GitHub fork, work on a branch, and open a pull request here. Public hosting of independent copies or derivatives, redistribution outside the GitHub contribution workflow, rebranding, and commercial use require separate written permission. See the [Narrative Atlas license](LICENSE.md) for the full terms. Third-party dependencies retain their own licenses.
