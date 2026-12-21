# Changelog

Changes to LayerLoft, newest first. The [README](README.md#whats-new-in-layerloft) lists only the latest changes; this file keeps the older ones. Each entry links to the pull request with the full details. From 3.0.0 on, each entry starts with the LayerLoft version it belongs to; the dated entries below 3.0.0 came before LayerLoft had its own version numbers.

## LayerLoft

### 4.8.4 (December 21, 2026): The sidebar printer card shows the print's progress

- **The sidebar printer card shows the print's progress ([#200](https://github.com/RrrrobertB1992/LayerLoft/pull/200)):** while a printer prints or is paused, its card shows the file name, a progress bar with the percent, and the time left (guessed from the time printed so far), or "Paused" (issue #153). It reads `print_stats`, `virtual_sdcard` and `display_status` from the connection the card already uses. An idle printer's card stays as it was, and a printer whose temperatures are set to Hidden shows nothing extra.

### 4.8.3 (December 21, 2026): Send to printer can start the print right away

- **Start printing right after the upload ([#199](https://github.com/RrrrobertB1992/LayerLoft/pull/199)):** the Send to Printer dialog has a **Start printing right away** box, off by default, with a warning that the printer starts moving (issue #154). LayerLoft sends Moonraker's `print=true` with the upload, but only when the printer is not already printing or paused: then the file is still sent and the message says it was not started. Send to Printer now always opens this dialog, also with one printer (it used to send straight away).

### 4.8.2 (December 21, 2026): AGENTS.md: version labels and the framework approval for #67

- **Rules for AI agents and contributors ([#198](https://github.com/RrrrobertB1992/LayerLoft/pull/198)):** `AGENTS.md` now lists the `version: patch`, `version: minor` and `version: major` labels for open issues, and records the owner's approval (December 21, 2026) of a front-end framework for the redesign in issue #67. The choice of framework is still open. No change to LayerLoft itself.

### 4.8.1 (December 21, 2026): Browsers keep 3D model files instead of downloading them again

- **Browsers keep 3D model files ([#197](https://github.com/RrrrobertB1992/LayerLoft/pull/197)):** the files LayerLoft serves for the 3D viewer and the model cards (`/store-files`, `/library-files`, `/uploads` and `/api/files/<id>/stream`) now come with a `Cache-Control: private` time: a day for files in the store (their folder is named after their content) and an hour for the rest. Opening a model again no longer downloads its file again, and after that time the browser only asks whether it changed (a short 304 answer). The access check for private collections still runs on that question, and `private` keeps a proxy in front of LayerLoft from storing the files. The pages also stop adding `?t=<time>` to the address of each model file (the 3D viewer, model cards and the model page did), which made every visit a new address that no cache could use. No database change.

### 4.8.0 (December 20, 2026): Account security: API keys that run out, current password asked, sign out everywhere, real logout

- **API keys run out ([#196](https://github.com/RrrrobertB1992/LayerLoft/pull/196)):** a new API key now runs out after a year. Under Profile > API & Integrations, **Runs out after** offers 30 days, 90 days, 1 year or Never, and the key shows its date. API keys made before keep working as they did, and the HTTP route takes `expires_in_days` (1 to 3650, or 0 for never).
- **A new password needs the current one ([#196](https://github.com/RrrrobertB1992/LayerLoft/pull/196)):** changing the password under Profile asks for the current password, so someone at a browser you left logged in can't lock you out. Wrong tries are limited to 10 per 15 minutes. Accounts made by single sign-on have no password to ask for. Scripts that set a password through `PUT /api/auth/profile` must now send `current_password`.
- **Sign out everywhere ([#196](https://github.com/RrrrobertB1992/LayerLoft/pull/196)):** a new button under Profile ends every login and API key of the account at once (`POST /api/auth/logout-all`).
- **Logging out really ends the login ([#196](https://github.com/RrrrobertB1992/LayerLoft/pull/196)):** before, it only cleared the cookie in the browser, and a copy of that cookie worked for 30 days. The login is now ended on the server (an automatic database migration, 10, keeps all data; an older LayerLoft can't open the database afterwards).

### 4.7.0 (December 20, 2026): Logins end when the password changes; TRUST_PROXY for the login lock behind a reverse proxy

- **New setting TRUST_PROXY, for the login lock behind a reverse proxy ([#194](https://github.com/RrrrobertB1992/LayerLoft/pull/194)):** behind nginx, Traefik, Caddy or Nginx Proxy Manager every visitor seemed to come from the proxy, so 5 wrong passwords from anyone locked everyone out, and Blocked IP Addresses listed only the proxy. Set `TRUST_PROXY=1` in `.env` (the number of proxies in front of LayerLoft; also `loopback`, `uniquelocal` or addresses) and the lock counts each visitor's own address. Unset, nothing changes. The Docker Compose file passes it on.
- **Changing or resetting a password signs out every other login and API key of that account ([#194](https://github.com/RrrrobertB1992/LayerLoft/pull/194)):** before, a stolen login or API key kept working for 30 days (a key for ever) after the owner changed their password. The browser that changed it stays signed in. API keys made before the change must be made again (Profile > API & Integrations), also the ones the MCP server uses. This needs a small automatic database migration (the users table gets a `token_version` column); an older LayerLoft can't open the database afterwards.

### 4.6.18 (December 20, 2026): A restore keeps you signed in, and a huge file inside a ZIP is refused

- **A restore keeps you signed in ([#195](https://github.com/RrrrobertB1992/LayerLoft/pull/195)):** restoring a backup brought back the backup's login secret, but LayerLoft kept using the old one until the next restart, when every login stopped working without a reason. LayerLoft now uses the restored secret at once, and the browser that restored gets a new login (when its account is in the backup).
- **A huge file inside a ZIP is refused ([#195](https://github.com/RrrrobertB1992/LayerLoft/pull/195)):** a small ZIP can claim to hold a file of many gigabytes ("ZIP bomb"). Opening or downloading a file from inside a ZIP now stops with a message when it is larger than 500 MB, the upload limit.

### 4.6.17 (December 20, 2026): Files in the store and uploads follow the private collection rule

- **Files in the store and uploads follow the private collection rule ([#193](https://github.com/RrrrobertB1992/LayerLoft/pull/193)):** the files and pictures LayerLoft serves straight from its folders (`/store-files`, `/library-files` and `/uploads`) were not checked, so anyone who knew a file's address could open it, also when its model is only in someone else's private collection, or after a share link had expired. They now follow the model page's rule, and a share link (`?share=`) opens the files of the model it shares. A file that belongs to no model is no longer served.

### 4.6.16 (December 20, 2026): Reset links can't be pointed at another site; web address setting

- **Reset links can't be pointed at another site ([#192](https://github.com/RrrrobertB1992/LayerLoft/pull/192)):** the link in a password reset email was built from the `Host` header of the request, which anyone can forge, so a reset requested for someone else's address could carry a link to another site. The link now starts with the new **LayerLoft web address** (Settings > SMTP & Mail), or, when none is saved, with the address in the request only if it names your own network (an IP address, `localhost`, a name with no dot, or one ending in `.local` or `.lan`). Behind a public name, save the web address, or reset emails are not sent (the server log says why).
- **Mail settings only save mail settings ([#192](https://github.com/RrrrobertB1992/LayerLoft/pull/192)):** the SMTP & Mail form's route wrote any key it was sent into the settings, including the secret that signs logins. It now saves only `smtp_` keys and the web address, and refuses values that are not text.

### 4.6.15 (December 20, 2026): Downloads with any file name, shares leave out server paths, descriptions, bulk counts

- **Downloads work with any file name ([#191](https://github.com/RrrrobertB1992/LayerLoft/pull/191)):** the 3MF, model ZIP and archive-file downloads failed with an error for names outside Latin-1 (for example モデル), or saved the file with `%20` in its name. The name is now sent in a form every browser reads.
- **A share link no longer shows the server's folders ([#191](https://github.com/RrrrobertB1992/LayerLoft/pull/191)):** the shared model's page data included the paths of the files on the server.
- **Descriptions show links, pictures and code correctly ([#191](https://github.com/RrrrobertB1992/LayerLoft/pull/191)):** a link or picture address containing `&` was broken, and bold, headers and lists were applied inside code.
- **Smaller fixes ([#191](https://github.com/RrrrobertB1992/LayerLoft/pull/191)):** bulk update counts the models it really changed, a print logged with `successful: "false"` is saved as failed, a model list asks for at most 500 per page, and the archive-file viewer checks the file is inside the store like the downloads do.

### 4.6.14 (December 20, 2026): Sign-in and account checks: reset answer, single sign-on, odd values

- **The reset-password answer is the same for every address ([#190](https://github.com/RrrrobertB1992/LayerLoft/pull/190)):** asking for a reset used to answer differently for an address with an account (and failed when mail was not set up) than for one without, so it showed who has an account. It now always answers the same, and a mail that can't be sent is only logged.
- **Single sign-on checks the answer ([#190](https://github.com/RrrrobertB1992/LayerLoft/pull/190)):** the sign-in answer must carry the nonce LayerLoft sent, and an email address the identity provider says it has not verified no longer links to an existing account.
- **Wrong kinds of values are refused ([#190](https://github.com/RrrrobertB1992/LayerLoft/pull/190)):** a registration or profile change with a username, email or password that is not text answers 400 instead of a server error.

### 4.6.13 (December 20, 2026): Fixes found in a bug review: private models, the login secret, collection downloads

- **A model you can't open can't be put in your collection:** adding a model that is only in someone else's private collection to your own collection (from the collection or from the model page) used to make it open to you, or to everyone in a public collection. The model must now be one you may open.
- **The login secret stays out of Settings:** an Admin could read the secret that signs logins from the Settings data and use it to sign in as the Owner. It is no longer sent or saved through Settings. Logins and API keys keep working.
- **A collection with a non-Latin name downloads:** downloading the ZIP of a collection named, for example, モデル failed with an error.

### 4.6.12 (December 19, 2026): Model page and 3D viewer fit a phone

- **Model page and 3D viewer fit a phone ([#183](https://github.com/RrrrobertB1992/LayerLoft/pull/183), part of [#175](https://github.com/RrrrobertB1992/LayerLoft/issues/175)):** on a phone, the path at the top of a model page (Library / category / model) wraps whole parts instead of squeezing each into a narrow column, and the empty space of about 260 px between the badges and the **Download**, **Share** and **Edit** buttons is gone (it was there on any screen below 1024 px). In the 3D Studio the size label is on one line, **Spin**, **Cover** and **Upright** show as icons only, and the view buttons, colors and **Grid** under the model wrap onto two rows instead of running off the right edge. **Full screen** now covers the top bar and the sidebar: before, while the pointer was on the viewer (always, on a computer) they stayed on top of it.

### 4.6.11 (December 19, 2026): Settings fit a phone

- **Settings fit a phone ([#182](https://github.com/RrrrobertB1992/LayerLoft/pull/182), part of [#175](https://github.com/RrrrobertB1992/LayerLoft/issues/175)):** on a phone, switch titles (such as **List Files Inside ZIP Archives** or **Save Backups on a Schedule**) and category, tag, material and printer names wrap instead of being cut off with "...". The save bar on **User Interface**, **System & Storage** and **Security** is one slim row with **Discard** and **Save** (about 50 px tall instead of 130 px with three-line buttons); screen readers still hear the full names. The store and data folder lines on **System & Storage** and **Backup & Data Protection** break at spaces and slashes, not in the middle of words ("3 m odels"), and go under their label when there's no room. The theme dropdown on User Interface stays inside its box, the **Issuer Discovery URL** box on Security gets a line of its own above **Test Discovery** when needed, and on **AI** each provider's arrows and **On** box stay beside its name (the drag handle is hidden on a phone, where dragging doesn't work; the arrows change the order). Boxes laid out in columns throughout the app (on Settings tabs, in the AI suggestions and elsewhere) are never wider than the space they're in.

### 4.6.10 (December 19, 2026): Models page and buttons fit a phone

- **Models page and buttons fit a phone ([#181](https://github.com/RrrrobertB1992/LayerLoft/pull/181), part of [#175](https://github.com/RrrrobertB1992/LayerLoft/issues/175)):** on a phone the top bar no longer shows **Ctrl K** (there is no keyboard shortcut there), so the search box gets the room, and **New Model** stays on one line. On the **Models** page the filter dropdowns are two to a row and **Select All**, **Import Folder** and **Check Library** share rows, so the first model shows on the first screen instead of after about 750 px of filters. On a touch screen a model card's tick box and its Preview, Add to collection and Download buttons are always shown, because there's no mouse to rest on the card; before, a tap on the card opened the model, so models couldn't be ticked on a phone. **Add Models to Collection** gives each name the width of the row (they were one word per line), and the small buttons (**Write** and **Preview** in the model dialogs, the sidebar's **+ New Collection**, the footer's **What's New** and **GitHub**) are big enough to tap.

### 4.6.9 (December 18, 2026): Pages fit a phone screen

- **Pages fit a phone screen ([#179](https://github.com/RrrrobertB1992/LayerLoft/pull/179), part of [#175](https://github.com/RrrrobertB1992/LayerLoft/issues/175)):** on a phone, Chrome shrinks the whole page when anything on it is wider than the screen, so all the text got small. The **Dashboard** did this because its Recent Models, Recent Prints and Material Usage panels stayed side by side; they are now one under another below 768 px, and the four numbers at the top are two by two on a phone instead of four rows. The **Models** page did it as soon as there were more models than fit on one page, because the page buttons under the grid (Prev, the page numbers, Next) were one row wider than the phone; they now wrap. It also shrank when a category or tag had a long name, because the column of filter dropdowns took the width of the widest one; they now fit the screen. The **Folders view** did it too: its row with the folder path, **+ New Category**, the count and the filter box now wraps, and the folder tree sits above the folders instead of squeezing them into a sliver. The **selection bar** you get after ticking models or folders now spans the screen and wraps its buttons, where it was a centred row cut off on both sides (Delete and Clear were out of reach), and it says "1 item selected" instead of "1 items selected". **Messages** in the corner stay on the screen and wrap a long text, and the **My Profile** tabs fit.

### 4.6.8 (December 18, 2026): AGENTS.md: one update.sh command for a change split over several PRs

- **AGENTS.md: one update.sh command for a change split over several PRs ([#188](https://github.com/RrrrobertB1992/LayerLoft/pull/188)):** when one change is split over several pull requests that are tested together, the owner gets one command with every pull request number on one line, such as `./update.sh 179 181 182 183 --start`, in the order they should be merged.

### 4.6.7 (December 18, 2026): File cards in a model's folder show their picture again

- **File cards in a model's folder show their picture again ([#187](https://github.com/RrrrobertB1992/LayerLoft/pull/187)):** in the Folders view, opening a model's folder showed a broken picture on its 3MF or G-code file, on phone and desktop alike. The card looked for the picture next to the file instead of in the model's own picture folder in the store, so it asked for an address that doesn't exist. It now shows the same picture as the model's folder card (issue [#185](https://github.com/RrrrobertB1992/LayerLoft/issues/185)).

### 4.6.6 (December 18, 2026): update.sh loads several pull requests at once

- **update.sh loads several pull requests at once ([#185](https://github.com/RrrrobertB1992/LayerLoft/pull/186)):** `./update.sh 25 27 31` merges each pull request on top of the latest main, in the order given, on a local branch named after the numbers (`prs-25-27-31`), so they can be tried together. If two of them change the same lines, nothing is changed and the script says which pull requests clash and in which files. The version number and the notes in `CHANGELOG.md` and `README.md`, which every pull request changes, are combined by themselves. Loading one pull request (`./update.sh 25`) works as before.

### 4.6.5 (December 18, 2026): The Folder Explorer landing page opens the Folders view

- **The Folder Explorer landing page opens the Folders view ([#184](https://github.com/RrrrobertB1992/LayerLoft/pull/184)):** with **Default Landing Page** set to **Folder Explorer** in **Settings > User Interface**, opening LayerLoft went to an address with no page behind it, so it showed the Dashboard. It now opens the Models page in the Folders view.

### 4.6.4 (December 18, 2026): Closing the Full Screen 3D preview keeps the file dialog's viewer

- **Closing the Full Screen 3D preview keeps the file dialog's viewer ([#180](https://github.com/RrrrobertB1992/LayerLoft/pull/180), fixes [#178](https://github.com/RrrrobertB1992/LayerLoft/issues/178)):** in the Folders view, a 3D file's dialog has a viewer and a **Full Screen** button. Closing the full screen preview stopped every 3D viewer, so the one in the dialog under it froze and no longer turned or zoomed. Now only the full screen preview's own viewer stops. Closing the file dialog stops its viewer too, where before it kept drawing, hidden, in the background.

### 4.6.3 (December 18, 2026): A model page that loads late no longer covers the next page, and two flaky browser tests fixed

- **A model page that loads late no longer covers the page opened after it ([#177](https://github.com/RrrrobertB1992/LayerLoft/pull/177), fixes [#142](https://github.com/RrrrobertB1992/LayerLoft/issues/142)):** when you left a model page while it was still loading (for example right after saving an Edit), it finished anyway and drew itself over the next page, so the Models page showed the model again with none of its own buttons. A model page, the Collections page, a collection's page and a shared model's page now draw nothing once another page is open. This was the browser test that sometimes waited a whole minute for the Folders View button.
- **The 3D viewer stops when you leave a model page (same PR):** it kept drawing the model in the background for as long as the tab was open, using the computer's or phone's graphics for nothing. It now stops and frees its graphics memory as soon as its page or dialog is gone. A model page you left before its viewer started no longer saves a card picture, and the Models page no longer draws and saves the same card picture twice when its cards are drawn again while the pictures are still being made.
- **Settings browser test steadied (same PR, fixes [#156](https://github.com/RrrrobertB1992/LayerLoft/issues/156)):** LayerLoft scrolls smoothly, so the test that scrolled to the bottom of Backup & Data Protection sometimes read the page's place before it had moved. The tests now scroll at once and check again until the page has moved.
- **PRs get labels (same PR):** AGENTS.md now says every pull request gets a `bug` or `enhancement` label and its `area: ...` label, like issues.

### 4.6.2 (December 18, 2026): Logins that work no longer count toward the login limit

- **Logins that work no longer count toward the login limit ([#174](https://github.com/RrrrobertB1992/LayerLoft/pull/174), fixes [#173](https://github.com/RrrrobertB1992/LayerLoft/issues/173)):** logging in is limited to 5 tries in 15 minutes from one address, and logins that worked counted too, so signing in a sixth time (from the phone and the computer behind the same router, or logging out and in again) was turned away with "Too many login attempts". Now only refused logins count (a wrong user name or password), so you can log in as often as you like, and the 6th wrong password in 15 minutes still locks the address. A good login doesn't wipe the wrong ones before it, so one working account can't be used to keep guessing at another.
- **Blocked IP Addresses list and Unblock fixed (same PR):** in Settings > Security, a locked address only showed up after it had been turned away 3 more times, and **Unblock** only took it off the list, so it stayed locked until the 15 minutes were up. Now the address shows as soon as it is locked, with its number of refused logins and when the lock ends, and Unblock lets it log in again straight away.

### 4.6.1 (December 18, 2026): Categories: a clearer color picker

- **Categories: a clearer color picker ([#167](https://github.com/RrrrobertB1992/LayerLoft/pull/167)):** a category's color is now chosen in LayerLoft's own picker instead of the browser's. It shows 18 preset colors; the chosen one gets a ring around it and a check mark that is dark or light to stand out on that color (before, the white check mark blended into most colors). A **Custom color** button above the presets swaps them for **Hue**, **Saturation** and **Lightness** sliders and a **Hex code** box, set to the color that was chosen; the button then reads **Preset colors** to go back. The top of the picker shows the chosen color with its name and code. A category whose color isn't a preset opens with Custom color already showing. In the **Add** box, the color button opens the same picker under the box. It works with the keyboard (arrow keys move along the presets) and on a phone, in every theme.

### 4.6.0 (December 18, 2026): Add, change and delete roles in Settings

- **Add, change and delete roles in Settings ([#172](https://github.com/RrrrobertB1992/LayerLoft/pull/172)):** **Settings > Users & Roles** has a new **Roles** panel for the Owner. **Add role** opens a pop-up with a name, a description and a checkbox for each of the 16 permissions, grouped by Models, Collections, Printers, Library and Settings. **Edit** changes what a role may do, and the change counts at once for every account with it. **Delete** asks first and says how many accounts have the role; those accounts become Viewers. The Owner role is locked. Admin, Uploader and Viewer can have their permissions and description changed, and **Put back as it came** undoes that, but they can't be renamed or deleted, because new accounts start as Uploaders and accounts of a deleted role become Viewers. Each account's role dropdown lists the added roles too, and the sidebar shows a role's own name. Someone who can manage accounts but isn't the Owner can only give a role that has nothing their own lacks, can't change an account whose role can do more than theirs, and can't change their own role. New routes: `GET /api/roles` (any signed-in account), and `POST /api/roles`, `PUT /api/roles/:id`, `POST /api/roles/:id/reset` and `DELETE /api/roles/:id` (Owner only).

### 4.5.5 (December 18, 2026): Named permissions behind every role check

- **Named permissions behind every role check ([#171](https://github.com/RrrrobertB1992/LayerLoft/pull/171)):** LayerLoft used to decide what an account may do by asking "is this an Admin?" or "is this a Viewer?" in dozens of places. Now each of those places asks for one named permission, such as **Upload models**, **Delete any model**, **Manage categories, tags and materials**, **Read the logs** or **Manage users**, and one table in `server/utils/roles.js` says which role has which of the 16 permissions. The page gets the same list with your account, so it shows only the buttons you can use. Owner, Admin, Uploader and Viewer can do exactly what they could before, and the Owner always has every permission. Settings shows each account only the tabs its role may open. Showing saved keys and **Reset LayerLoft to stock** stay Owner-only. This is the groundwork for editing roles in Settings > Users & Roles.

### 4.5.4 (December 18, 2026): Security no longer says unsaved changes when nothing changed

- **Security no longer says unsaved changes when nothing changed ([#170](https://github.com/RrrrobertB1992/LayerLoft/pull/170)):** opening **Settings > Security** could show **You have unsaved changes** right away. A browser's password manager can take the single sign-on **Client ID** and **Client Secret** boxes for a login and fill in your LayerLoft username and password, which also means a Save could store your password as the sign-on secret. These boxes, and the SMTP username and password, now tell the browser not to fill them, and anything a browser fills in by itself on User Interface, System & Storage or Security goes back to what is saved.

### 4.5.3 (December 18, 2026): Owner role in place of Master Admin

- **Owner role in place of Master Admin ([#169](https://github.com/RrrrobertB1992/LayerLoft/pull/169)):** the first account is now the **Owner**, a role of its own instead of an Admin with a "Master Admin" badge. The Owner can do everything with no limits, including showing saved keys and **Reset LayerLoft to stock**; it can't be deleted, its role can't be changed, and nobody else can be made the Owner. **Admin** stays as it was: everything except what only the Owner can do. On the first start after updating, the existing first account becomes the Owner by itself, so nothing needs doing. **Settings > Users & Roles** shows the Owner first with an **Owner** badge, the role guide explains it, and the sidebar under your name says Owner. The first account made on a new install, also through single sign-on, is the Owner, and a single sign-on group can't change it.

### 4.5.2 (December 18, 2026): One save style on User Interface, System and Security

- **One save style on User Interface, System and Security ([#166](https://github.com/RrrrobertB1992/LayerLoft/pull/166)):** in **Settings > User Interface**, **System & Storage** and **Security**, some switches saved the moment you flipped them while the text boxes next to them waited for a Save button at the end of a long page. Now nothing on these three tabs saves until you press **Save**. A save bar stays at the bottom of the window, says when you have unsaved changes, and has **Discard changes** next to Save. Theme, accent color and grid density show right away as a preview and only stick when you save; Discard puts your look back. Leaving the tab, the page or the browser with unsaved changes asks first. The saved message names the tab (before, Security said "System settings saved"). If a save fails, your changes stay on the form so you can try again. System & Storage no longer shows a fixed "MCP Protocol Server Active" box that didn't check anything; it points to the **Backup & Data Protection** and **MCP Server** tabs instead.

### 4.5.1 (December 18, 2026): Users & Roles: rows, Invite pop-up and invite links

- **Users & Roles: rows, Invite pop-up and invite links ([#165](https://github.com/RrrrobertB1992/LayerLoft/pull/165)):** **Settings > Users & Roles** now lists accounts in the same row style as 3D Printers: a letter badge, the username, the email, a role dropdown and Delete. The Master Admin comes first and shows its role as a fixed Admin, your own account is marked **You**, and neither has a Delete button any more (the server already refused both). A short guide at the top says what Admin, Uploader and Viewer may do. **Invite** is now a button that opens a pop-up. Before, an invite with no email set up still said "Invitation sent successfully" though nothing went out and the link was never shown. Now, when no email can go out, the pop-up shows the invite link with a **Copy** button so you can send it yourself, and says why the email didn't go. An address that already has an account, in any capitals, or that isn't an email address, is refused. Changing your own role away from Admin asks first, since you lose Settings at once. Role changes and deletes say which account changed and only redraw the list.

### 4.5.0 (December 18, 2026): Categories, Tags and Materials: rename and edit in place

- **Categories, Tags and Materials: rename and edit in place ([#164](https://github.com/RrrrobertB1992/LayerLoft/pull/164)):** each row in **Settings > Categories**, **Tags** and **Materials** now has an **Edit** button that opens a small window to rename it, and for a category to change its color. Models keep their tags and category under the new name, and the model info files in the store follow. Each row says how many models use it (for materials, how many logged prints), the tab header shows the count, and a long list gets a **Find** box. Adding with Enter or the **Add** button keeps your place and the cursor in the box, so you can add several in a row, and a name that's already taken says so, also when only its capital letters differ (before, "PLA" and "pla" could both be added). Deleting asks first and says how many models it touches; the models themselves stay. Materials that come with LayerLoft are marked **Built in** and can't be renamed or deleted. The Add box says "New category name" instead of "Add new categorie..." (fixes [#148](https://github.com/RrrrobertB1992/LayerLoft/issues/148)).

### 4.4.9 (December 18, 2026): Settings menu stays in view on long tabs

- **Settings menu stays in view on long tabs ([#163](https://github.com/RrrrobertB1992/LayerLoft/pull/163)):** on a computer, the Settings menu was taller than the window, so on a long tab such as **User Interface** you had to scroll to the end of that tab to reach the lower menu items like **Security**. The menu now stays in view while the tab scrolls, and when it doesn't fit in the window it scrolls on its own. Opening a tab near the end of the menu, for example after a reload, scrolls the menu to show that tab. The phone dropdown is unchanged.

### 4.4.8 (December 18, 2026): Show saved API keys to the master admin

- **Show saved API keys to the master admin ([#162](https://github.com/RrrrobertB1992/LayerLoft/pull/162)):** every saved key in Settings now has a **Show** button for the master admin (the first account), and no one else. It asks for the master admin's password, and only then shows the saved key with **Copy** and **Hide** buttons. It covers the AI keys (**Settings > AI**), the Thingiverse App Token (**Settings > Model Sites**), each printer's Moonraker API key (**Settings > 3D Printers**, in the printer's Edit window), the SMTP password (**Settings > SMTP & Mail**) and the single sign-on client secret (**Settings > Security**). A wrong password shows nothing, 10 wrong passwords in 15 minutes pause the button, and the log notes who showed which key but never the key itself. Printer API keys are no longer sent to the browser at all: before this, any admin could read them in the page's data. Other admins still see only that a key is saved, as before. MCP API keys are not saved by LayerLoft, so they can't be shown again.

### 4.4.7 (December 18, 2026): Settings menu grouped, with a dropdown on phones

- **Settings menu grouped, with a dropdown on phones ([#161](https://github.com/RrrrobertB1992/LayerLoft/pull/161)):** the Settings menu now sorts its 15 tabs into six groups with a small heading each: **Library** (Categories, Tags, Materials), **Appearance** (User Interface), **Connections** (3D Printers, AI, Model Sites, MCP Server, SMTP & Mail), **Storage & Data** (System & Storage, Backup & Data Protection, Maintenance & Logs), **Accounts & Security** (Users & Roles, Security) and **About**. SMTP & Mail moved out of the hardware part of the menu, and the MCP tab is called **MCP Server** in the menu. On a phone or a narrow window the long menu is replaced by one **Settings section** dropdown with the same groups, so the open tab starts right under it instead of below 15 buttons. Every tab and its settings stay the same.

### 4.4.6 (December 18, 2026): Settings: clearer errors on tabs and switches

- **Settings: clearer errors on tabs and switches ([#160](https://github.com/RrrrobertB1992/LayerLoft/pull/160)):** a Settings tab that can't load its settings, for example because LayerLoft stopped or the login ran out, now says so with the reason and a **Try again** button, instead of showing the grey loading box forever ([#158](https://github.com/RrrrobertB1992/LayerLoft/issues/158)). A switch that saves as soon as it is flipped (the feature switches on **User Interface**, **Security**, **System & Storage**, **3D Printers** and **AI**) goes back to the saved position when the save fails, so it never shows the opposite of what is saved ([#159](https://github.com/RrrrobertB1992/LayerLoft/issues/159)).

### 4.4.5 (December 18, 2026): Printer presets brought up to date

- **Printer presets brought up to date ([#157](https://github.com/RrrrobertB1992/LayerLoft/pull/157)):** the **Fill in from a common printer** list on the printer form now groups printers by maker and adds current models: Bambu Lab P2S, H2D and H2S, Prusa MK4S, Core One L and XL, Creality Ender-3 V3 SE and K2 Plus, Elegoo Centauri Carbon, Anycubic Kobra S1, and Flashforge Adventurer 5M, Adventurer 5M Pro, AD5X, Creator 5 and Creator 5 Pro. Every size comes from the maker's own spec page. Older models such as the Bambu Lab X1C and P1S, Prusa MK4 and the original Ender 3 stay in the list, since people still own them. Saved printers don't change.

### 4.4.4 (December 18, 2026): 3D Printers settings rebuilt

- **3D Printers settings rebuilt ([#155](https://github.com/RrrrobertB1992/LayerLoft/pull/155)):** **Settings > 3D Printers** now looks and works like the other settings tabs. It has one heading with an **Add printer** button beside it, and a list of printers where each row shows a dot for whether the printer is connected, its address, short labels for its bed size, temperature choice and API key, and **Edit** and **Delete** buttons of the same size. **Add printer** and **Edit** open the form in a pop-up with three groups (Printer, Bed size, Network connection), Cancel and Save at the bottom right like other forms, and a **Test connection** button that tries the Moonraker address from your browser and says how many nozzles Klipper reports, without saving anything. The temperature, API key and Test fields only show once there is an address. Saving or deleting changes only the list, instead of redrawing the whole Settings page. The on/off switch for printers moved here from **User Interface**, as **Use 3D printers**, and no longer says OctoPrint, which LayerLoft doesn't support yet ([#149](https://github.com/RrrrobertB1992/LayerLoft/issues/149)); when it is off, the tab says so. Saved printers and every option stay as they were.

### 4.4.3 (December 17, 2026): One sidebar temperature choice per printer

- **One sidebar temperature choice per printer ([#147](https://github.com/RrrrobertB1992/LayerLoft/pull/147)):** the two checkboxes from 4.4.2 could both be ticked at once, so they are now one choice on the printer's form, **Temperatures in the sidebar**: **First nozzle and the bed** (the default, as before), **Every nozzle and the bed**, or **Hidden**. Printers saved by 4.4.2 are moved to it by themselves when LayerLoft starts, when the printers are saved, and after a backup is restored: every nozzle stays every nozzle, and a printer with both boxes ticked becomes Hidden. Nothing else about the printer changes. The setting is saved as `sidebar_temps` (`first`, `all` or `hidden`); 4.4.2 doesn't know it, so it would show such a printer's first nozzle again.

### 4.4.2 (December 16, 2026): Printer temperature switches

- **Printer temperature switches ([#146](https://github.com/RrrrobertB1992/LayerLoft/pull/146)):** each printer's form in **Settings > 3D Printers** has two new switches for the sidebar. **Show every nozzle's temperature** asks the printer (through Moonraker) which nozzle heaters it has and shows each one, numbered N1, N2 and so on, before the bed, for printers with more than one toolhead such as the Snapmaker U1; before, only the first nozzle showed. **Hide the temperatures** leaves only the printer's name and its connection dot. Both are off for new printers and for printers saved before, so the sidebar looks as it did ("N: 26°C B: 24°C"). The printer list says when a printer shows all nozzles or hides its temperatures. The sidebar also keeps a printer's temperatures when it is drawn again, instead of showing --°C until the printer sends a change.

### 4.4.1 (December 16, 2026): Reset LayerLoft to stock

- **Reset LayerLoft to stock ([#145](https://github.com/RrrrobertB1992/LayerLoft/pull/145)):** the master admin (the first account) has a **Reset LayerLoft…** button at the bottom of **Settings > Backup & Data Protection**. After typing `RESET` and their password, it takes LayerLoft back to a new install: every model in the store, the pictures in `data/uploads`, the Thingiverse settings and everything in the database go (other accounts, categories, tags, materials you added, collections, print history, logs and settings), and the database starts over as a new file, so nothing of the old library is left in it and new IDs start at 1 again. The master admin keeps their username and password and logs in again; every login and API key made before stops working (the master admin's own keep working only when `JWT_SECRET` is set in the environment). Kept: the folders you imported from and an old `LIBRARY_PATH` (only read, as always), your sorting rules, and LayerLoft's saved backups unless **Also delete LayerLoft's own backups** is ticked, which also deletes the database's `.bak` safety copies but no other file in the backups folder. Only the master admin sees the button, and LayerLoft itself refuses anyone else, a wrong password or a missing `RESET`, and waits while a folder import, store check or backup is running. Restoring a database backup no longer adds a second 30-second save timer.

### 4.4.0 (December 16, 2026): Theme colors in one place

- **Theme colors in one place ([#144](https://github.com/RrrrobertB1992/LayerLoft/pull/144)):** the colors that the page's scripts and the stylesheet's own rules typed in (about 230 of them) now come from named colors in `public/css/style.css`, so each theme (Glass, Industrial, Light) sets every color in its own block, and a new theme is one more block there. Glass and Industrial look as before. In Light, a few things that stayed light-on-light are now readable: the selected file-type filter, the G-code and 3D viewer controls, link hover color, file-type badges and status text. Some colors stay the same in every theme on purpose: the 3D scene and model colors, the accent color choices, the logo and its glow, the Ko-fi button and the colors people give their categories and tags. `npm test` now fails if a typed color or an undefined color name comes back, and a browser test checks the library, a model's page and Settings in all three themes.

### 4.3.16 (December 16, 2026): Fix semver audit warning

- **No more audit warning on install ([#143](https://github.com/RrrrobertB1992/LayerLoft/pull/143)):** `npm install` reported "1 moderate severity vulnerability" for semver 7.8.0, a package that jsonwebtoken uses to check its own Node.js version ([GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), a slowdown when parsing version ranges). The lockfile now has semver 7.8.6, which fixes it, and `npm audit` finds nothing. Only `package-lock.json` changed; no other package moved and nothing in LayerLoft works differently.

### 4.3.15 (December 16, 2026): Settings tabs open at their top and keep their place

- **Settings tabs open at their top ([#141](https://github.com/RrrrobertB1992/LayerLoft/pull/141)):** **Configure MCP & View Guides →** and **Open Backup & Data Protection** on the **System & Storage** tab, and any tab picked from the Settings menu while the page is scrolled down, now open the tab at its top instead of keeping the old scroll position, which showed the MCP tab at its bottom (issue [#137](https://github.com/RrrrobertB1992/LayerLoft/issues/137)). Drawing the same tab again after a change on it, such as a new user role, keeps the page where it was.
- **The address names the Settings tab ([#141](https://github.com/RrrrobertB1992/LayerLoft/pull/141)):** picking a tab sets the address to `#/settings?tab=...`, so a reload or Back opens that tab again instead of **Categories** (issue [#138](https://github.com/RrrrobertB1992/LayerLoft/issues/138)).
- **A slow tab no longer covers the tab you picked ([#141](https://github.com/RrrrobertB1992/LayerLoft/pull/141)):** if a tab was still loading when you picked another one, the first could fill the page when it finished, under the other tab's name. Now only the tab picked last is shown (issue [#139](https://github.com/RrrrobertB1992/LayerLoft/issues/139)).
- **Settings on a phone ([#141](https://github.com/RrrrobertB1992/LayerLoft/pull/141)):** on a narrow screen the Settings menu now scrolls away with the page instead of staying stuck under the top bar, where the tab slid over it and hid its last buttons, and tapping a tab scrolls down to it (issue [#140](https://github.com/RrrrobertB1992/LayerLoft/issues/140)).

### 4.3.14 (December 16, 2026): Two flaky tests fixed at their cause

- **Store test ([#136](https://github.com/RrrrobertB1992/LayerLoft/pull/136)):** the test where a copy into the store fails blocked the store with a file named after the model's two-letter group folder. About once in 256 runs another test model (a ZIP whose contents change each run) already had a folder there, and the test stopped with `EISDIR`. It now puts the blocking file at the model's own folder inside its group, so it never meets another model (issue [#133](https://github.com/RrrrobertB1992/LayerLoft/issues/133)).
- **Browser tests no longer stall after a dialog opens ([#136](https://github.com/RrrrobertB1992/LayerLoft/pull/136)):** the test browser draws without a graphics card, and the blur behind a dialog sometimes froze the page for seconds right after the dialog opened, so the smart collection count seemed stuck at **Counting…** although LayerLoft had already shown the answer (issue [#134](https://github.com/RrrrobertB1992/LayerLoft/issues/134)). The browser tests now turn the background blur off; LayerLoft itself is unchanged. The smart collections test also closes the **Manage Collections** dialog with its × button, which is there even when the list is empty, so the test passes when run on its own.

### 4.3.13 (December 15, 2026): Add from link gets past Thingiverse's bot check

- **Add from link works again on public Thingiverse things ([#135](https://github.com/RrrrobertB1992/LayerLoft/pull/135)):** a bot check in front of Thingiverse's API turned away LayerLoft's requests, because they carried Node's own client name, and LayerLoft showed that as "it may be private, or only for people signed in to Thingiverse". Every request to Thingiverse (the API and the file downloads) now names LayerLoft. When the bot check still stops a request, the message says so and that it says nothing about the thing or the token; a real refusal from Thingiverse now quotes Thingiverse's own reason, and a turned-down App Token reminds you that it has to be the App Token, not the Client ID or the Client Secret.

### 4.3.12 (December 15, 2026): Bed check: which printers a model fits on

- **Bed check ([#131](https://github.com/RrrrobertB1992/LayerLoft/pull/131)):** a model's page has a **Printer Fit** panel that says, for each 3D file (STL, 3MF, OBJ, STEP, AMF, glTF and PLY), which of your printers it fits on, using the bed sizes from **Settings > 3D Printers**: it fits, it fits turned 90° on the bed, it's too tall or too big, or, for a 3MF whose whole plate is too big but whose largest object fits, "fits, but not all at once: print the objects in batches". A file is measured in the browser with the 3D viewer's own loaders the first time its page opens, after its up axis, and the size is saved with the file (database and meta.json); the file itself is never changed. Turning a file upright the other way measures it again. The Models page has a **Fits on** filter that lists the models whose 3D files all fit a printer, with a **Measure now** button for files not measured yet, and smart collections have a **Fits on printer** rule (issue [#59](https://github.com/RrrrobertB1992/LayerLoft/issues/59)).

### 4.3.11 (December 15, 2026): Backup & Data Protection tab, scheduled backups and info export

- **Backup & Data Protection tab ([#129](https://github.com/RrrrobertB1992/LayerLoft/pull/129)):** Settings has a new admin tab for backups (issue [#55](https://github.com/RrrrobertB1992/LayerLoft/issues/55)). **Download Backup** and **Restore Database** moved there from **System & Storage**, which now has a button that opens the new tab. A restore keeps the backup settings in use, so an old backup doesn't turn the schedule off. A restore of a file that isn't a ZIP now says so with a 400 answer instead of a server error.
- **Scheduled backups ([#129](https://github.com/RrrrobertB1992/LayerLoft/pull/129)):** an admin can turn on a backup every 6, 12 or 24 hours or every week, keep from 1 to 365 (7 by default) and pick the folder (`data/backups` by default; a full path, not inside the store or the uploads folder) (issue [#56](https://github.com/RrrrobertB1992/LayerLoft/issues/56)). Each backup is the same ZIP as **Download Backup**, with a `-info.json` info export beside it. Only LayerLoft's own oldest scheduled backups are deleted; other files in the folder are never touched. **Back Up Now** saves one at once, the tab shows the last backup and the last error, and each saved backup can be downloaded, restored or deleted from a list. Off until an admin turns it on.
- **Info export and import ([#129](https://github.com/RrrrobertB1992/LayerLoft/pull/129)):** **Export Info** downloads the categories, tags, materials, collections (with smart collection rules) and each model's category, tags, collections, description, print tips, creator, license, source link, custom fields and print history as a readable JSON file (issue [#54](https://github.com/RrrrobertB1992/LayerLoft/issues/54)). **Import Info** shows what would change first, then merges (adds only, and fills in only empty fields) or replaces the info of the models in the file. Prints are only ever added, model names and files are never changed, and a `layerloft-before-import-` backup of the database is saved before each import.

### 4.3.10 (December 15, 2026): Edit lock: only a model's owner or an admin can change it

- **Edit lock ([#127](https://github.com/RrrrobertB1992/LayerLoft/pull/127)):** only the account that added a model, and admins, can change it, everywhere. Before, an uploader could delete a model with no owner or its files, change its Upright setting, add a version under anyone's model, and change or clear the category of any model with the Folders view's Category request. Logging and deleting prints now follow the same rule as the model page. A model with no owner (its account was deleted) is admin-only, and admins can hand any model to another account with the new **Change Owner** button on its page (`PUT /api/models/:id/owner`), which also saves the owner to meta.json. The page, its 3D viewer and the model cards use the same rule as the server, so a button only shows when the change is allowed (issue [#48](https://github.com/RrrrobertB1992/LayerLoft/issues/48)).

### 4.3.9 (December 15, 2026): Fedora firewall step in the Tailscale guide

- **Fedora firewall step in the Tailscale guide ([#132](https://github.com/RrrrobertB1992/LayerLoft/pull/132)):** the README's [Phone and remote access](README.md#phone-and-remote-access) section has a new part for when the page doesn't load on the phone: type `http://` in full (Firefox can switch to `https://` and show `SSL_ERROR_RX_RECORD_TOO_LONG`), `tailscale ping` can work while the firewall still blocks web pages, and on Linux with firewalld, put the `tailscale0` interface in the home network's firewall zone (`FedoraWorkstation` on Fedora Workstation).

### 4.3.8 (December 15, 2026): Edit printers, bed size and printers without a connection

- **Edit printers, bed size and printers without a connection ([#128](https://github.com/RrrrobertB1992/LayerLoft/pull/128)):** each printer in **Settings > 3D Printers** has an **Edit** button that opens the same form filled in and keeps the printer's id; leaving the API key field empty keeps the saved key, and the sidebar widget reconnects after a save (issue [#57](https://github.com/RrrrobertB1992/LayerLoft/issues/57)). Printers get a bed size (width, depth and max height in mm) with presets for common printers, and the Moonraker URL is optional: a printer without one gets no sidebar widget and isn't offered in **Send to Printer** (issue [#58](https://github.com/RrrrobertB1992/LayerLoft/issues/58)). Deleting a printer removes its sidebar widget at once, a dropped printer connection no longer throws an error in the browser, and the sidebar widget can now reach the printers: the page's security policy blocked every printer's websocket before, so the widget never connected.

### 4.3.7 (December 15, 2026): AMF, glTF and PLY models, and STEP card pictures

- **AMF, glTF and PLY models, and STEP card pictures ([#130](https://github.com/RrrrobertB1992/LayerLoft/pull/130)):** AMF, GLB and glTF, and PLY files can be added as models, loose or inside a ZIP. They open in the 3D viewer at their real size in millimetres (a glTF is in metres and is converted), standing upright (glTF is Y-up; AMF and PLY are Z-up, and the **Upright** button still turns a file that is the other way round), with the colors and textures saved in them behind the **Original** swatch. A `.gltf` that keeps its mesh in a `.bin` file, or its textures in pictures, finds them by name among the model's files in the same folder or ZIP; a missing `.bin` gets a message naming it, and a missing texture leaves the model white. A PLY with no faces, such as a 3D scan, is drawn as points. Compressed glTF (Draco, KTX2 or meshopt) says it can't be shown yet, as decided in [#50](https://github.com/RrrrobertB1992/LayerLoft/issues/50). Model cards, collections and share links now draw grid pictures for these files and for STEP files, which only had one in the viewer before; with no preview file chosen, a card uses the first of STL, 3MF, OBJ, AMF, glTF, PLY and STEP. The upload and New Model file pickers, the format buttons on the Models page (AMF, glTF, PLY), smart collection rules and `ext:` searches (`ext:glb` finds glTF models) take the new types. The loaders are three.js r138's own `AMFLoader`, `GLTFLoader` and `PLYLoader`, so no package was added (issues [#49](https://github.com/RrrrobertB1992/LayerLoft/issues/49), [#50](https://github.com/RrrrobertB1992/LayerLoft/issues/50), [#51](https://github.com/RrrrobertB1992/LayerLoft/issues/51) and [#52](https://github.com/RrrrobertB1992/LayerLoft/issues/52)).

### 4.3.6 (December 15, 2026): Phone access with Tailscale in the README

- **Phone access with Tailscale ([#126](https://github.com/RrrrobertB1992/LayerLoft/pull/126)):** the README has a new [Phone and remote access](README.md#phone-and-remote-access) section on opening LayerLoft from a phone anywhere through Tailscale, with an address that stays the same when the computer's local IP changes: installing Tailscale on the computer and the phone, the MagicDNS name or `100.x` address to open, an optional HTTPS address with `tailscale serve`, a home screen shortcut, and how to keep LayerLoft off the open internet. It works the same with Node.js or Docker, and LayerLoft itself doesn't change. The Quick Start no longer says that no Docker image is published: one is published for each release (issue [#63](https://github.com/RrrrobertB1992/LayerLoft/issues/63)).

### 4.3.5 (December 15, 2026): Unraid template workflow removed

- **Unraid template workflow removed ([#125](https://github.com/RrrrobertB1992/LayerLoft/pull/125)):** the GitHub workflow that updated an Unraid template in a separate `unraid-templates` repository each time a release was published came from GyroidVault and pointed at an `unraid-templates` repository that isn't set up for LayerLoft, so it would fail on every release. It is removed; the Docker image is still built and published for each `v*` tag. Adding an Unraid template back is issue [#124](https://github.com/RrrrobertB1992/LayerLoft/issues/124).

### 4.3.4 (December 15, 2026): New hex nozzle logo

- **New logo ([#123](https://github.com/RrrrobertB1992/LayerLoft/pull/123)):** LayerLoft has its own logo, a hexagon with a printer nozzle printing an L, in place of the GyroidVault key. It shows in the menu, the browser tab, the home screen icon and the welcome windows, and "Loft" next to it in the menu now has the logo's teal to purple gradient. The logo's source is `public/img/logo-icon.svg`. The old GyroidVault pictures in `public/img` that nothing used yet (`logo.png`, `logo-light.png`, `logo-dark.png`, `logo-full-raw.png`, `logo-icon-128.png`, `logo-icon-256.png` and `favicon-32.png`) now hold the new logo too, each at the size its name says (`logo-icon-128.png` and `logo-icon-256.png` were 512 before). `favicon.ico` holds the sizes browsers use for a favicon: 16, 32 and 48 pixels.

### 4.3.3 (December 15, 2026): Private collections everywhere, viewer API keys and MCP edits saved

- **Private collections everywhere ([#119](https://github.com/RrrrobertB1992/LayerLoft/pull/119)):** the Dashboard's recent models and prints, the Folders view (its lists, counts, tree, search and a model's folder) and a model's files (downloads, the 3D viewer, 3MF info and Send to printer) now follow the same rule as the model page. A model that is only in private collections is for admins, the owners of those collections and the model's owner, and a model that is also in a public collection is for everyone. Before, the Dashboard and Folders showed such models to everyone, and downloads refused the model's own owner (issues [#110](https://github.com/RrrrobertB1992/LayerLoft/issues/110), [#111](https://github.com/RrrrobertB1992/LayerLoft/issues/111) and [#113](https://github.com/RrrrobertB1992/LayerLoft/issues/113)).
- **Viewer API keys and MCP edits ([#120](https://github.com/RrrrobertB1992/LayerLoft/pull/120)):** viewer accounts can make an API key again, so they can search and read through the MCP server; the key carries the viewer role and changes nothing ([#114](https://github.com/RrrrobertB1992/LayerLoft/issues/114)). Viewers can also change their own profile, which they couldn't before ([#117](https://github.com/RrrrobertB1992/LayerLoft/issues/117)). A change made with the MCP tool `update_model` is now saved to the model's meta.json too, so `npm run rebuild` keeps it ([#112](https://github.com/RrrrobertB1992/LayerLoft/issues/112)). A browser test meant for a new person is no longer logged in as the admin ([#115](https://github.com/RrrrobertB1992/LayerLoft/issues/115)).
- **Logins and API keys follow the account ([#121](https://github.com/RrrrobertB1992/LayerLoft/pull/121)):** a login or API key used to keep the role it was made with, and API keys never expire, so an admin's key stayed an admin key after the account was made a viewer, and keys and logins kept working after an account was deleted. Each request now uses the account's role as it is now, and a deleted account's logins and keys are refused at once (issue [#118](https://github.com/RrrrobertB1992/LayerLoft/issues/118)).

### 4.3.2 (December 15, 2026): Safer MCP server, private collections on the Models page and test ports

- **MCP server needs an account ([#107](https://github.com/RrrrobertB1992/LayerLoft/pull/107)):** the MCP server's HTTP endpoints (`/api/mcp`, `/api/mcp/sse` and `/api/mcp/messages`) answered anyone who could reach LayerLoft, listed private collections and the models only in them, and let `update_model` change any model without an account. They now need a LayerLoft API key (made under **Profile > API & Integrations**, sent as `Authorization: Bearer <key>`) or a logged-in browser, and every tool follows that account's rules, as the web pages do: private collections and their models only for their owner, the model's owner and admins, and `update_model` only for the model's owner or an admin (never a viewer). An API key stops working when its account is deleted. **Settings > MCP** says how to add the key. The stdio server (`scripts/mcp-server.js`) runs on the LayerLoft computer itself and opens the database file directly, so it still needs no key and has full access (issue [#103](https://github.com/RrrrobertB1992/LayerLoft/issues/103)).
- **Private collections on the Models page ([#108](https://github.com/RrrrobertB1992/LayerLoft/pull/108)):** the Models page and its search listed models that are only in someone else's private collection, which then refused to open ("Access denied to private model"), and each card named the private collections it was in. The list now has only the models you may open, with the same rule as opening one: a model only in private collections is for admins, the owner of one of those collections and the model's owner. Cards name only public collections and your own, and the models of someone else's private collection can't be listed by its id (issue [#104](https://github.com/RrrrobertB1992/LayerLoft/issues/104)).
- **Unit tests on free ports ([#109](https://github.com/RrrrobertB1992/LayerLoft/pull/109)):** `npm test` started its test servers on fixed ports, so two copies running at once (or another program on the same port) made many checks fail. Each test server now picks a free port, tries again if that port is taken in the meantime, and only counts itself as started when its own server says it is listening there. A new check starts two servers at once to prove it (issue [#105](https://github.com/RrrrobertB1992/LayerLoft/issues/105)).

### 4.3.1 (December 14, 2026): AI settings

- **AI settings ([#94](https://github.com/RrrrobertB1992/LayerLoft/pull/94)):** **Settings > AI** (admins only) now sets up the AI providers for tag suggestions: an API key field for Gemini, Groq and OpenRouter (saved on the server, shown only masked, and it can be replaced or removed), the Ollama address and the model each provider uses, the order they are tried in (drag to sort, or use the arrows) with an on/off switch for each, and a **Test** button for each provider plus **Try them in order**, which shows the one message saying why each provider failed. A note says that free online providers may use what is sent (pictures, names and descriptions) to train their models, while Ollama keeps everything on your computer. Keys never show up in the logs or meta.json (issue [#61](https://github.com/RrrrobertB1992/LayerLoft/issues/61)).

### 4.3.0 (December 14, 2026): Smart collections, AI tag suggestions and Thingiverse downloads

- **One release ([#92](https://github.com/RrrrobertB1992/LayerLoft/pull/92)):** the three new features below were built at the same time, so they go out together as one minor version.
- **Add from link ([#96](https://github.com/RrrrobertB1992/LayerLoft/pull/96)):** paste a Thingiverse link in the New Model dialog, and LayerLoft adds that model with its name, description, creator, license, tags, pictures and files, through Thingiverse's official API. It is off until an admin turns it on in Settings, Model Sites and pastes the App Token of a free app made at thingiverse.com/apps/create. The token stays on the server and is never shown again. File types LayerLoft doesn't take are skipped and named. Printables and MakerWorld links aren't supported yet.
- **Smart collections ([#97](https://github.com/RrrrobertB1992/LayerLoft/pull/97)):** a collection can now fill itself from rules, such as "tag contains benchy" or "added in the last 30 days", instead of models being added by hand. Its models are worked out each time it is opened, so new models that match show up by themselves. A search on the Models page can be saved as a smart collection. Your files are never changed, moved or deleted.
- **AI tag suggestions ([#93](https://github.com/RrrrobertB1992/LayerLoft/pull/93)):** a **Suggest tags** button on a model's page, and for several selected models, asks an AI to look at the model's picture, name and description and suggest tags (your existing tags first) and a category. The suggestions show as chips you accept or ignore; nothing is saved until you accept one. A new setting, **Suggest tags for new uploads** (off by default), has suggestions ready on a new model's page, never added by themselves. Only free providers: Ollama on your own computer, or the free tiers of Google Gemini, Groq and OpenRouter. Nothing is sent anywhere until an admin turns a provider on. The database gets a table for the suggestions (migration 8), so an older LayerLoft can't open it afterwards (issue [#60](https://github.com/RrrrobertB1992/LayerLoft/issues/60)).
- **Page fixes ([#100](https://github.com/RrrrobertB1992/LayerLoft/pull/100)):** the Dashboard no longer draws over the page you opened next when its numbers load slowly, and the New Model dialog no longer moves the cursor to the name box while you type a tag, which made Enter send the whole form (issues [#98](https://github.com/RrrrobertB1992/LayerLoft/issues/98) and [#99](https://github.com/RrrrobertB1992/LayerLoft/issues/99)).
- **Smart collections in the MCP server ([#102](https://github.com/RrrrobertB1992/LayerLoft/pull/102)):** the MCP server's `list_collections` and `get_collection` now count and list a smart collection's models from its rules, as a guest would see them, instead of showing it empty.
- **Browser tests ([#95](https://github.com/RrrrobertB1992/LayerLoft/pull/95)):** the browser tests' own test server now allows many more requests in 15 minutes. With the new features' tests the whole set came close to the normal limit of 1000, and a test then failed with "Too many requests". LayerLoft itself keeps the same limit.

### 4.2.14 (December 14, 2026): Rule for minor features released together

- **Version rule ([#92](https://github.com/RrrrobertB1992/LayerLoft/pull/92)):** several minor features that are worked on and finished together now raise the minor version once, as one release, instead of once each. A patch that ships in the same release raises only the patch number on top (4.3.0, then 4.3.1). AGENTS.md explains the release branch (`release/X.Y`) they are built on, and CI's version check compares PRs into a release branch with `main`. Nothing changes in LayerLoft itself.

### 4.2.13 (December 14, 2026): Names shown as plain text

- **Names shown as plain text ([#91](https://github.com/RrrrobertB1992/LayerLoft/pull/91)):** usernames, model, file, category, tag, collection and printer names, log messages and other text people type now always show as plain text. Before, a name with HTML in it (for example an account named `<img src=x onerror=...>`) was built into the page and could run code in the browser of anyone who opened Settings, the sidebar or a model page (issue [#90](https://github.com/RrrrobertB1992/LayerLoft/issues/90)).

### 4.2.12 (December 14, 2026): Folders view: tagging, admin-only buttons and sidebar categories

- **Tag Items ([#85](https://github.com/RrrrobertB1992/LayerLoft/pull/85)):** in the **Folders** view, **Tag Items** said it worked but added no tags, whether you ticked an existing tag or typed a new one. It now adds them, makes new tags as needed, and the new tags show in the tag filters straight away (issue [#80](https://github.com/RrrrobertB1992/LayerLoft/issues/80)).
- **Admin-only buttons ([#85](https://github.com/RrrrobertB1992/LayerLoft/pull/85)):** **+ New Category**, the select boxes on category folders and dragging cards onto categories now show only for admins, the only accounts the server lets use them. Before, uploaders and viewers saw them and got "Forbidden" (issue [#81](https://github.com/RrrrobertB1992/LayerLoft/issues/81)).
- **Sidebar categories ([#85](https://github.com/RrrrobertB1992/LayerLoft/pull/85)):** a category made or deleted in the **Folders** view now shows in, or leaves, the sidebar and the category filters straight away, without a page reload (issue [#82](https://github.com/RrrrobertB1992/LayerLoft/issues/82)).

### 4.2.11 (December 14, 2026): Collections: sidebar and picker fixes

- **New Collection from the sidebar ([#84](https://github.com/RrrrobertB1992/LayerLoft/pull/84)):** making a collection with the sidebar's **+** on another page, such as a model's page, replaced that page with the Collections list while the address still showed the old page. The page you're on now stays, and the new collection shows in the sidebar. The same goes for **Create Collection** in the **Manage Collections** window (issue [#77](https://github.com/RrrrobertB1992/LayerLoft/issues/77)).
- **Tick / untick all shown ([#84](https://github.com/RrrrobertB1992/LayerLoft/pull/84)):** in a collection's **+ Add Models** window, the button also ticked or unticked the models the search had hidden, so **Save** could add or take out models you didn't see. It now changes only the models shown (issue [#78](https://github.com/RrrrobertB1992/LayerLoft/issues/78)).
- **Sidebar counts ([#84](https://github.com/RrrrobertB1992/LayerLoft/pull/84)):** adding selected models to a collection with the Models page's **Collection** button now updates the model counts in the sidebar at once (issue [#79](https://github.com/RrrrobertB1992/LayerLoft/issues/79)).

### 4.2.10 (December 14, 2026): Clear Logs stays on its Settings tab

- **Clear Logs ([#83](https://github.com/RrrrobertB1992/LayerLoft/pull/83)):** **Clear Logs** in **Settings > Maintenance & Logs** switched to the **System & Storage** tab afterwards, so you didn't see the emptied list. It now stays on **Maintenance & Logs** (issue [#76](https://github.com/RrrrobertB1992/LayerLoft/issues/76)).

### 4.2.9 (December 14, 2026): Users & Roles list refreshes after a delete or role change

- **Users & Roles ([#75](https://github.com/RrrrobertB1992/LayerLoft/pull/75)):** after **Delete** on an account in **Settings > Users & Roles**, the account stayed in the list until you opened the tab again. It now leaves the list at once. When a role change fails, the dropdown goes back to the role the account still has, instead of showing a role it doesn't have (issue [#74](https://github.com/RrrrobertB1992/LayerLoft/issues/74)). The **Uploader** filter on the Models page also stops listing a deleted account.

### 4.2.8 (December 14, 2026): Steadier restore browser test

- **Browser tests ([#87](https://github.com/RrrrobertB1992/LayerLoft/pull/87)):** the restore test could fail now and then, because the model page it had just opened saved a card picture after the restore had removed that model. The test now leaves the model page first. Nothing changes in LayerLoft itself (issue [#86](https://github.com/RrrrobertB1992/LayerLoft/issues/86)).

### 4.2.7 (December 14, 2026): Logging in from an invite link no longer reopens Register

- **Login after registering ([#89](https://github.com/RrrrobertB1992/LayerLoft/pull/89)):** after registering with an invite link, logging in opened the **Register** window again, which stayed open on every page until closed. Logging in from an invite or password-reset link now goes to the dashboard (issue [#88](https://github.com/RrrrobertB1992/LayerLoft/issues/88)).

### 4.2.6 (December 14, 2026): Settings stays on the tab you're adding to

- **Settings tabs ([#73](https://github.com/RrrrobertB1992/LayerLoft/pull/73)):** adding or deleting a tag or material in **Settings** jumped back to the **Categories** tab, so the change didn't show until you opened the tab again. Adding or removing a printer did the same. Settings now stays on the tab you were on (issue [#71](https://github.com/RrrrobertB1992/LayerLoft/issues/71)).
- **Enter adds ([#73](https://github.com/RrrrobertB1992/LayerLoft/pull/73)):** pressing Enter in the **Add new ...** box for categories, tags and materials now adds the item, like the **Add** button. Before, Enter did nothing.

### 4.2.5 (December 14, 2026): New accounts show as Uploader

- **New accounts ([#72](https://github.com/RrrrobertB1992/LayerLoft/pull/72)):** an account made with an invite or open registration now gets the **Uploader** role, the same as an OIDC account. Before, it got the role `user`, which worked like Uploader but had no entry in the role list, so **Settings > Users & Roles** showed it as **Admin** (issue [#70](https://github.com/RrrrobertB1992/LayerLoft/issues/70)). Accounts made before keep `user` in the database, which still works like Uploader; the list and the sidebar now show them as **Uploader**, and picking a role for them in the list saves it as usual. No database change.

### 4.2.4 (December 14, 2026): Browser tests on every pull request

- **Browser tests ([#69](https://github.com/RrrrobertB1992/LayerLoft/pull/69)):** every pull request now also runs browser tests (`npm run test:e2e`, with Playwright). They start LayerLoft with an empty temporary data folder and click through it in a headless Chromium: making the admin account and logging in, adding STL, 3MF, OBJ with MTL and ZIP models, the 3D viewer and card pictures, tags, categories and custom fields, search, collections and their buttons, the Folders view, every Settings tab, the backup download, a viewer account, and both restore choices. Screenshots and traces of failed tests are kept with the CI run. See `tests/e2e/README.md`.
- **Test rule ([#69](https://github.com/RrrrobertB1992/LayerLoft/pull/69)):** AGENTS.md now asks every pull request that adds or changes a feature on a page to add or update a browser test for it. Every pull request runs the full browser test set, except one that changes only docs (`*.md` files), which skips it.

### 4.2.3 (December 14, 2026): File types are patches

- **Version rules ([#68](https://github.com/RrrrobertB1992/LayerLoft/pull/68)):** supporting another file type, such as AMF, GLB/glTF or PLY, is now listed in `AGENTS.md` as a patch, because it adds to the uploads, store, viewer and previews that already exist. It was listed as a minor before.

### 4.2.2 (December 13, 2026): Clearer version rules

- **Version rules ([#47](https://github.com/RrrrobertB1992/LayerLoft/pull/47)):** `AGENTS.md` now lists the cases that sit between two kinds of version change, with examples. Turning on a hidden or broken feature, a button for something the server already does, a fix that adds a choice to a feature, a fix that needs an automatic database migration that keeps all data, and getting back something that was lost are patches. Removing a setting anyone could use, or raising the lowest Node.js version, is a major. Released versions stay as they are.

### 4.2.1 (December 13, 2026): Custom fields on models

- **Custom fields ([#46](https://github.com/RrrrobertB1992/LayerLoft/pull/46)):** a model's custom fields (extra name and value pairs, like Designer or Scale, kept in its `meta.json`) had no buttons: the model form had no place for them, and saving the form erased any the model had. The form now has a **Custom Fields** part with each field, a button to remove it and **+ Add Field**, and the model page lists them under **Tags & Links**.

### 4.2.0 (December 13, 2026): Folders view works again

- **Folders button ([#45](https://github.com/RrrrobertB1992/LayerLoft/pull/45)):** the Models page has a **Folders** button next to **Grid** and **List**, so anyone can switch to the Folders view and back. Before, the only way in was the admin's **Default Library View Mode** setting. Each browser remembers its own pick; saving the default in Settings resets the admin's own pick to it. The **Folders View** switch under the module toggles now hides this button (before, it hid nothing).
- **Sorting in the Folders view ([#45](https://github.com/RrrrobertB1992/LayerLoft/pull/45)):** the sort menu did nothing there: choosing a sort drew the page again with the menu back on **Last Updated**, and only loose files were ever sorted, never the category and model folders. Every sort now works on the folders too: **Name**, **Last Updated**, **Date Created**, **Most Printed**, **Size (largest first)** and **Creator (A to Z)**. Each folder card shows its size.
- **Folders view text ([#45](https://github.com/RrrrobertB1992/LayerLoft/pull/45)):** the page is called **Models** like the grid, and its text and the Settings text no longer talk about folders on disk, which it hasn't shown since 3.0.0.

### 4.1.1 (December 13, 2026): Only a collection's owner can change its models

- **Collection permissions ([#44](https://github.com/RrrrobertB1992/LayerLoft/pull/44)):** any signed-in user could add models to, or take models out of, any collection, including another user's private one, through the API. Now only the collection's owner and admins can. **Manage Collections** on a model only lists collections you can change and leaves the model in everyone else's; before, saving it as a normal user took the model out of other people's collections, even private ones they couldn't see. **Add to Collection** and **Copy to Collection** only list your own collections too.

### 4.1.0 (December 13, 2026): Collection buttons: select, bulk delete, add, edit, remove and copy

- **Collections page ([#43](https://github.com/RrrrobertB1992/LayerLoft/pull/43)):** a search box and a sort menu (newest, name, most models). Each collection you own has a select box, and selected collections get a bar to make them public or private or delete them (the models in them stay). Cards show pictures of the models inside.
- **A collection's page ([#43](https://github.com/RrrrobertB1992/LayerLoft/pull/43)):** new **+ Add Models**, **Edit** and **Download ZIP** buttons, a search box, and the number of models, files and their size. Each model card has a button to take it out of the collection, and selected models can be taken out or copied to other collections together. Only the collection's owner and admins see the buttons that change it. The code for these was there from GyroidVault, but nothing showed the buttons, and two of the forms they open were missing.

### 4.0.1 (December 13, 2026): Upload file names and error messages

- **Accented file names ([#42](https://github.com/RrrrobertB1992/LayerLoft/pull/42)):** files whose names have letters like Ü, ë or Ø kept a garbled name after uploading (`Ünicode.stl` became `Ãnicode.stl`), because the upload reader took the browser's UTF-8 names for Latin-1. Uploads, Import Folder, slicer sends and Restore Database now read them as UTF-8. Files uploaded before keep their garbled name until you rename them.
- **Clear upload errors ([#42](https://github.com/RrrrobertB1992/LayerLoft/pull/42)):** a file type LayerLoft doesn't take (like `.exe`), a dangerous double extension, a file over the 500 MB limit or a request with broken JSON now answers with what went wrong (400, or 413 for the size), instead of "Internal server error".

### 4.0.0 (December 13, 2026): Package updates, Node.js 20 or newer

- **Node.js 20 or newer ([#41](https://github.com/RrrrobertB1992/LayerLoft/pull/41)):** LayerLoft now needs Node.js 20 or newer, because the updated `nodemailer` does. `start.sh` stops with a message on Node.js 18, and `package.json` lists the requirement under `engines`. If you run Node.js 18, install Node.js 20 or newer before updating. That's why this is a major version. A new test makes sure `start.sh`, `package.json` and the README always ask for at least the Node.js version every installed package needs.
- **Package updates ([#41](https://github.com/RrrrobertB1992/LayerLoft/pull/41)):** `npm audit` now reports no known vulnerabilities, down from 6 (1 critical, 4 high, 1 moderate). `multer` 1.x, which its authors no longer support, is now 2.5.0 (uploads and Restore Database). `adm-zip` is now 0.6.1 (ZIP files, 3MF files and backups), `nodemailer` 10.6.7 (password reset and invite emails), and `express` 4.22.3, which brings fixed versions of `body-parser`, `qs` and `proxy-addr`. `ip-address`, used by the login rate limit, is now 10.7.7. Nothing changes in how LayerLoft looks or works.

### 3.11.1 (December 13, 2026): 3MF files keep their size

- **3MF size ([#40](https://github.com/RrrrobertB1992/LayerLoft/pull/40)):** 3MF files saved by OrcaSlicer or Bambu Studio keep their mesh in a separate file inside the 3MF, under `3D/Objects/`. When such a file had no slicer colors for LayerLoft to read, the 3D viewer lost the scale and position the file gives it and showed the mesh at its original size, so a duck scaled to 45 mm showed 100 mm tall. The 3MF reader now follows those links, keeps each file's objects apart (two files can both have an object 1), and applies the scale. 3MF files saved in inches, centimetres or another unit now show at their real size in mm too.

### 3.11.0 (December 13, 2026): Two ways to restore a backup

- **Restore choice ([#39](https://github.com/RrrrobertB1992/LayerLoft/pull/39)):** **Restore Database** in **Settings → System & Storage** now asks how to restore. **Database only** works as before and leaves the store alone. **Database and store info** also writes each stored model's `meta.json` again from the restored database, so names, categories and tags match the backup and `npm run rebuild` can't bring back changes the restore rolled back. Models added after the backup are moved into the store's `.restored-away` folder, together with copies of the `meta.json` files that were replaced, so nothing is deleted. **Check Library** leaves that folder out. The restore API takes `mode` (`databaseOnly`, the default, or `databaseAndStore`).

### 3.10.3 (December 13, 2026): White lights in the 3D viewer

- **White lights ([#38](https://github.com/RrrrobertB1992/LayerLoft/pull/38)):** the 3D viewer and the grid previews now light models with white light, so they show their own colors. GyroidVault lit them with a cyan and a purple light over a blue-gray glow, which made white models look light blue and shifted painted, `.mtl` and vertex colors. The shine on models is now gray instead of blue-gray too. Grid pictures LayerLoft saved before this change keep the old tint until the model's picture is rendered again.

### 3.10.2 (December 13, 2026): Versioning follows SemVer 2.0.0

- **Version rules ([#37](https://github.com/RrrrobertB1992/LayerLoft/pull/37)):** the version rules in `AGENTS.md` now follow [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). They say what counts as LayerLoft's public API, and that changing a feature that already exists is a patch, while a new feature is minor and anything that breaks your setup is major. Nothing in the app changed.

### 3.10.1 (December 13, 2026): Shared page colors and the model count

- **Shared page and model count ([#36](https://github.com/RrrrobertB1992/LayerLoft/pull/36)):** the page behind a share link now shows an OBJ in the colors of its `.mtl` file and a file the way **Upright** turned it, like the model page does. On the Models page, the text beside the filters says "1 model" instead of "1 models" (so do collection cards, the collection names in the sidebar, the delete and move dialogs, the messages after a bulk change and the folder count while importing a folder), and the size next to it is the space the models found take (a ZIP counted once), not the whole library. Taking a model out of a collection with its **+** button on that collection's page now takes it off the page straight away.

### 3.10.0 (December 13, 2026): Creator and license fields

- **Creator and license ([#34](https://github.com/RrrrobertB1992/LayerLoft/pull/34)):** each model has a **Creator** and a **License** field, filled in under **Edit** and shown with the tags on the model page. They are kept in the model's `meta.json`, so `npm run rebuild` brings them back. Search finds them, `creator:` and `license:` search just those fields (`creator:` still finds the user who added a model too), and the sort menu has **Creator (A to Z)**, with models that have no creator last.

### 3.9.0 (December 13, 2026): Sort by size

- **Sort by size ([#33](https://github.com/RrrrobertB1992/LayerLoft/pull/33)):** the sort menu on the Models page has **Size (largest first)**, which puts the models whose files take the most space first. A ZIP counts once, not again for the files inside it. The Folders view sorts its files by size too.

### 3.8.0 (December 13, 2026): Painted 3MF colors

- **Painted 3MF colors ([#32](https://github.com/RrrrobertB1992/LayerLoft/pull/32)):** the 3D viewer and the grid previews now show the colors of OrcaSlicer, Bambu Studio and PrusaSlicer 3MF projects: each part in its filament's color, and the colors painted on with the slicer's paint tool. Modifiers, negative parts and support blockers or enforcers are left out because they aren't printed. A project in one filament shows in the viewer's color as before, and the 3MF is never changed.

### 3.7.0 (December 13, 2026): 3MF project pictures

- **3MF project pictures ([#31](https://github.com/RrrrobertB1992/LayerLoft/pull/31)):** the **3MF Project Info** panel now shows the pictures saved in a 3MF project, such as OrcaSlicer's and Bambu Studio's Model Pictures. The first five show as tiles, the rest behind a button, and a tile opens the full picture. Only PNG, JPEG and WebP pictures up to 4 MB are shown. Slicer plate previews and the designer's profile picture are left out, and the 3MF is never changed.

### 3.6.0 (December 13, 2026): 3MF project info

- **3MF project info ([#30](https://github.com/RrrrobertB1992/LayerLoft/pull/30)):** a model page now shows a **3MF Project Info** panel for each 3MF file, the way G-code details are shown: title, designer, license, copyright, created and modified dates, the program that saved it, and the description as plain text (links and pictures in it are never loaded). The 3MF file is only read, never changed.

### 3.5.0 (December 13, 2026): Models stand upright

- **Models stand upright ([#29](https://github.com/RrrrobertB1992/LayerLoft/pull/29)):** 3MF files no longer lie on their side in the grid preview and the 3D viewer: a 3MF is Z-up like an STL, and LayerLoft now stands it up the same way. OBJ files are read Y-up, the way most programs write them, instead of Z-up. A file that is still the wrong way up gets an **Upright** button in the 3D viewer, which turns it the other way and remembers that for the file (in the database and its `meta.json`; the file itself is not changed). A file's own Preview button in the Files list shows it the same way, with its Upright button. The size shown in the viewer is width × depth × height for every type. The database upgrade (migration 5) removes the grid's saved pictures of 3MF and OBJ models, so they are drawn again standing up; pictures a slicer saved in a 3MF and images of your own are kept. An older LayerLoft can't open the database afterwards.

### 3.4.0 (December 13, 2026): OBJ colors from .mtl files

- **OBJ colors ([#28](https://github.com/RrrrobertB1992/LayerLoft/pull/28)):** `.mtl` files are kept with a model: uploads and New Model take them, Import Folder brings them along with their OBJ, and a `.mtl` inside a ZIP is listed. The grid preview and the 3D viewer show an OBJ's colors from the `.mtl` it names with `mtllib`, or else from the `.mtl` with the same file name (`cube.obj` and `cube.mtl`), so files that were renamed or uploaded together in bulk still match. Import Folder names a loose model after its model file, not after a `.mtl` or picture whose name differs only in upper or lower case. Only the colors are used, not texture pictures. An OBJ without its `.mtl` still shows in the viewer color. A `.mtl` file alone is not a model.

### 3.3.0 (December 13, 2026): Cover pictures from inside ZIP files

- **Cover pictures from ZIP files ([#27](https://github.com/RrrrobertB1992/LayerLoft/pull/27)):** a model that comes as a ZIP and has no other picture gets a picture from inside the ZIP as its cover. A picture named `cover`, `thumbnail`, `thumb`, `preview` or `image` comes first, then the one nearest the top of the ZIP. A loose picture beside the ZIP still wins. The ZIP itself is only read and stays as it was. This works for new imports, uploads, files added to a model and **Copy into the store**; models already in the store keep the cover they have.

### 3.2.0 (December 13, 2026): Support link setting instead of GyroidVault's Ko-fi page

- **Support link ([#26](https://github.com/RrrrobertB1992/LayerLoft/pull/26)):** the sidebar card, the About page button and the What's New box pointed at GyroidVault's Ko-fi page. They now open the page set under **Settings → User Interface → Support Link**, which is empty to start with, so they stay hidden until you set one. Only addresses that start with `https://` or `http://` are accepted.

### 3.1.1 (December 13, 2026): Database Backup is named for what it holds

- **Database Backup ([#25](https://github.com/RrrrobertB1992/LayerLoft/pull/25)):** the Settings button "Database & Cover Image Backup" is now "Database Backup", and "Restore Database & Thumbnails" is "Restore Database". Cover images of models in the store live in the store with each model, so the `.zip` holds the database and only the pictures still in `data/uploads`. The texts on the page and in the README say so, and a restore says how many pictures it put back.

### 3.1.0 (December 13, 2026): No more empty GyroidVault categories

- **Default categories ([#24](https://github.com/RrrrobertB1992/LayerLoft/pull/24)):** GyroidVault's six starter categories (Functional, Decorative, Mechanical, Figurines, Tools, Other) are no longer made for a new library, since the sorting rules make the categories LayerLoft uses. A database upgrade (migration 4) removes the ones that are still empty and still have GyroidVault's colour. A starter category that holds models, or that you recoloured, is kept. The materials (PLA, PETG, ABS, ASA, TPU) are still made. A copy of the database is saved before the upgrade, and an older LayerLoft can't open the database afterwards.

### 3.0.2 (December 13, 2026): update.sh stops a running server before updating

- **update.sh ([#35](https://github.com/RrrrobertB1992/LayerLoft/pull/35)):** `./update.sh` now stops a LayerLoft server that is running from the same folder before it updates, so the old server no longer keeps holding the port. It stops the server gently (SIGTERM), so the database is saved first, and waits for it to finish. It finds the server through `layerloft.pid` in the data folder (`DATA_DIR`, from the environment or `.env`), or else through the port, and only stops a process that really is LayerLoft's server. With `--start` it starts LayerLoft again after the update.

### 3.0.1 (December 13, 2026): Small fixes: guest New Model, dialog title, import path, sidebar

- **New Model as a guest ([#23](https://github.com/RrrrobertB1992/LayerLoft/pull/23)):** when you aren't logged in, **New Model** opens the login dialog with "Log in to create a model.", and the New Model dialog opens after you log in. If the login runs out while the dialog is open, saving says so instead of failing quietly.
- **Dialog titles ([#23](https://github.com/RrrrobertB1992/LayerLoft/pull/23)):** a dialog's title no longer overlaps the form when you scroll a long dialog such as New Model.
- **Import Folder ([#23](https://github.com/RrrrobertB1992/LayerLoft/pull/23)):** the "Last import from" line shows the folder path as plain text, and leaves "from" out when there is no path.
- **Sidebar ([#23](https://github.com/RrrrobertB1992/LayerLoft/pull/23)):** new and deleted categories show up and go away in the sidebar without a page reload, including the ones automatic sorting adds, and the collections list updates when you log in or out and after deleting several collections at once.

### 3.0.0 (December 13, 2026): LayerLoft's own version numbers

3.0.0 is LayerLoft's first own version number. It covers everything listed below since the fork from GyroidVault 2.5.0. It is a major version because LayerLoft stores models differently and no longer scans a library folder.

- **Version numbers ([#22](https://github.com/RrrrobertB1992/LayerLoft/pull/22)):** LayerLoft now has its own version, which goes up with every pull request: patch for fixes, minor for new features, major when updating needs you to do something. The About page, the welcome window, the update check and the MCP server all show the number from `package.json`, instead of GyroidVault's 2.5.0 (or 2.3.1 for the MCP server). `npm run version:bump` raises it, and CI checks that every pull request did.
- **Fixes and OBJ files ([#17](https://github.com/RrrrobertB1992/LayerLoft/pull/17) to [#21](https://github.com/RrrrobertB1992/LayerLoft/pull/21)):** the Folders page checks the whole selection before a bulk delete, collection cards and ZIP or 3MF-in-ZIP models show previews, and OBJ files get grid previews and open in the 3D viewer.

### December 13, 2026: the store is the only library

- **No more library folder scan ([#16](https://github.com/RrrrobertB1992/LayerLoft/pull/16)):** the GyroidVault library folder scan and sync, the **Scan Library** button, their interval settings, `USE_LIBRARY_FOLDER` and the Folders page's moves, renames and deletes on disk are gone. LayerLoft only writes to its own store, uploads and database, and never changes, moves or deletes your own files. Models still in an old library folder are read from there until **Copy into the store** copies them.

### December 12, 2026: models in LayerLoft's own store

LayerLoft now keeps every model in its own store and sorts it automatically, instead of scanning a library folder the way GyroidVault did.

- **Hash store ([#7](https://github.com/RrrrobertB1992/LayerLoft/pull/7)):** each model lives in `data/store/<xx>/<sha256>/` with its files, thumbnails and a `meta.json`. A file already in the store is not copied twice.
- **Import from a folder or USB drive ([#8](https://github.com/RrrrobertB1992/LayerLoft/pull/8)):** **Import Folder** on the Models page copies models from any folder the server can read. The source is only read, never changed.
- **Automatic sorting ([#9](https://github.com/RrrrobertB1992/LayerLoft/pull/9)):** keyword rules in `data/sorting-rules.json` give each new model a category and tags. Models no rule matches go to `Unsorted`, and **Sort Unsorted models** sorts them again after the rules change.
- **Folders view for the store ([#10](https://github.com/RrrrobertB1992/LayerLoft/pull/10)):** the Folders page shows the store as LayerLoft Library, with one folder per category and one per model.
- **Rebuild the database ([#11](https://github.com/RrrrobertB1992/LayerLoft/pull/11)):** `npm run rebuild` restores the models in the database from their `meta.json` files.
- **Everything goes into the store ([#12](https://github.com/RrrrobertB1992/LayerLoft/pull/12)):** uploads and files sent from a slicer go into the store and are sorted. The old library folder is off unless `USE_LIBRARY_FOLDER=true`, and **Copy into the store** moves models a GyroidVault install found there into the store, without changing the originals.
- **Database upgrades ([#6](https://github.com/RrrrobertB1992/LayerLoft/pull/6)):** the database is upgraded by numbered migrations, with a `.bak` copy saved before each upgrade.

### Fork setup

- Renamed GyroidVault to LayerLoft ([#1](https://github.com/RrrrobertB1992/LayerLoft/pull/1)), and renamed the Docker compose file and Unraid workflow ([#3](https://github.com/RrrrobertB1992/LayerLoft/pull/3)).
- CI runs `npm test` on every pull request ([#2](https://github.com/RrrrobertB1992/LayerLoft/pull/2)).
- Added `start.sh` and `update.sh` ([#4](https://github.com/RrrrobertB1992/LayerLoft/pull/4)).
- Added `AGENTS.md` and `CLAUDE.md` with the rules for working on this repository ([#5](https://github.com/RrrrobertB1992/LayerLoft/pull/5)).

## GyroidVault (before the fork)

LayerLoft was forked from [GyroidVault](https://github.com/TeeCodeDev/GyroidVault) v2.5.0 by TeeCodeDev. These are GyroidVault's release notes for the versions before the fork, as they appeared in its README. The pull request numbers in them refer to the GyroidVault repository. Older releases are in GyroidVault's git history.

### v2.5.0

- 🛡️ **Unmounted Storage & Disk Sync Protection (PR #90):** Prevents database purging when library paths, network shares (NFS/SMB), or NAS arrays (Unraid/TrueNAS) are unmounted, inaccessible, or empty during sync. (Contributed by [@zampierilucas](https://github.com/zampierilucas))
- 🖥️ **Full-Height 3D Studio Canvas (PR #88):** Responsive `.viewer-fill` canvas scaling on desktop, 1440p, and 4K displays (`max(400px, calc(100vh - 424px))`), eliminating wasted space while preserving mobile usability. (Contributed by [@zampierilucas](https://github.com/zampierilucas))
- 🎯 **Intuitive 3D Orbit Controls (PR #89):** Auto-rotation immediately stops upon mouse drag, zoom, or pan interaction, preventing model angle drift. (Contributed by [@zampierilucas](https://github.com/zampierilucas))
- 🧪 **47 Automated Pre-Release Verification Tests:** Full end-to-end and static safety coverage across all core functionality, security headers, and regression guards.

### v2.4.0

- 🤖 **Native Model Context Protocol (MCP) Server:** Built-in zero-dependency MCP server operating over Server-Sent Events (`/api/mcp/sse`) and stdio (`npm run mcp`). AI assistants like Claude Desktop and Cursor can search models, inspect specs, retrieve slicer links, and manage model metadata directly. Includes a dedicated Settings configuration tab with 1-click client configs.
- 🎨 **3MF Multi-Color Studio & Parts Drawer:** Support for embedded multi-color filament paints and vertex colors in 3MF models. Features an 'Original 3MF Colors' palette swatch and an interactive Parts Drawer with individual mesh visibility toggles (`👁️`) for multi-body assemblies.
- 🏷️ **Smart Model Versions Hierarchy:** Automatic detection of newer iterations, an amber alert banner on older versions linking to the latest release, `LATEST`/`NEWER`/`OLDER` version badges, and model cards that navigate directly to the newest release.
- 💾 **1-Click Backup Restore (`POST /api/system/restore`):** Direct web-based restore from previously exported `.zip` archives, complete with SQLite database validation and automatic `.bak` safety backups.
- 📐 **Gallery Grid Density & Customizable Badges:** Choose between *Compact*, *Comfortable*, and *Large* grid densities in UI Settings, alongside granular toggles for format badges, file counts, and print status.
- ⚡ **Automatic 3D Thumbnail Snapshots:** Automatically generates canvas snapshots for models without cover images, plus a batch thumbnail scanner in Maintenance settings.
- ✍️ **Multi-line Print Tips:** Preserves linebreaks and formatted paragraphs in model print tips (`white-space: pre-wrap; word-break: break-word;`).
- ☀️ **Light Mode Polish:** High-contrast enhancements across Settings category lists, 3D Studio part dropdowns, and sidebar active navigation.

### v2.3.0

- 🎨 **Customizable UI & Themes:** Dedicated *User Interface* tab in Settings with 6 visual themes (Dark Glass, Slate, Midnight, Light, OLED High Contrast, Cyberpunk) and 6 vibrant accent colors with instant live switching.
- ⚙️ **Granular Module Toggles & Landing View:** Tailor your sidebar and workspace. Toggle categories, collections, tags, favorites, browse explorer, statistics, format pills, print history, or printers off if you don't use them. Choose your landing view (Models, Browse, Collections).
- 🔑 **OpenID Connect (OIDC) Single Sign-On (SSO):** Native SSO for Keycloak, Authentik, Authelia, and Okta with auto-provisioning and role mapping.
- 📂 **Library Scan Modes (Folder Mode vs. File Mode):** Choose between grouping subfolders into unified multi-part models (assemblies) or indexing standalone 3D files with automatic companion image/gcode pairing, plus native root-file grouping.
- 🌙 **Spin-Down Friendly Disk Sync (NAS / Unraid):** Fully configurable library disk sync interval, or set to 0 to completely disable periodic disk wakeups for sleeping hard drives.
- 🖨️ **Creality Print Slicer Integration:** 1-click slicing deep-link support (`crealityprint://`) alongside OrcaSlicer, Bambu Studio, Elegoo Slicer, and Cura.
- 💬 **Model & Folder Name Tooltips:** Hovering over truncated model or folder names now displays their full title instantly.
- 🛡️ **1-Click SQLite & Thumbnail Backup:** Instant single-click `.zip` archive download of your database and custom thumbnails for secure offsite backup.
