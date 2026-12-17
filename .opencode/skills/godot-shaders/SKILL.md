---
name: Godot Shaders
description: Write Godot 4.8 shaders - shader_type canvas_item/spatial/sky/fog/particles, uniforms, vertex/fragment functions, hints, render modes, and performance. Use for visual effects and material work.
---

# Shaders (4.8)

Shaders are separate programs attached to materials. Verify built-ins with
`docs_class` where available, and test visually with `capture`.

## Minimal templates

```glsl
// CanvasItem (2D / UI)
shader_type canvas_item;
uniform vec4 tint : source_color = vec4(1.0);
uniform float speed = 1.0;

void fragment() {
	vec4 tex = texture(TEXTURE, UV);
	COLOR = tex * tint;
}
```

```glsl
// Spatial (3D)
shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;
uniform vec4 albedo : source_color = vec4(1.0);
uniform sampler2D albedo_tex : source_color, filter_linear_mipmap;

void fragment() {
	ALBEDO = albedo.rgb * texture(albedo_tex, UV).rgb;
	ROUGHNESS = 0.5;
	METALLIC = 0.0;
}
```

## Shader types

`spatial`, `canvas_item`, `particles`, `sky`, `fog`.

## Key built-ins

- **spatial fragment**: `ALBEDO`, `METALLIC`, `ROUGHNESS`, `NORMAL_MAP`,
  `EMISSION`, `ALPHA`, `SSS_STRENGTH`; vertex: `VERTEX`, `NORMAL`, `UV`.
- **canvas_item fragment**: `COLOR`, `UV`, `TEXTURE`; vertex: `VERTEX`, `UV`.
- **Global**: `TIME`, `PI`, `TAU`, `SCREEN_UV`, `SCREEN_TEXTURE` (via
  `hint_screen_texture` uniform), `FRAGCOORD`, `MODEL_MATRIX` (spatial).
- `SCREEN_TEXTURE` is no longer a global in 4.x: declare
  `uniform sampler2D screen_texture : hint_screen_texture, repeat_disable, filter_nearest;`
  and sample it with `SCREEN_UV`.

## Uniform hints

`: source_color`, `: hint_range(0.0, 1.0)`, `: hint_normal`, `: hint_default_white`,
`: filter_linear_mipmap`, `: repeat_enable`, `: hint_screen_texture`,
`: hint_depth_texture`, `: hint_normal_roughness_texture`, `: hint_anisotropy`.

## Render modes worth knowing

`blend_add/mul/sub`, `unshaded`, `depth_test_disabled`, `cull_disabled`,
`depth_prepass_alpha`, `world_vertex_coords`, `skip_vertex_transform`,
`shadows_disabled`, `diffuse_lambert`, `specular_disabled`.

## Practical recipes

- **Dissolve**: noise texture thresholded by a `progress` uniform, discard
  fragments (`discard;`) below threshold, add edge emission.
- **Outline (2D)**: sample neighbors of `TEXTURE` in `fragment()`, expand alpha.
- **Flash white**: `COLOR.rgb = mix(COLOR.rgb, vec3(1.0), flash_amount);`
- **Water**: vertex sine displacement by `TIME`, plus normal perturbation.
- **Screen-space blur**: sample `hint_screen_texture` with offsets.

## Performance

- Prefer `canvas_item` over fullscreen 3D passes for 2D effects.
- Textures with mipmaps + anisotropy; avoid dependent texture reads in loops.
- Uniform branches cost; keep `if` conditions uniform-driven when possible.
- One material per effect, shared across instances.
- Profile with the GPU profiler; test on the target renderer
  (Forward+/Mobile/Compatibility have different limits).

## Applying shaders

- Create `ShaderMaterial` resources with `resource_create {type:"ShaderMaterial"}`
  after writing the `.gdshader` file; set `shader` to
  `{"resource":"res://shaders/x.gdshader"}` and params via `set`.
- Attach to `CanvasItem.material` / `MeshInstance3D.material_override` with
  `scene_apply`.
- Verify visually with `capture`; headless runs do not render shaders.
