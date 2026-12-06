<p align="center">
  <img src="assets/logo.png" alt="Gemini-chan" width="104" />
</p>

<h1 align="center">Gemini-chan for Google Antigravity</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/Code-MIT-7964bd?style=flat-square" alt="Code license MIT" /></a>
  <img src="https://img.shields.io/badge/Zero%20Dependencies-7964bd?style=flat-square" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/Zero%20Context%20Tokens-7964bd?style=flat-square" alt="Zero Context Tokens" />
  <img src="https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-7964bd?style=flat-square" alt="macOS · Windows · Linux" />
</p>

<p align="center">
  She follows your builds, blushes when you pet her, and takes low quota personally.
</p>

<p align="center">
  <img src="docs/images/gemini-chan-preview.gif" width="520" alt="Gemini-chan cycles through all 18 animated states" />
</p>

## Highlights

- **Native Antigravity plugin.** Uses Antigravity’s official plugin format with `plugin.json`, six lifecycle hooks in `hooks.json`, and an auxiliary-pane sidecar. Gemini-chan is an unofficial fan project.
- **18 animated states.** 36 original 2D chibi frames cover work, reactions, and downtime.
- **156 randomized quotes and 4 comic bubble styles.** Speech, thought, burst, and love bubbles match the current pose. Gemini-chan draws a fresh line on state changes and at randomized intervals. Add your own lines through `custom-quotes.json`.
- **A pet you can actually pet.** Left-click for a reaction, right-click for the action menu, or click her speech bubble for another line. Pin a favorite pose and switch back to **Auto** whenever you like.
- **Live model quota in the pane.** The built-in monitor reads the local Antigravity language server’s `GetUserStatus` and shows remaining quota and reset times when available. No extra plugin is needed.
- **Zero npm packages and zero prompt context.** The Node.js runtime and Antigravity’s bundled sidecar SDK handle the work. Pet updates stay out of the model context.
- **Add your own actions.** Drop in two PNGs and add an entry to `actions.json` to put a new animation in the menu.

## Quick Install

