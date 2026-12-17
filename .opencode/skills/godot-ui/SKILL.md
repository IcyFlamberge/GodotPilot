---
name: Godot UI
description: Build responsive Godot 4.8 user interfaces with Control nodes - anchors, containers, size flags, themes, focus/input handling, and scaling. Use for HUDs, menus, dialogs, and any Control-based scene.
---

# UI with Control (4.8)

## Layout model

- `Control` anchors to its parent rect. Prefer **containers** over manual
  anchors: `VBoxContainer`, `HBoxContainer`, `MarginContainer`, `GridContainer`,
  `PanelContainer`, `CenterContainer`, `ScrollContainer`, `AspectRatioContainer`.
- Direct children of a container are laid out by it: set
  `size_flags_horizontal/vertical` (`SIZE_EXPAND_FILL`) instead of `position`.
- Anchors (`anchor_left/right/top/bottom`) + offsets position non-container
  children. `set_anchors_preset(Control.PRESET_FULL_RECT)` for overlays.
- `custom_minimum_size` is the minimum; containers respect it.
- Scale the whole UI with Project Settings → `display/window/stretch/mode`
  (`canvas_items` recommended) and `stretch/aspect`.

## Scene structure

```
HUD (CanvasLayer)
└─ MarginContainer (anchors full rect, margins via theme constants)
   ├─ VBoxContainer
   │  ├─ Label  (score)
   │  └─ ProgressBar (health)
   └─ Button   (pause)
```

- Use `CanvasLayer` for HUDs so they ignore camera transforms.
- Menus: `Control` root scenes, shown via `change_scene_to_file` or as overlays.

## Themes

- Create a `Theme` resource (`.tres`) once, assign to the root Control
  (`theme` property) - it cascades to children.
- Set per-type defaults: `Theme.set_font_size("font_size", "Label", 24)`.
- Override per node only when necessary (`theme_override_*`).
- Use `StyleBoxFlat` for panels/buttons; `StyleBoxTexture` for art.
- Keep fonts imported with MSDF (`multichannel_signed_distance_field`) for
  crisp scaling.

## Input & focus

- Buttons handle Enter/Space automatically. Set `focus_neighbor_*` or let
  Godot's automatic focus traversal work; call `grab_focus()` on the first
  button when a dialog opens.
- `focus_mode`: `FOCUS_ALL` for interactive, `FOCUS_NONE` for labels.
- `mouse_filter`: `STOP` for interactive, `PASS` for layout-only, `IGNORE` for
  decorative overlays.
- `_gui_input(event)` for custom controls; `_unhandled_input` for shortcuts.
- Pause menus: `get_tree().paused = true` + `process_mode = PROCESS_MODE_WHEN_PAUSED`
  on the menu.

## Common nodes

`Label` (text), `RichTextLabel` (BBCode, docs!), `Button`/`TextureButton`,
`LineEdit`/`TextEdit`, `ProgressBar`, `TextureProgressBar`, `OptionButton`,
`ItemList`, `Tree`, `TabContainer`, `AnimationPlayer` for transitions.

## Responsive & accessible

- Test at multiple window sizes (`capture` with width/height).
- Minimum touch target 44x44.
- Do not encode meaning in color alone; add labels/icons.
- Use `tooltip_text` and `accessibility_name` (4.5+) where relevant.
- Respect `display/window/handheld/orientation` and safe areas on mobile.

## Animation

- `Tween`: `create_tween().tween_property(panel, "modulate:a", 1.0, 0.2)`.
- `AnimationPlayer` for authored UI sequences.
- Avoid animating layout properties in containers per frame; animate modulate,
  position offsets, scale on a wrapper.

## Verification

- `check_script`, then `run {headless:true, frames:10}` to catch nulls.
- `capture` at target resolutions for visual checks.
- Test focus order and pause behavior in a windowed run.
