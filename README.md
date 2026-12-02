<div align="center">

# NodeForge

**Build real Windows programs without writing code.**
Drag a window together, connect nodes, press one button, get an `.exe`.

![Platform: Windows 10/11](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078d6)
![Built with Go](https://img.shields.io/badge/built%20with-Go%201.24-00add8)
![Status: beta](https://img.shields.io/badge/status-beta-orange)

</div>

<!-- Add a screenshot here once you have one, for example:
<p align="center"><img src="docs/screenshot.png" alt="NodeForge Code tab" width="720"></p>
-->

NodeForge is a retro-styled visual builder for small Windows applications. You design the window on one tab, wire up the behaviour with connected nodes on another, test it instantly, and export a standalone `.exe` that you can share. It looks and feels like a late-90s Windows tool, with Windows 98 Classic as the default theme.

> **Beta.** NodeForge has not been fully tested yet. If something breaks, please [open an issue](../../issues) and attach the log file described under [Troubleshooting](#troubleshooting).

## Features

- **Two tabs, one workflow.** The **Window** tab is for design (drag and drop). The **Code** tab is for logic (nodes and wires).
- **19 UI elements:** text, button, input, image, checkbox, radio buttons, dropdown, slider, progress bar, panel, separator, toggle, list, table, menu bar, tabs, scroll area, video player and web browser.
- **259 nodes in 18 categories:** window and app control, text, logic, variables, math, files, keyboard, mouse, clipboard, timers, system information, data and more.
- **A real execution engine.** Event nodes (such as *On Button Click* or *Application Start*) start chains of nodes. Data nodes (such as *Get Input Text* or *Random Number*) provide values wherever you wire them in. Typed sockets stop you from connecting things that do not fit.
- **Live preview.** Run, stop and restart your program inside NodeForge with a single key.
- **Standalone EXE export** with your own name, icon and version information.
- **Three themes:** Windows 98 Classic, Windows XP and Classic Developer.
- **Project Manager** with recent projects, a New Project dialog and a splash screen.
- **Safe work:** autosave, rolling backups and recovery after a crash. Projects are plain JSON in `.vproj` files.

## Quick start

1. Download `NodeForge.exe` from the [Releases](../../releases) page and run it. There is no installer.
2. Choose **New Project**.
3. On the **Window** tab, drag a **Button** and a **Text** element onto the window.
4. On the **Code** tab, add **On Button Click** (pick your button) and **Set Text** (pick your text), and connect the white arrows.
5. Press **F5** to try it.
6. Press **F7**, choose a name and icon, and click **Build** to create your EXE.

| Key | Action |
|---|---|
| `F5` | Run the preview |
| `Shift+F5` | Stop the preview |
| `Ctrl+S` | Save the project |
| `F7` | Open the Build window |
| `F1` | Help |

### Example: a clicker game

1. Add `Button1` and `Text1`.
2. On the Code tab, under **Variables**, create an Integer variable named `Score` starting at `0`.
3. Add **On Button Click** (`Button1`) → **Increment** (`Score`) → **Set Text** (`Text1`).
4. Drag **Increment**'s `Value` output into **Set Text**'s `Text` input.
5. Press `F5` and click.

### How nodes connect

- **White sockets** carry execution: they decide *what runs next*.
- **Coloured sockets** carry data: they decide *what value is used*.
- "Get ..." nodes, math, comparisons and similar nodes are data nodes. They have no white sockets. Wire their coloured output into an input on another node.

## What you can build

Small programs and simple games: clickers, guess-the-number, calculators, notepads, to-do lists, quizzes, timers and app launchers.

NodeForge is not meant for 3D or physics games, drawing programs, apps that talk to servers or databases, or general video players for files chosen by the user.

## Requirements

- Windows 10 or 11, 64-bit.
- Microsoft Edge (included with Windows). It draws the interface of NodeForge and of the apps you export. Chrome or Brave are used if Edge is not found.
- No .NET, Java or installer is needed. Exported apps do not need NodeForge or your project files.

## How it works

NodeForge is written in Go (standard library only) with an HTML and JavaScript interface shown in a borderless Edge window. Windows-specific features such as file dialogs, the clipboard, window control and system information use the Win32 API.

Exporting does **not** compile new code. NodeForge contains a prebuilt player. On export it copies the player, adds your icon, version information and manifest, and appends your design, logic and assets as a compressed payload. At start-up the exported app reads that payload from its own file and runs it. The preview and the exported EXE share the same player and the same element renderer as the designer, so what you test is what you ship.

## Build from source

You only need [Go](https://go.dev/dl/) 1.24 or later. There are no third-party modules.

```bash
git clone https://github.com/<your-name>/<your-repo>.git
cd <your-repo>
./build.sh
```

`build.sh` is a bash script (on Windows, use Git Bash). It builds the player, embeds it, builds the editor and stamps the icon and version information onto it. The result is `dist/NodeForge.exe`.

You can also build a project from the command line:

```
NodeForge.exe --build MyProject.vproj -out dist
```

Optional flags: `-debug` (keep debug output) and `-console` (build a console-style app).

### Project layout

```
cmd/nodeforge     the editor program
cmd/player        the runtime that becomes your exported app
internal/         projects, settings, exporter, Windows functions, local host
web/shared        nodes, execution engine, validation, UI elements, themes
web/builder       the editor interface
web/runtime       the interface of exported apps
tools/stamp       adds icon, version info and manifest to NodeForge.exe
```

## Known limitations

- The exported EXEs are **not code-signed**, so Windows SmartScreen or antivirus software may warn about them. In SmartScreen, choose **More info**, then **Run anyway** for a file you trust.
- The outer window frame is the modern Windows/Edge one. The retro styling is inside it.
- *Show Notification* is a popup inside the app, not a Windows notification.
- The Web Browser element cannot show sites that refuse to be embedded.
- The Video Player is meant for MP4 (H.264) and WebM, and plays project assets or web links.
- Closing an app with the X button runs *On Application Close* logic, but delays are skipped and file writes are started without waiting for them.
- Exported apps need Microsoft Edge (or Chrome/Brave) on the computer that runs them.

## Troubleshooting

If something fails, please include the log file in your bug report:

- Editor: `%APPDATA%\NodeForge\nodeforge.log`
- Exported apps: `%LOCALAPPDATA%\NodeForge\logs\`

## Contributing

Bug reports and ideas are welcome. Please [open an issue](../../issues) and say what you did, what you expected and what happened instead.

## License

No license has been chosen yet. Add a `LICENSE` file and update this section before sharing the code more widely.
