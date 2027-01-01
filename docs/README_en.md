# ModLattice 2

<div align="center">

<img src="/src/start/mark.svg" width="144" alt="ModLattice 2" />

**A desktop editor for Minecraft Bedrock add-ons and Java Edition mods**

[简体中文](/README.md) | English | [日本語](/docs/README_ja.md) | [Español](/docs/README_es.md) | [العربية](/docs/README_ar.md)

[![GitHub Stars](https://img.shields.io/github/stars/Yanxiyimengya/ModLattice2?style=flat&logo=github&label=Stars)](https://github.com/Yanxiyimengya/ModLattice2/stargazers)
[![Bilibili](https://img.shields.io/badge/Bilibili-烟汐忆梦_YM-FF8800.svg?style=flat-square)](https://space.bilibili.com/481430814)

</div>

ModLattice 2 is a mod editor for creating and editing Minecraft items, blocks and entities, along with their textures, models and scripts. It generates files for each target platform and checks them for compatibility.

Native MCP support lets external agents control the editor to develop mods.

## Quick start

1. Install Node.js 24. From the root of this repository, run `npm ci`, `npm run setup:electron` and [`npm start`](/docs/development.md) in order. The first launch builds the editor.
2. Select **New Project** on the home screen and enter a name, namespace and destination. To open an existing project, select **Open Project Folder** and choose the folder containing `modlattice.json`.
3. Add an item in **Project Resources** and configure its components in the **Inspector**. Save your changes and choose **Project → Export Package…** to select a target.

## Example

Drag a Bedrock model (`.geo.json`), its PNG texture and its animation file (`.animation.json`) into **Project Resources**. Open the animation and select a clip above the timeline. Press **Space** to play or pause, or drag the playhead to inspect a pose at any point. The screenshot shows the `idle` animation for a deer named Mosslight.

![Mosslight and its idle animation tracks in ModLattice 2](/docs/assets/mosslight.png)

## Format support

- **Bedrock Edition** — Behavior packs, resource packs, add-ons, worlds and world templates (`.mcpack`, `.mcaddon`, `.mcworld`, `.mctemplate`).
- **Java Edition** — [Choose the Minecraft version on export](java-versions.md). The 23 targets cover selected releases starting with Forge 1.12.2, Fabric 1.14.4 and NeoForge 1.20.1. See the compatibility table for feature limits and client test coverage.
- **Models and animations** — Bedrock geometry, bone keyframes and animation controllers.
- **Textures and audio** — Import PNG, TGA, JPEG, WebP, OGG and WAV files.
- **Scripts** — JavaScript and TypeScript. Press **Shift+F1** in the script editor to see the parameters and supported platforms for the member under the cursor.

## Donations

If you would like to support development, visit the [donation page](https://github.com/Yanxiyimengya/Donate).