Use the **Antigravity desktop app** with sidecar support and **Node.js 22 or later** on your PATH. Option 1 also requires the [Antigravity CLI](https://antigravity.google/docs/cli-plugins).

### 1. Install with the CLI · Recommended

```sh
agy plugin install https://github.com/OrangeOrcaDraws/gemini-chan-antigravity-pet
```

Restart Antigravity. In the conversation’s Overview panel, open **Plugins → Gemini-chan** to launch her in the side panel. If the plugin is disabled, run `agy plugin enable gemini-chan` and restart the app.

### 2. Ask your Antigravity agent

Copy this into an Antigravity conversation and approve the terminal command when prompted.

```text
Install Gemini-chan by running agy plugin install https://github.com/OrangeOrcaDraws/gemini-chan-antigravity-pet, then tell me where to open her panel.
```

### 3. Clone and install locally

```sh
git clone https://github.com/OrangeOrcaDraws/gemini-chan-antigravity-pet.git
cd gemini-chan-antigravity-pet
```

**macOS and Linux**

```sh
./scripts/install.sh
```

**Windows PowerShell**

```powershell
.\scripts\install.ps1
```

If Windows blocks the script under your execution policy, you can run it with a policy override for that process only.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

The scripts copy the native plugin to `~/.gemini/config/plugins/gemini-chan/` on macOS and Linux, or `%USERPROFILE%\.gemini\config\plugins\gemini-chan\` on Windows. To update, pull the latest changes and rerun the installer. Restart Antigravity after installing or updating.

## Desktop Floating Pet (Electron)

From the source checkout, with Node.js 22.12 or later and npm:

```sh
cd desktop
npm ci
npm start
```

Click Gemini-chan for a headpat, drag her to move the window, or click a comic bubble for another line. Right-click the pet or open the tray menu to choose from all 18 actions, see model quotas, turn sound on, change the size, hide the pet, or quit. The desktop app saves its position and preferences in `desktop-settings.json` under the shared runtime directory.

For **Auto · Follow Antigravity** and **Model Quotas**, install this version of the native plugin, enable it, and restart Antigravity. Hooks update the pose even with the side pane closed. Antigravity's background sidecar publishes an account quota summary every 30 seconds. Open the menu again to see manual refresh results. Without Antigravity, the desktop app still supports manual poses, headpats, and chatter. Both apps use the same `GEMINI_CHAN_DATA_DIR` when you set it.

On Linux, use a composited X11 session or XWayland with a system tray. The desktop app uses X11 window positioning for dragging and restoring its location.

## All 18 States

![A six-by-three grid of Gemini-chan’s 18 illustrated states](docs/images/states-showcase.png)

| State | When you’ll see it in Auto |
| --- | --- |
| `idle` | Gemini-chan is ready for the next task. |
| `thinking` | The agent starts working out what to do. |
| `coding` | The agent writes or edits files. |
| `reading` | The agent reads files or lists directories. |
| `running` | A command or another execution tool is running. |
| `done` | The turn finishes successfully. |
| `error` | A tool fails or the turn stops early. |
| `low_quota` | A tracked model pool has less than 25% remaining and the agent is idle and awake. |
| `petting` | You left-click Gemini-chan. |
| `reset_hype` | A previously low model pool refills to 90% or more. |
| `searching` | The agent uses a search, find, grep, web, fetch, or similar lookup tool. |
| `sweat` | The agent starts at least four tools within 15 seconds in the same conversation. |
| `sleeping` | The pane has been idle for five minutes without agent activity or interaction. |
| `coffee`, `proud`, `music`, `waiting`, `magic` | With **Ambient Chatter** on, idle periods can trigger one of these poses at random. |

**Ambient Chatter** is on by default. Open **Actions** to toggle idle pose rotation and ambient quotes. The bubble draws another line every 18–26 seconds while visible. Click it or choose **Next Quote** to advance immediately.

## Adding Your Own Quotes

Create `custom-quotes.json` in `~/.antigravity-gemini-chan/` on macOS or Linux, or in `%USERPROFILE%\.antigravity-gemini-chan\` on Windows. If you set `GEMINI_CHAN_DATA_DIR`, use that folder. Each `states` key is an action ID, and `ambient` supplies extra idle chatter. Either section can be omitted.

```json
{
  "states": {
    "coffee": ["One espresso. Then we ship."],
    "petting": ["Okay, one more headpat."]
  },
  "ambient": ["My build is purr-fect."]
}
```

Both versions merge these lines with the built-in pools and skip duplicates and blank entries. Reopen the pane or restart the desktop app to load your edits.

## Adding Your Own States

1. Put two transparent PNGs in [`assets/states/`](assets/states/), ideally on matching 512 × 512 canvases so the pose stays aligned.
2. Add an object to [`sidecars/gemini_chan/actions.json`](sidecars/gemini_chan/actions.json). Use a unique `id`, a menu `label`, a `work`, `reaction`, or `vibe` group, an `icon`, the frame delay in milliseconds (`frameMs`), and two filenames in `frames`. Set `bubbleStyle` to `speech`, `thought`, `burst`, or `love`. Add `"idleAmbient": true` to include the pose in idle rotation.
3. Add lines under the new ID in `custom-quotes.json` or in the bundled [`quotes.json`](sidecars/gemini_chan/quotes.json).
4. Reinstall from your local copy and restart Antigravity. Pick your new state in the right-click menu.

## Series Links

| Companion | Where she lives |
| --- | --- |
| [dsh-pet](https://github.com/OrangeOrcaDraws/dsh-pet) | DeepSeek Harness |
| [GPT-chan](https://github.com/OrangeOrcaDraws/gpt-chan-codex-pet) | Codex Desktop |
| [Gemini-chan](https://github.com/OrangeOrcaDraws/gemini-chan-antigravity-pet) | Google Antigravity |

Character art and updates from [@OrangeOrcaDraws on X](https://x.com/OrangeOrcaDraws).

## License

Code is [MIT](LICENSE) © 2026 OrangeOrcaDraws. Original character art and previews are available for non-commercial use with credit to @OrangeOrcaDraws. See [LICENSE](LICENSE) for details.
