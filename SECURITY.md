# Security policy

## Supported versions

Only the latest release (currently `0.1.x`) receives security fixes.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private vulnerability reporting
on this repository (Security tab → "Report a vulnerability") and include:

- affected version and component,
- reproduction steps or a proof of concept,
- impact assessment,
- any suggested fix.

You can expect an initial response within a few days. The editor bridge binds
`127.0.0.1` only and requires a per-session token, but treat its descriptor file
(`.godot/godot_pilot/editor.json`) as a secret: it contains the token.
