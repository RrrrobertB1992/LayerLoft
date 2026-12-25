# LayerLoft

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-purple.svg)](LICENSE)

**LayerLoft** is a self-hosted 3D model vault and slicing workspace for 3D printing. Organize your STL, 3MF, STEP, OBJ, AMF, glTF, PLY and G-Code files on your own hardware, inspect multi-part assemblies in a 3D studio, measure exact physical dimensions in millimeters, and send slices directly to your printers.

> **Based on GyroidVault.** LayerLoft is a modified fork of [GyroidVault](https://github.com/TeeCodeDev/GyroidVault) by TeeCodeDev, forked from v2.5.0 and licensed under the same AGPL-3.0 license. The original copyright notices are kept. Changes from upstream are listed in [CHANGELOG.md](CHANGELOG.md) and recorded in the git history. Most of the feature descriptions below are inherited from GyroidVault v2.5.0.

---

## What's New in LayerLoft

LayerLoft now keeps every model in its own store and sorts it for you, instead of scanning a library folder the way GyroidVault did.

- 💳 **Claude as a paid AI provider:** **Settings > AI** now has a **Free** and a **Paid** group, and Claude is the first paid provider (charged to your Anthropic account, off until you add a key).
- 🔘 **A button for each AI provider:** with two or more providers ready, **Suggest**, **Suggest with AI** and the window for selected models also have a button for each provider, to ask just that one (for example the faster one, or the one that recognises more).
- 🎛️ **Change what the AI is asked:** **Settings > AI > What the AI is asked** lets an admin reword how tags, category, description and name are requested, add their own instructions, reset any box to its default, and preview the full question.
- 🖼️ **A better New Model dialog:** the files come first, each with a small picture, and **Suggest with AI** looks at one picture and fills in the description, tags and category, and offers a name. Nothing is saved until you press Create.
- ✍️ **AI descriptions:** for a model with no description, **Suggest** on its page also offers a short description, which you use or ignore. It is never written by itself.
- 🤖 **Simpler AI settings:** each provider is one compact row with setup steps and a status, and you pick one model (only ones that can read pictures are listed); an optional tick box adds a separate model for models with no picture, like G-code.
- 🤖 **Pick an AI model from a list:** Settings > AI has a **Show available models** button that asks the provider (and your key) which models you can use.
- 📈 **Print progress in the sidebar:** a printer's card shows the file, percent and time left while it prints.
- 🖨️ **Start printing after Send to Printer:** a box in the dialog starts the print right after the upload (off by default; nothing starts on a busy printer).
- ⚡ **Models open faster the second time:** your browser keeps the 3D model files for a day (an hour for loose files) instead of downloading them again.
- 🔑 **Safer logins:** API keys run out (you pick 30 days, 90 days, 1 year or never), a new password needs the current one, **Sign out everywhere** is under Profile, and logging out ends that login for good.
- 🧊 **3D viewer on a phone:** every view button and color fits, and full screen covers the top bar.
- 📱 **Settings on a phone:** titles wrap instead of being cut off, and the save bar is one slim row.
- 📱 **Models page on a phone:** filters two to a row, no Ctrl K in the top bar, and tick boxes that show on a touch screen.
- 📱 **Fits a phone screen:** the Dashboard and the Folders view no longer make the page shrink on a phone, and the selection bar and messages stay on the screen.
- 🧪 **Try several pull requests at once:** `./update.sh 25 27 31 --start` loads them together on one branch, and says which ones clash if they change the same lines.
- 🔓 **Log in as often as you like:** only wrong passwords count toward the 5-tries login limit, and **Unblock** in Settings > Security lets a locked address in again straight away.
- 🎨 **A clearer category color picker:** preset colors with a ring and an easy-to-see check on the chosen one, and a **Custom color** button above them that swaps the presets for sliders and a hex code box, set to the chosen color.
- 🔒 **Security without false warnings:** opening Settings > Security no longer says you have unsaved changes when your browser fills in its sign-on boxes.
- 🎭 **Make your own roles:** the Owner can add, change and delete roles in **Settings > Users & Roles**, ticking what each may do from 16 permissions. Accounts of a deleted role become Viewers, and Admin, Uploader and Viewer can be changed but stay.
- 🔑 **Named permissions:** every role check now asks for one named permission (such as *Manage categories, tags and materials* or *Read the logs*), and one table says which role has which. Owner, Admin, Uploader and Viewer can do exactly what they could before, and Settings shows each account only the tabs its role may open.
- 👑 **Owner role:** the first account is the **Owner**, with no limits; it replaces the Master Admin, and Admin stays as it was.
- 💾 **One Save button on User Interface, System and Security:** nothing on these tabs saves until you press **Save** in the bar at the bottom, with **Discard changes** next to it, and leaving with unsaved changes asks first.
- 👥 **Users & Roles tidied up:** accounts in rows with a role guide, **Invite** in a pop-up, and an invite link to copy when email isn't set up.
- ✏️ **Rename categories, tags and materials:** Settings > Categories, Tags and Materials have an **Edit** button on each row to rename it (and recolor a category); models keep it under the new name, and each row shows how many models use it.
- 📌 **Settings menu stays in view:** on a long Settings tab the menu stays on screen and scrolls on its own, so every tab is a click away.
- 🔑 **Show a saved key:** each account can show its own printer, AI and Thingiverse keys in Settings after typing its password, and the Owner (the first account) can also show the SMTP password and the single sign-on secret. Nobody sees another account's keys.
- 🗂️ **Settings menu grouped:** the Settings tabs are sorted into six groups (Library, Appearance, Connections, Storage & Data, Accounts & Security, About), and on a phone the menu is one dropdown, so the open tab starts right under it.
- ⚠️ **Settings says when something fails:** a Settings tab that can't load shows why, with a **Try again** button, and a switch that saves on its own goes back to the saved position when its save fails.
- 📋 **Printer presets brought up to date:** the printer form's preset list is grouped by maker and adds current Bambu Lab, Prusa, Creality, Elegoo, Anycubic and Flashforge printers, with sizes from each maker's site.
- 🖨️ **3D Printers settings rebuilt:** **Settings > 3D Printers** now matches the other tabs: a printer list with a connection dot and an **Add printer** button, Add and Edit in a pop-up with a **Test connection** button, and the printers' on/off switch on the same tab.
- 🌡️ **Every nozzle, or no temperatures, in the sidebar:** each printer in **Settings > 3D Printers** has one **Temperatures in the sidebar** choice: the first nozzle and the bed (as before), every nozzle (N1 to N4 on a Snapmaker U1), or hidden, showing only whether it is connected.
- 🧹 **Reset LayerLoft to stock:** the Owner can clear every model and everything in the database except their own account, to start over without test models, from **Settings > Backup & Data Protection**. See [Reset to stock](#reset-to-stock).
- 🎨 **Themes set every color:** each color theme now sets all of the page's colors in one place, which fixes a few spots in the Light theme that were hard to read and makes adding a new theme a single block in the stylesheet.
- 🧭 **Settings opens where you expect:** a tab opened from the menu or from a button on another tab (like **Configure MCP & View Guides**) opens at its top, a reload keeps the tab you were on, and on a phone the Settings menu no longer gets covered.
- 🔗 **Add from link works on public Thingiverse things:** LayerLoft now names itself to Thingiverse, so the bot check in front of Thingiverse's API lets it through, and each error says what really happened (the bot check, a refusal with Thingiverse's own reason, a wrong App Token, or a missing thing).
- 📐 **Bed check:** a model's page says which of your printers it fits on, whole or in batches, and the Models page can list only the models that fit a printer (**Fits on**), as can a smart collection.
- 💾 **Backup & Data Protection:** a new settings page holds the database backup and restore, **scheduled backups** that keep the newest ones you choose, and an **info export** of your categories, tags, collections and each model's details that you can import again, with a preview first. See [Backing up](#backing-up).
- 🖨️ **Edit printers, and printers with only a bed size:** each printer in **Settings > 3D Printers** has an **Edit** button, a bed size (with presets for common printers), and the Moonraker URL is optional, so a printer can be added just for its bed size. The sidebar printer status can now connect to the printers; the browser blocked it before.
- 🧊 **More 3D file types:** AMF, GLB and glTF (with its `.bin` and texture files), and PLY models (meshes and point clouds) open in the 3D viewer and get grid pictures, with their own colors. STEP models now get grid pictures too.
- 📱 **Open it from your phone anywhere:** the README now explains how to reach LayerLoft from your phone, at home or away, through Tailscale, with an address that doesn't change. See [Phone and remote access](#phone-and-remote-access).
- 🎨 **A logo of its own:** LayerLoft's new logo, a printer nozzle printing an L in a hexagon, replaces the GyroidVault key in the menu, the browser tab and the home screen icon.
- 🛡️ **Private collections and roles hold everywhere:** a model only in someone else's private collection no longer shows on the Dashboard or in Folders, and its files follow the model page's rule. A change of role, or a deleted account, counts at once for logins and API keys, and viewers can make a read-only API key for the MCP server.
- 🔐 **Edit lock:** only the account that added a model, and admins, can change it, on every page and in the MCP server. A model with no owner (its account was deleted) is admin-only, and admins can hand any model to another account with **Change Owner** on its page.
- 🔑 **The MCP server needs an API key:** AI tools that connect over HTTP (the SSE or JSON-RPC endpoint) now send a LayerLoft API key, made under **Profile > API & Integrations**, and see and change only what that account may. See **Settings > MCP** for the setup.
- ✨ **Smart collections:** a collection can fill itself from rules, such as "tag contains benchy" or "added in the last 30 days", with a live count while you build them. **Save search as smart collection** on the Models page turns a search into one. See [Smart collections](#smart-collections).
- 🏷️ **AI tag suggestions:** **Suggest tags** on a model's page asks an AI to look at its picture and suggest tags, a category and, for a model with no description, a short description, which you accept or ignore. Off until an admin sets up a free provider (Ollama on your own computer, or the free tiers of Gemini, Groq or OpenRouter) in **Settings > AI**. See [AI tag suggestions](#ai-tag-suggestions).
- 🔗 **Add from link:** paste a Thingiverse link in the New Model dialog to add that model with its files, pictures, tags, creator and license. Off until an admin turns it on in **Settings > Model Sites**; each person then saves their own free Thingiverse App Token there. See [Add from link](#add-from-link-thingiverse).
- 📁 **Folders button:** the Models page has a **Folders** button next to Grid and List, and every sort, size included, now works on the folders.
- 🗂️ **Collection buttons:** collections can be searched, sorted, selected and deleted together, and a collection's page has buttons to add, take out or copy models, edit it and download it as a ZIP.
- 🔒 **Package updates:** `npm audit` reports no known vulnerabilities any more, and `multer` is now 2.x. LayerLoft needs Node.js 20 or newer from 4.0.0 on.
- 📐 **3MF files keep their size:** OrcaSlicer and Bambu Studio 3MFs without slicer colors, and 3MFs saved in inches or centimetres, now show at their real size in the 3D viewer.
- ⏪ **Two ways to restore a backup:** **Restore Database** can put back only the database, or the database and each model's `meta.json` in the store, so `npm run rebuild` can't bring back what the restore rolled back.
- 💡 **White lights in the 3D viewer:** models show their true colors, without the blue tint GyroidVault's lights gave them.
- ✍️ **Creator and license:** each model can note who designed it and its license, and you can search and sort by them.
- 📏 **Sort by size:** the Models page can list the largest models first.
- 🎨 **Painted 3MF colors:** OrcaSlicer, Bambu Studio and PrusaSlicer projects show their filament and painted colors in the 3D viewer and the grid previews.
- ℹ️ **3MF project info:** the model page shows the title, designer, license, description and the program that saved a 3MF, the way G-code details are shown.
- 🖼️ **3MF project pictures:** pictures saved in a 3MF project, such as OrcaSlicer's Model Pictures, show on the model page too.
- 📦 **LayerLoft's own store:** every model lives in a folder named by the SHA-256 of its main file, with its files, thumbnails and a `meta.json`. A file already in the store is never copied twice. See [Storing and organizing models](#storing-and-organizing-models).
- 💽 **Import from a folder or USB drive:** **Import Folder** on the Models page copies the models it finds into the store. The source folder is only read, so you can unplug the drive afterwards.
- 🗂️ **Automatic sorting:** keyword rules in `data/sorting-rules.json` give each new model a category and tags. Models no rule matches go to `Unsorted`. GyroidVault's empty starter categories, like Figurines, are gone, so the category list only holds the ones your models use.
- 📁 **Folders view for the store:** the Folders page shows the store as LayerLoft Library, with one folder per category and one per model.
- 🛠️ **`npm run rebuild`:** restores the models in the database from their `meta.json` files if the database is lost.
- ⬆️ **Uploads and slicer sends go into the store too:** **Copy into the store** also brings models from a GyroidVault install into the store without changing the originals.
- 🔒 **Your own files are never changed:** the old library folder scan and sync are gone, along with `USE_LIBRARY_FOLDER`. LayerLoft only writes to its own store, uploads and database, and never changes, moves or deletes the files you import from.
- 🔢 **Its own version numbers:** this is LayerLoft 3.0.0, the first version with LayerLoft's own number instead of GyroidVault's 2.5.0. The number goes up with every change, and [CHANGELOG.md](CHANGELOG.md) says what each version changed.
- 🎨 **OBJ colors:** an OBJ's `.mtl` file is kept with the model, loose or inside a ZIP, and the grid preview and 3D viewer show its colors. A `.mtl` with the same file name as the OBJ (`cube.obj` and `cube.mtl`) goes with that OBJ.
- 🧍 **Models stand upright:** 3MF and OBJ models no longer lie on their side. For a file that is still the wrong way up, the **Upright** button in the 3D viewer turns it and remembers it.
- 🖼️ **Cover pictures from ZIP files:** a model that comes as a ZIP gets the `thumbnail.png` (or another picture) inside it as its cover, when it has no other picture.
- ☕ **Your own support link:** the Support buttons stay hidden until you set a page under **Settings → User Interface → Support Link**; they no longer point at GyroidVault's Ko-fi page.
- 🔁 **Safer database upgrades:** a `.bak` copy is saved before each upgrade, and a failed upgrade stops the server instead of leaving a half-upgraded database.

Older changes, including GyroidVault's release notes up to v2.5.0, are in [CHANGELOG.md](CHANGELOG.md).

## Screenshots

<table style="border: none; border-collapse: collapse; width: 100%;">
  <tr>
    <td style="padding: 6px; border: none; width: 50%;">
      <img src="screenshots/library-grid.png" alt="Library Grid View & Collages" style="border-radius: 8px; width: 100%;">
      <p align="center"><em>Library Grid with Dynamic 2x2 Collages & Quick Tags</em></p>
    </td>
    <td style="padding: 6px; border: none; width: 50%;">
      <img src="screenshots/studio-model-detail.png" alt="Studio 2.0 Model Detail Workspace" style="border-radius: 8px; width: 100%;">
      <p align="center"><em>Studio 2.0 2-Column Workspace with mm Dimensions</em></p>
    </td>
  </tr>
  <tr>
    <td style="padding: 6px; border: none; width: 50%;">
      <img src="screenshots/studio-pawn.png" alt="Interactive 3D Studio & Filament Swatches" style="border-radius: 8px; width: 100%;">
      <p align="center"><em>Interactive 3D Studio with Real-time Filament Swatches</em></p>
    </td>
    <td style="padding: 6px; border: none; width: 50%;">
      <img src="screenshots/GyroidVault-Dashboard_page.png" alt="Dashboard Statistics" style="border-radius: 8px; width: 100%;">
      <p align="center"><em>Dashboard Statistics & Material Usage Tracking</em></p>
    </td>
  </tr>
</table>

---

## Core Features

- **3D Interactive Studio:** Smooth WebGL rendering for STL, 3MF, STEP, OBJ, AMF, GLB/glTF and PLY files (with the colors from an OBJ's `.mtl` file, and the colors and textures saved in AMF, glTF and PLY files) with isometric presets, wireframe, X-ray inspection, and 1-click thumbnail snapshot generation (`Cover`).
- **Interactive G-Code Previewer:** Inspect toolpaths layer by layer with live layer counts, Z-heights, auto-centered camera framing, and nozzle/bed temperature readouts.
- **Scale Ready for 2TB+ Libraries:** Optimized SQLite indexing and throttled batch disk writes handle tens of thousands of models without UI lag or memory exhaustion.
- **Moonraker & Klipper Integration:** Connect your 3D printers and upload sliced G-Code files straight to your printer with a single click.
- **Power Batch Editing:** `Ctrl+Click` or `Shift+Click` to select dozens of models at once for bulk tagging, category re-assignment, or collection grouping.
- **Import Without Touching the Originals:** Copy models from your existing 3D print folders, NAS shares or a USB drive into LayerLoft's store. The source is only read, and every model is sorted into a category automatically.
- **Duplicate File Finder:** Scans your library with SHA-256 hashes to uncover identical copies eating up drive space.
- **Role-Based Access Control (RBAC):** Owner, Admin, Uploader, and Viewer permissions. The Owner is the first account: it can do everything, including showing saved keys and resetting LayerLoft, and it can't be deleted or changed. Keep private collections safe while letting family or team members browse read-only. An uploader can only change the models their own account added; admins can change any model and give it a new owner. Behind the roles are 18 named permissions (upload, change or delete your own models or any model, change a model's owner, make collections, manage anyone's collections, add their own printers, send to one of them, add their own AI and site keys, import a folder, organize the library, manage categories, tags and materials, change settings, backups, read the logs, manage users); `server/utils/roles.js` lists them. The Owner can add roles and change what each role may do in **Settings > Users & Roles**; someone else who manages accounts can only give roles that can do no more than their own.
- **Expiring Public Share Links:** Generate secure, timed links to share specific models without giving access to your entire library.
- **Custom Metadata Fields:** Add custom key-value pairs (designer, license, print orientation notes, nozzle size) tailored to your workflow.

---

## Quick Start

LayerLoft runs directly on Node.js (20 or newer). See [Installation](#installation-without-docker) below. A Docker image is also published for each release (`ghcr.io/rrrrobertb1992/layerloft`), and `docker-compose.yml` uses it. To open LayerLoft from your phone, see [Phone and remote access](#phone-and-remote-access).

---

## Initial Setup

### 1. Register the Administrator
The first user account created on a fresh LayerLoft installation is automatically promoted to **Administrator**. No invite code is required for the initial setup.

### 2. Optional: Configure SMTP Mail
To enable password recovery and email invites:
1. Log in as **Administrator**.
2. Go to **Settings** → **SMTP & Mail**.
3. Fill in your SMTP host, port, credentials, and from-address, then click **Send Test Email**.

### 3. Connect Moonraker / Klipper Printers
1. Go to **Settings** → **Printers**.
2. Add your printer name, Moonraker HTTP URL (e.g., `http://192.168.1.50:7125`), and optional API key.
3. You can now send G-Code files straight to your printer from any model detail page!

Printers belong to the account that added them: nobody else, admins included, sees them, sends files to them or shows their key. Who may add printers of their own is the **Add their own printers** permission of each role (on for admins at first). Only the Owner may use a printer or Ollama address on the local network (like `192.168.x.x`, `localhost` or a Tailscale address); everyone else uses a public address.
4. The sidebar shows the printer's nozzle (N) and bed (B) temperatures. **Temperatures in the sidebar** on its form changes that: **Every nozzle and the bed** shows each nozzle of a printer with more than one toolhead (N1, N2...), and **Hidden** shows only whether it is connected.

---

## Installation (Without Docker)

For running directly on bare metal or a homelab machine:

```bash
# 1. Clone the repository
git clone https://github.com/RrrrobertB1992/LayerLoft.git
cd LayerLoft

# 2. Install dependencies (Node.js 20+ required)
npm install

# 3. Setup configuration
cp .env.example .env

# 4. Start the server
npm start
```

### Start and update scripts

Two scripts do the same in one command each (Node.js 20+ required):

```bash
./start.sh            # installs dependencies when needed, then starts the server
./update.sh           # updates this copy to the latest main
./update.sh 25        # updates to pull request #25, to try it before it is merged
./update.sh 25 --start  # update, then start
./update.sh 25 27 31  # loads pull requests #25, #27 and #31 together, to try them as one
```

With more than one number, `update.sh` takes the latest main and merges each pull request on top of it, in the order you give, on a branch of its own named after the numbers (`prs-25-27-31`). These merges stay on your computer and are never pushed. Running the same command again builds the branch again from the newest versions. If two of the pull requests (or one of them and main) change the same lines, nothing is changed: the script says which ones clash and in which files, so you can try them one at a time. The version number in `package.json` and the notes in `CHANGELOG.md` and `README.md`, which every pull request changes, are combined by themselves: the notes keep the lines of each, and `package.json` keeps the first version number. This needs git 2.38 or newer. `./update.sh` on its own goes back to the latest main.

`update.sh` first stops a LayerLoft server that is running from this folder, gently (SIGTERM), so it saves the database before it stops. It finds the server through `layerloft.pid` in the data folder, or else through the port, and only ever stops a process that is LayerLoft's own server: anything else is left running. If the server hasn't stopped after 30 seconds, nothing is updated. Without `--start` it reminds you to start LayerLoft again.

`update.sh` never touches your own commits or your `data/` folder. Uncommitted changes in tracked files are put aside with `git stash`, and the script tells you how to get them back. `start.sh` reads `PORT`, `STORE_PATH` and the other settings from `.env` or the environment.

---

## Phone and remote access

LayerLoft has no phone app, and it doesn't need one: it works in your phone's web browser. On your home Wi-Fi you can open the computer's local address, such as `http://192.168.1.20:3000`, but that address can change when the router hands out a new one, and it doesn't work away from home.

[Tailscale](https://tailscale.com) gives your computer and your phone a private network of their own. Each device gets a name and a `100.x.y.z` address that stay the same wherever the devices are, so the same LayerLoft address works at home, on mobile data and on any other Wi-Fi. The free plan is enough. Nothing in LayerLoft needs to change.

### 1. Install Tailscale on the LayerLoft computer

On Linux (Fedora, Ubuntu, Debian, Raspberry Pi OS and others), Tailscale's install script sets it up:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

`tailscale up` prints a link. Open it and sign in to create your Tailscale account (or use the one you have). For Windows and macOS, use the installer from [tailscale.com/download](https://tailscale.com/download). See [Install Tailscale on Linux](https://tailscale.com/docs/install/linux) for other ways to install it.

This works the same whether LayerLoft runs with Node.js (`npm start` or `./start.sh`) or in Docker: install Tailscale on the computer itself, not inside the container.

### 2. Install Tailscale on your phone

Install the Tailscale app from the App Store or Google Play and sign in to the **same** Tailscale account. Leave it connected (the switch in the app is on).

### 3. Open LayerLoft on your phone

Use the computer's Tailscale name with LayerLoft's port:

```
http://<computer-name>:3000
```

`<computer-name>` is the computer's name in the Tailscale app or on the **Machines** page of the [Tailscale admin console](https://login.tailscale.com/admin/machines). The name works through Tailscale's MagicDNS, which is on by default for accounts made since October 2022 (otherwise turn it on in the admin console's **DNS** page). Instead of the name, you can also use the computer's `100.x.y.z` Tailscale address; `tailscale ip -4` on the computer prints it.

Use your own port if it isn't 3000: the `PORT` in your `.env`, or with the Docker Compose file the port on the left of `ports:` (3457 unless you set `PORT`).

If the page doesn't load on the phone but does on the computer, see [If the page doesn't load on your phone](#if-the-page-doesnt-load-on-your-phone) below.

### 4. Optional: an HTTPS address

`tailscale serve` gives LayerLoft an HTTPS address that only your own Tailscale devices can open:

```bash
tailscale serve --bg 3000
```

LayerLoft is then at `https://<computer-name>.<your-tailnet>.ts.net` (the command prints the address). The first time, Tailscale asks you to turn on HTTPS certificates for your account and shows a link to do it. `--bg` keeps it running in the background, also after a restart. If the command says access is denied, run it with `sudo`. To stop it, run `tailscale serve reset`. See [tailscale serve](https://tailscale.com/docs/reference/tailscale-cli/serve) for more.

### 5. Optional: a home screen shortcut

Open LayerLoft in the phone's browser, then use **Add to Home Screen** (Safari: the Share button; Chrome: the ⋮ menu). LayerLoft then opens from an icon like an app. It is still the web page, so Tailscale has to be connected and the computer has to be on with LayerLoft running.

### If the page doesn't load on your phone

- **Type `http://` in full.** Firefox and some other browsers switch a typed address like `<computer-name>:3000` to `https://` and then show an error such as `SSL_ERROR_RX_RECORD_TOO_LONG`, because LayerLoft itself answers plain HTTP. Type `http://<computer-name>:3000`, or use the HTTPS address from `tailscale serve` above.
- **Check that the phone reaches the computer.** Run `tailscale ping <phone-name>` on the computer, or use the ping in the phone's Tailscale app. If that fails, Tailscale isn't connected on one of them. If it works but the page still doesn't load, the computer's firewall is the likely cause: `tailscale ping` can get through while the firewall still blocks web pages.
- **Let Tailscale through the computer's firewall.** Allow LayerLoft's port in the firewall, or, on Linux with firewalld (Fedora, RHEL, CentOS Stream, openSUSE and others), put Tailscale's `tailscale0` network interface in a firewall zone. Tailscale doesn't add it to one by itself, and without one the firewall can block LayerLoft for your Tailscale devices even when it works on your home Wi-Fi. Check which zones are in use:

  ```bash
  sudo firewall-cmd --get-active-zones
  ```

  If `tailscale0` isn't listed under any zone, add it to the zone your home network is in (the default zone, marked `(default)`, the one with your Wi-Fi or Ethernet interface). On Fedora Workstation that zone is `FedoraWorkstation`:

  ```bash
  sudo firewall-cmd --permanent --zone=FedoraWorkstation --add-interface=tailscale0 && sudo firewall-cmd --reload
  ```

  Use your own zone's name in place of `FedoraWorkstation` (`FedoraServer` on Fedora Server, `public` on many other systems). `--permanent` keeps it after a restart, and `--reload` turns it on now. Your Tailscale devices then get through the same ports as devices on your home network. If `tailscale0` is already in another zone, use `--change-interface=tailscale0` instead of `--add-interface`. Type the name exactly, in lower case: firewalld accepts a misspelled interface name without an error.

### Keep LayerLoft private

- Don't open LayerLoft's port on your router or put it on the open internet. Tailscale already lets in only the devices signed in to your account, so nothing has to be opened to the internet.
- Don't use `tailscale funnel` for LayerLoft: unlike `tailscale serve`, Funnel makes the address public to anyone on the internet.
- Every person who opens LayerLoft still logs in with their own LayerLoft account.

### Without Tailscale

At home only, you can give the computer a fixed local address instead: most routers have a setting called a DHCP reservation (or static lease) that always gives the same device the same IP. Then `http://<that address>:3000` keeps working on your home Wi-Fi, but not away from home.

---

## Storing and organizing models

### LayerLoft's own copy of your models (hash store)

LayerLoft keeps every model in its own store, like Manyfold does, so the app never needs the original folder or drive again. Uploads, files sent from a slicer and folder imports all go there and are sorted automatically. Each model gets one folder named by the SHA-256 of its main file:

```
data/store/ab/<hash>/
  files/       the model's files, with their folder structure kept
  thumbs/      thumbnails LayerLoft made
  meta.json    name, description, category, tags and the file list
```

Importing a file that is already in the store does not make a second copy. LayerLoft manages the store itself, so don't add, rename or change files in it by hand; use Upload or Import Folder. Set `STORE_PATH` to keep the store somewhere other than `data/store`. **Settings → System & Storage** shows the store folder in use and how much it holds. The main file is the first model file by format (STL, 3MF, STEP, OBJ, F3D, SCAD, ZIP, G-code, AMF, GLB/glTF, PLY), then by how close it is to the top of the folder, then by name. The cover picture is a picture that came with the model, else the thumbnail saved in a G-code, 3MF or F3D file, else a picture inside a ZIP (`cover`, `thumbnail`, `thumb`, `preview` or `image` first).

### Adding models

Every way of adding a model puts it in the store:

- **New Model** with files (each picked file shows a small picture, and **Suggest with AI** can fill in the description, tags and category from it), or **Upload** on a model's page. If the main file is already in the store under another model, LayerLoft opens that model instead, adds the files it didn't have yet, keeps the tags you typed, and removes the empty new model.
- **Send from a slicer** (`/api/upload-slicer`). The file becomes a model named after the file. Sending the same file again finds the model it is already in. A file that isn't a model or G-code (a `.txt`, a picture) is refused.
- **Import Folder** for a folder or USB drive, described below.
- **Add from link** in the New Model dialog, for a Thingiverse link, described below. For Printables, MakerWorld and other sites, upload the downloaded files or ZIP with **New Model**.

Files are copied into a staging folder and only take their place in the store once every file is complete. If a copy fails (a full disk, a file that changed while it was read), the model is left exactly as it was and the upload reports the error. Temporary upload files are removed either way.

A `.gltf` file can keep its mesh in a `.bin` file and its textures in pictures beside it. Add those with the `.gltf`, loose or in the same ZIP, and the 3D viewer finds them by name; a `.glb` has them inside. A compressed glTF (Draco, KTX2 or meshopt) is kept and can be downloaded, but isn't shown in 3D yet. A PLY with no faces, such as a 3D scan, is shown as points.

### Add from link (Thingiverse)

Paste a Thingiverse link (`https://www.thingiverse.com/thing:12345`, with or without `https://`, `www.` or a tab such as `/files` after it) in the **Add from link** box at the top of the New Model dialog. LayerLoft gets the thing's name, description, printing instructions, creator, license, tags, pictures and files through Thingiverse's official API, and adds them like an upload: the files go into the store, the thing's main picture becomes the model's picture, the tags are added, and **Source** links to the thing's page. A category picked in the dialog is used; otherwise the sorting rules choose one.

- It is off until an admin turns it on. Create a free app at [thingiverse.com/apps/create](https://www.thingiverse.com/apps/create) (you accept Thingiverse's API terms there), copy its **App Token**, and in **Settings, Model Sites** tick **Turn on Add from link for Thingiverse**, paste the token and save. Nothing is sent to Thingiverse until it is on and a token is saved. The token is the account's own: anyone else who adds from a link saves their own token the same way, and nobody uses another account's.
- The token is kept on the server in `data/model-sites.json`, readable only by the user LayerLoft runs as. It is never shown again, sent to the browser or written to the log, and it is not in the database or its backups: save it again after moving to a new server. **Remove token** deletes it.
- Admins, uploaders and users can add from a link, like uploads; viewers can't.
- Only the file types an upload takes are added. Others (such as `.skp`) are skipped, and LayerLoft says which ones. Each file may be up to 500 MB, and all of a thing's files together up to 2 GB.
- Private, unpublished and removed things, and files that Thingiverse only gives to signed-in people, can't be added, and LayerLoft says so. A thing that is already in the library opens that model instead of adding it twice.
- Models added this way keep their creator's name, license and a link to their page. Follow each model's license.
- Printables and MakerWorld links aren't supported yet.

For tests, `THINGIVERSE_API_URL` points LayerLoft at a stand-in for Thingiverse's API (the tests use `tests/e2e/support/thingiverse-mock.js`). Leave it unset to use `https://api.thingiverse.com`.

### The old library folder

GyroidVault kept models in a library folder (`LIBRARY_PATH`, by default `data/library`) that it scanned on a schedule, synced with the disk, and let you move, rename and delete folders in. LayerLoft has none of that: it never creates, scans, syncs or writes to the library folder, and the Folders page shows only LayerLoft Library. `USE_LIBRARY_FOLDER` is no longer used; LayerLoft logs a note at startup if it is still set.

If you used GyroidVault before, the models it found in the library folder still work: they are only read from there. To move them into the store, an admin opens **Import Folder** on the Models page and presses **Copy into the store**.

- Each model keeps its id, name, description, tags, collections, print history and share links, and is sorted by the rules if it has no category yet.
- Files are copied, not moved. Nothing in the library folder or in `data/uploads` is changed or deleted. When every model is in the store, you can delete `data/library` yourself.
- Deleting a model that is still in the library folder only removes it from LayerLoft. Its files stay where they are, even with **Also delete LayerLoft's copies in the store** ticked.
- A model whose main file is already in the store under another model is left where it is and listed, so you can decide which one to keep.
- A model with a file that can't be read (for example on a drive that is not plugged in) is left where it is and listed. Copy again once the file is back.

### Import from a folder or USB drive

On the Models page, an admin can press **Import Folder** and give the full path of a folder the server can read, for example `/media/usb/Models` or `E:\Models`. LayerLoft walks the folder and copies each model it finds into the store, then shows progress until it is done. You can unplug the drive afterwards.

- The source folder is only read. Nothing in it is created, changed, moved or deleted.
- A folder holding model files is one model, including generic subfolders such as `stl files`, and loose files at the top of the folder become one model per file name. With **Import Folder Grouping** set to File Mode, every file name is its own model.
- Hidden folders and drive system folders (`System Volume Information`, `$RECYCLE.BIN`, `.Trashes` and the like) are skipped.
- A file imported before is skipped without being read again when its size and date are unchanged. A model whose main file is already in the store is counted as "already in the library" and not copied again, even from another folder or drive. Files next to it that the stored model does not have yet (compared by content, for example an extra G-code) are added to the stored model.
- A model you deleted in LayerLoft is not imported again from the same drive. Upload it by hand if you want it back.
- The folder may not be, or contain, LayerLoft's own data, uploads or store folders.

### Automatic sorting

Every model that goes into the store gets a category and tags from keyword rules, so you don't have to sort anything by hand. The rules are in `data/sorting-rules.json`, which LayerLoft creates from its built-in rules (`server/sorting/default-rules.json`) the first time it needs them. Set `SORTING_RULES_PATH` to keep the file somewhere else.

- Each rule names a category, optional tags, and keywords. Tag rules add a tag when one of their keywords matches, whatever the category.
- Keywords are matched against the model's name, its main file name and the names of the folders it came from. The nearest name decides: the model name first, then the main file, then the folders from the closest outwards. Within one name the longest matching keyword wins, and on a tie the rule higher in the file.
- Keywords match whole words, ignoring case, and also match with an `s` or `es` added. `gridfinity` matches "Gridfinity_Bin" and "GridfinityBins", `board game` matches "Board Game" and "BoardGame", and `mini` does not match "Minimal".
- A model no rule matches goes to the `Unsorted` category (change it with `unsortedCategory`).
- A category given at upload is kept; the rules then only add tags.
- After editing the file, open **Import Folder** on the Models page and press **Sort Unsorted models**. Models still in `Unsorted` are sorted with the new rules; models in any other category are left alone. The file is read again whenever it changes.
- If the file can't be read (a JSON mistake, a rule without keywords), the dialog shows the problem and LayerLoft uses the built-in rules until you fix it. Your file is never overwritten.

The built-in rules are a generic starting point for common 3D-print categories (miniatures, terrain, tabletop, storage, tools, printer parts, electronics, household, decor, toys and more). Refine them for your own collection.

### AI tag suggestions

LayerLoft can ask an AI that looks at pictures for tags and a category for a model. It is off until an admin turns a provider on, and the providers are in two groups in **Settings > AI**. **Free** (no payment method): **Ollama** on your own computer (nothing leaves it), or the free tiers of **Google Gemini**, **Groq** and **OpenRouter** (OpenRouter's free models only, whose names end in `:free`). **Paid**: **Claude**, charged to your Anthropic account for every suggestion. The server makes the calls, so API keys never reach the browser.

- **Suggest tags** on a model's page sends the model's picture, name and description to the first provider that is turned on. If it fails (not running, no answer, daily limit reached, bad key), the next one is tried. When none works, one message says why each failed.
- With two or more providers ready, a button for each one sits next to **Suggest** (and **Suggest with AI**, and in the window for selected models) to ask only that provider. If it fails, nothing else is tried.
- The AI is asked for tags, preferring tags you already have, and one category, preferring your categories. A model that has no description is also asked for a short one (one or two plain sentences, only what the picture and name show). A model that already has a description keeps it and is not asked. The suggestions show as chips: accept one with ✓ or ignore it with ✕. Nothing is saved on the model until you accept it.
- Select several models on the Models page and press **Suggest tags** to get suggestions for each of them, one after another.
- **Settings > AI > Suggest tags for new uploads** (off by default): new uploads get suggestions once they have a picture, ready on their page. They are never added by themselves.
- Free online providers may use what is sent to them (pictures, names, descriptions) to train their models. Ollama keeps everything on your computer.
- An admin sets the providers up in **Settings > AI**: turn each one on or off, drag them (or use the arrows) into the order they are tried in, set the Ollama address and the model each one uses, and paste the API keys. Keys are saved on the server, shown only masked (the last 4 characters at most), and can be replaced or removed; they are never sent back in full and never written to the logs. **Test** tries one provider with what is in the form, and **Try them in order** tries every provider that is on and shows the one message for all of them. A test sends only a made-up name and the LayerLoft logo.

- **Settings > AI > What the AI is asked** shows the wording used for tags, category, description and name in boxes an admin can edit (each has **Reset to default**), plus an **Anything else** box for extra instructions such as a language. **Show the full question** previews what is sent. The answer format and your tag and category lists are always added by LayerLoft. Whatever is written there is sent to the provider with every question.

Setting up a provider (the free ones need no payment method):

- **Ollama**: install it from [ollama.com](https://ollama.com) on the computer that runs LayerLoft (or one it can reach), then get a model that can look at pictures, for example `ollama pull llava` or `ollama pull qwen2.5vl`. The address is usually `http://localhost:11434`.
- **Google Gemini**: get a free API key in [Google AI Studio](https://aistudio.google.com/apikey). Use a key from a project without billing: a key from a Google Cloud project with billing turned on can be charged.
- **Groq**: get a free API key at [console.groq.com](https://console.groq.com/keys).
- **Claude (paid)**: create an API key in the [Anthropic Console](https://console.anthropic.com/settings/keys) and add credit; each suggestion is charged to that account (see [Anthropic's pricing](https://www.anthropic.com/pricing), and set a spending limit there). A Claude.ai plan such as Pro does not include the API. It is off until you turn it on and add a key, and free providers are always tried before paid ones, so it is only used when they fail, or when you ask it with its own button.
- **OpenRouter**: get a free API key at [openrouter.ai](https://openrouter.ai/settings/keys). Only free models, whose names end in `:free`, can be used.

### Folders view

The **Folders** page shows the store as **LayerLoft Library**: one folder per category, and inside it one folder per model, named after the model. Hash folders are never shown. Models without a category are under **No category**. **New Model** inside a category folder gives the new model that category. Folders on disk are not shown.

- Moving a model folder onto a category folder changes the model's category. No files move on disk.
- **New Category** at the top of LayerLoft Library makes an empty category. Categories don't nest.
- Deleting a model folder deletes the model and its store folder, after the usual confirmation.
- A category folder can only be deleted when it is empty, so a stray click can't delete a whole category of models.
- A bulk delete is checked as a whole first. If any selected folder can't be deleted, nothing is deleted. A category selected together with all of its models is deleted after them.
- Bulk tag and bulk category work on library folders too, and update `meta.json`.
- Moving or deleting single files inside a stored model is not offered. Edit the model instead.
- Nothing on the Folders page creates, moves, renames or deletes anything on disk outside the store.

### Smart collections

A smart collection fills itself from rules instead of from models added by hand. Pick **Smart** under **Kind** when you make a collection, then add rules: a field, a test and a value, such as **Tag** name contains `benchy` or **Date added** is in the last 30 days. Models that match **all** of the rules need every rule to match; **any** needs one. The form shows how many models match while you build the rules.

- Rules can use the category, tags, creator, license, file type, file size, date added, the account that uploaded it, custom fields, whether it has been printed, and the same search text as the Models page.
- The models are worked out each time the collection is opened, listed or downloaded as a ZIP, so a new model that matches shows up by itself. A smart collection shows a lightning icon in the sidebar and on its card.
- Models can't be added to or taken out of a smart collection by hand; change its rules instead. A smart collection stays smart, and a normal one stays normal.
- **Save search as smart collection** on the Models page turns the current search and filters into a smart collection.
- A smart collection follows the same visibility and owner rules as a normal one, and only lists models the person looking at it may open.
- The MCP server lists a smart collection's models too, as the account of its API key sees them.
- Smart collections only read the library: they never change, move or delete any file.

### Rebuild the database from the store

Every stored model's `meta.json` holds its name, description, print tips, source link, category, tags, thumbnail, preview file and file list, and LayerLoft writes it again whenever you change any of those in the app. If the database is lost or damaged, stop the server and run:

```bash
npm run rebuild
```

- With no database file, it makes a new one and adds every model in the store. With a database, it only adds the stored models the database is missing; models already in it are left as they are.
- It reads the same `DATA_DIR` and `STORE_PATH` settings as the server (environment or `.env`), and never changes anything in the store.
- It refuses to run while a server is running on the same data folder, because the server would overwrite the rebuilt database. The server marks this with `layerloft.pid` in the data folder. If a crash left that file behind, delete it or run `npm run rebuild -- --force`.
- A `meta.json` that can't be read is reported by its folder, the other models are still restored, and the command ends with an error code.
- Users, collections, print history, printers, share links and settings are only in the database, so they don't come back. After rebuilding a new database, register again (the first account becomes the admin). Restored models have no owner, which admins can see and edit, and give an owner again with **Change Owner** on the model's page.
- Imports remember which files they copied only in the database. After a rebuild, importing the same drive again reads its files once more and counts them as already in the library, but a model you deleted before the rebuild would be imported again.

### Library check

The store is LayerLoft's library, which LayerLoft manages itself. **Check Library** on the Models page, or **Check Now** under **Settings → System & Storage**, compares the library with the store. It runs by itself once a day; set **Library Check Interval** to change that, or to 0 to turn it off. It reports:

- **Missing files** and **models with no folder:** the library lists them, but they are gone from the store. Restore them from a backup of the store folder.
- **In the store but not in the library:** model folders with a `meta.json` that the database has no model for, usually models removed from LayerLoft but kept on disk. **Add back** brings one back from its `meta.json`, like `npm run rebuild` does for all of them.
- **Files added by hand:** files in a model's store folder that the library doesn't list. LayerLoft ignores them; add files with Upload on the model's page instead.
- **Other things in the store** and **unreadable `meta.json` files.**

The check only reads. It never deletes, moves or adds files, and never removes a model or file from the library, so you decide what to do about each finding.

### Backing up

- **Models:** copy the store folder (`data/store`, or your `STORE_PATH`) to your backup drive. With it, `npm run rebuild` can bring the models back even if the database is lost.
- **Database:** **Download Backup** (under **Database Backup** in **Settings → Backup & Data Protection**) saves the database as a `.zip`, and **Restore from Backup** puts it back. Pick **Database only** to leave the store as it is, or **Database and store info** to also write each model's `meta.json` again from the restored database; models added after the backup are then moved into the store's `.restored-away` folder, with copies of the `meta.json` files it replaced, so nothing is deleted and `npm run rebuild` can't bring them back. Cover images of models in the store are kept in the store with each model, so the store backup holds them; the `.zip` only adds pictures still in `data/uploads`, such as the cover of a model saved without files. It does not include model files or your sorting rules (`sorting-rules.json` in the data folder), so copy those too.
- **Scheduled backups:** under **Scheduled Backups** in **Settings → Backup & Data Protection**, turn on **Save Backups on a Schedule**, pick how often (every 6, 12 or 24 hours, or every week) and how many to keep (1 to 365, 7 by default). Each backup is the same `.zip` as **Download Backup**, with a `-info.json` export of your organizing info beside it, saved in `data/backups` or a folder you choose (a full path, not inside the store or the uploads folder; another drive is best). LayerLoft deletes only its own oldest scheduled backups, never other files in that folder. **Back Up Now** saves one straight away. Each saved backup can be downloaded, restored or deleted from the list. Scheduled backups are off until you turn them on, and they don't hold model files, so keep copying the store.
- **Organizing info:** **Export Info** saves your categories, tags, materials, collections (with smart collection rules) and each model's category, tags, collections, description, print tips, creator, license, source link, custom fields and print history as a readable `.json` file. **Import Info** shows what a file would change before anything changes. **Merge** only adds: tags, collections, custom fields and prints are added, and a field is filled in only where it is empty. **Replace** sets the models in the file to what it says; prints are still only added, and models that aren't in the file are left as they are. Models are matched by their main file, or by name when the file has no hash and only one model has that name. Before an import, LayerLoft saves a backup of the database in the backups folder (named `layerloft-before-import-...`, never deleted by the schedule). An import never changes, moves or deletes model files.

### Reset to stock

To start over, for example after trying LayerLoft with test models, the Owner (the first account made) can use **Reset LayerLoft…** at the bottom of **Settings → Backup & Data Protection**. Only that account sees the button. Type `RESET` and your password, and LayerLoft goes back to a new install:

- **Removed:** every model in the store (files, thumbnails and `meta.json`), pictures in `data/uploads`, the Thingiverse settings, and everything in the database: other accounts, categories, tags, materials you added, collections, print history, logs and settings. The database is made new, so nothing of the old library is left in the file.
- **Kept:** your Owner account with its username and password (you log in again after the reset; every other login and API key stops working), the folders you imported from and an old `LIBRARY_PATH` (LayerLoft never changes those), your sorting rules, and the saved backups. Tick **Also delete LayerLoft's own backups** to delete LayerLoft's backups and the database's `.bak` safety copies too; other files in the backups folder stay.

It can't be undone, so take a backup first if you might want the old library back. LayerLoft makes a new login secret, so your own older logins and API keys stop working too, unless `JWT_SECRET` is set in your environment: then they keep working, so make new API keys if you want the old ones gone.


When a new version changes the database, it upgrades the file in `data/` by itself the first time it starts. Before it changes anything, it saves a copy next to it, named like `layerloft.db.before-migration-v1-to-v2.bak`. If an upgrade step fails, nothing from that step is kept and the server stops with a message instead of starting on a half-upgraded database. An older version refuses to open a database that a newer version has already upgraded, so when you try a pull request, use a separate `DATA_DIR` or keep the `.bak` copy to go back.

---

## Security & Privacy
 
- **100% Local & Self-Hosted:** Everything lives on your own storage in a lightweight SQLite database. No mandatory cloud accounts, no third-party trackers, no telemetry.
- **Strict Path Confinement:** LayerLoft only writes to its own store, `data/uploads` and the database. It never changes, moves or deletes your own files: folders you import from and an old `LIBRARY_PATH` are only read. File reads stay inside the store, `data/uploads` and `LIBRARY_PATH` — no directory escaping.
- **Brute-Force Protection:** Rate limiting on logins and sensitive actions. Malicious IPs are temporarily blocked and can be inspected or unblocked from admin settings. Behind a reverse proxy, set `TRUST_PROXY=1` (the number of proxies in front of LayerLoft) in `.env`, so the lock counts each visitor's own address and not the proxy's. Changing or resetting a password also signs out every other login and API key of that account.
- **Outside services only when you turn them on:** AI tag suggestions and Add from link send nothing anywhere until they are turned on and a key or token is saved. Each account's providers, keys and token are its own: nobody else, admins included, uses them. Keys and tokens stay on the server and are never sent to the browser or written to the logs.
- **Session Tokens & Safe Queries:** Parameterized database queries and securely generated session secrets keep your vault private.

---

## Slicer URL Handlers

LayerLoft supports direct 1-click file launching into major slicers via desktop URI protocols:
- **OrcaSlicer:** `orcaslicer://`
- **Bambu Studio:** `bambustudio://` (automatic on-the-fly .3mf packaging for raw STL files)
- **Creality Print:** `crealityprint://`
- **Elegoo Slicer:** `orcaslicer://`
- **Ultimaker Cura:** `cura://`
- **PrusaSlicer:** `prusaslicer://`

## Community & Support

- **Bug Reports & Feature Requests:** [GitHub Issues](https://github.com/RrrrobertB1992/LayerLoft/issues)
- **Original project:** [GyroidVault](https://github.com/TeeCodeDev/GyroidVault) by TeeCodeDev

---

## License

LayerLoft is open-source software licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See the [LICENSE](LICENSE) file for complete details.
