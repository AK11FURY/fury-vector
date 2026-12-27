# FURY Vector

A free Windows app that turns logos and artwork into clean, editable vectors. It runs on your own computer: no upload, no account, no internet connection needed.

**[Download](https://fury-vector.vercel.app/en/download/)** · [Website](https://fury-vector.vercel.app/en/) · [العربية](https://fury-vector.vercel.app/) · [Support the app](https://buymeacoffee.com/bP6C1Kj)

![The original pixels on the left of the line, the vector on the right](docs/compare.webp)

## What it does

- Traces PNG, JPG, WebP, BMP, GIF, TIFF and PSD images, and finds the right settings by itself.
- Compares the result with the original under a line you can drag.
- Edits the drawing: points, colors, strokes, layers, shapes, pen, and joining or cutting shapes.
- Adds text in any font on your computer, Arabic included, as vector shapes.
- Exports SVG, PDF, EPS, AI, DXF, EMF, PNG and JPG.
- Converts many images one after another.
- Works in English and Arabic, light and dark.
- Tells you when there is a new version. For this it asks the website for the latest version number and nothing else. You can turn it off in Settings.

![The points of a shape, ready to move](docs/points.webp)

It works best on logos and artwork with clear colors. Photographs convert too, but soft gradients come out rougher.

## Install

You need 64-bit Windows 10 (version 1809 or later) or Windows 11, with Edge or Chrome.

Windows shows a warning when you open the setup file, because it is not digitally signed yet. Choose **More info**, then **Run anyway**.

## Build it

You need the .NET 10 SDK and Node.js. The interface tests also need Edge, and the setup file needs Inno Setup 6.

```
node --test
dotnet publish -c Release --self-contained false -o dist
powershell -ExecutionPolicy Bypass -File installer\build.ps1
```

The last line makes `installer\FURY-Vector-Setup.exe`.

## How the code is laid out

| File | What it does |
| --- | --- |
| `wwwroot/engine.js` | The vector engine: finds the shapes and fits long curves and sharp corners |
| `wwwroot/refine.js`, `worker.js` | High-accuracy mode, on all processor cores |
| `wwwroot/export.js` | SVG, PDF, EPS, AI, DXF and EMF writers |
| `wwwroot/edit.js`, `geometry.js` | The editable drawing: selection, undo, pen, shapes, points, joining and cutting |
| `wwwroot/app.js`, `ui.js`, `text.js` | The interface and its words in both languages |
| `wwwroot/upload.js`, `sound.js`, `psd.js` | The drop zone, the sounds, and PSD reading |
| `Program.cs` | The Windows host: opens the window, reads more image types, turns text into outlines |

No JavaScript packages are used.

## Rights

Copyright © 2026 FURY Devs. All rights reserved. The code is here to read; it has no open-source license yet, so please ask before you reuse it.

Parts by others, under the MIT License: icons from [Heroicons](https://github.com/tailwindlabs/heroicons) (Tailwind Labs, Inc.), a loader by kennyotsu (kotsu), and a drop zone from [Transitions.dev](https://transitions.dev/). See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

FURY Vector is an independent work. It contains no code or assets from Vector Magic.
