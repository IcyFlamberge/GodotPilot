---
name: Godot Export
description: Export Godot 4.8 projects - export_presets.cfg, templates, headless export commands, per-platform notes (Windows/Linux/macOS/Web/Android), CI pipelines, and packaging .pck. Use when shipping or automating builds.
---

# Exporting (4.8)

## Prerequisites

- Export templates for the exact 4.8 version: Editor → Manage Export Templates,
  or place them in `%APPDATA%\Godot\export_templates\4.8.stable\` (Windows).
- A preset per platform in `export_presets.cfg` (Project → Export). The file is
  committed to VCS; secrets (keystores, API keys) are not.

## Headless export (the canonical CI form)

```sh
# import first on a fresh checkout
godot --headless --path . --import

godot --headless --path . --export-release "Windows Desktop" build/game.exe
godot --headless --path . --export-debug "Windows Desktop" build/game-debug.exe
godot --headless --path . --export-release "Linux" build/game.x86_64
godot --headless --path . --export-release "Web" build/web/index.html
godot --headless --path . --export-pack "Windows Desktop" build/game.pck
```

- Preset name must match `export_presets.cfg` exactly (quote spaces).
- Output directory must exist; relative paths resolve from the project dir.
- `--export-debug` implies `--import`.
- Missing templates fail with a clear error - install 4.8 templates.

Through the MCP: `export_project {preset, output, debug?, pack_only?}` and
`import_project` first. Always check `exit_code` and the tail of the output.

## Platform notes

- **Windows**: `.exe` + `.pck` (embed pck with the preset option for a single file).
- **Linux**: `.x86_64` (or `.arm64`); mark executable.
- **macOS**: requires the export template + codesigning/notarization for
  distribution; unsigned builds run with Gatekeeper warnings.
- **Web**: needs the web templates; serve over HTTP(S) with correct MIME types;
  SharedArrayBuffer/COOP-COEP headers if threads are enabled.
- **Android**: install build template
  (`--install-android-build-template`), keystore + SDK configured in Editor Settings.
- **iOS**: Xcode project output; sign in Xcode.

## Export settings that matter

- Filters: `export_presets.cfg` → include/exclude filters per preset; exclude
  `test/`, `docs/`, raw sources.
- Encryption: PCK encryption key (store outside VCS).
- Embed PCK vs separate PCK.
- Application icon, product name, version (Project Settings → Application).
- `application/config/features` should include the 4.8 tag.

## CI checklist

1. Pin the Godot version (4.8.stable).
2. Install templates in CI cache.
3. `--import` before export (imports `.godot/imported`).
4. Export all presets; keep artifacts.
5. Fail on non-zero exit or engine errors in output.
6. Smoke-run the exported binary where possible (headless server target).

## Verification

- Re-run the exported game (`--headless` for servers) and watch stderr.
- Check that resources referenced at runtime exist in the pack
  (`res://` paths that were excluded by filters are a classic failure).
