# GPT Studio

Build and inspect Roblox experiences from a Windows desktop chat. GPT Studio connects to an open Roblox Studio project, uses Codex or OpenRouter for the assistant, and can run Blender locally to create individual 3D assets.

[Download for Windows x64](https://github.com/asdodod/GPT-Studio/releases/latest) · [Русское руководство](README.ru.md) · [Build from source](#build-from-source)

![GPT Studio in dark mode](docs/studio.png)

## Get started

1. Download **GPTStudio-0.1.1-x64.zip** from [Releases](https://github.com/asdodod/GPT-Studio/releases/latest). To verify the download, compare the output of `Get-FileHash .\GPTStudio-0.1.1-x64.zip` in PowerShell with the published `SHA256SUMS.txt`. Extract the entire archive and open **GPT Studio.exe**.
2. Open **Settings**. Sign in with your own ChatGPT account through the bundled Codex CLI, or configure an OpenRouter API key and model under **Model providers**. For OpenRouter, choose a model that supports tool calls and structured output. Enable image input only if your model supports it.
3. Open a place in Roblox Studio. In the Assistant settings, enable **Studio as MCP server** under **MCP Servers**.
4. Click **Connect Studio** in GPT Studio. Choose a model below the message box and start a new chat.

Try a read-only request first.

> Inspect the current place. Find any blocked paths between spawn and the main building. Show me the problem areas before changing anything.

GPT Studio can edit the open place. Save a copy before large changes. Stopping a task leaves edits already applied in Studio intact.

## What you can do

- Plan environments, build structures, and inspect routes and geometry in Studio.
- Create Roblox interfaces, particle effects, character poses, and animations.
- Generate meshes, textures, and icons with a separate Blender installation. Preview models and animations in the asset gallery.
- Review screenshots, console output, tool activity, and playtest results in the same chat.
- Assemble short videos with narration, timed captions, and local rendering. Video export requires FFmpeg and FFprobe on your PATH.

## Accounts and data

The Windows package includes the Codex CLI. It contains no signed-in account. The CLI can reuse an existing local login. Model access and usage limits depend on your provider. You can supply an OpenRouter key through Settings or `OPENROUTER_API_KEY`.

Chat history and generated assets are stored under `%APPDATA%\gpt-studio`. Prompts, attachments, and relevant tool results may be sent to the selected provider. Optional voice services use your own credentials. Uninstalling the app preserves local data.

## Build from source

Use Windows x64 and Node.js 22.12 or later. Install Roblox Studio and Blender separately if you need their integrations.

```powershell
npm ci
npm run prepare:viewer
npm run prepare:codex
npm start
```

Run `npm test` for the automated test suite. Run `npm run smoke` for desktop integration checks in an isolated profile. The smoke test uses the clipboard and restores its previous contents.

```powershell
npm run release:windows
```

The Windows installer, portable ZIP, and SHA-256 checksums are written to `.data/release`. The build verifies the package contents before reporting success.

## License

GPT Studio is an independent project under the [MIT License](LICENSE). It is not an official OpenAI or Roblox product. See [third-party notices](licenses/) for bundled components.
