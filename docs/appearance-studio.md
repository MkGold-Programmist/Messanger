# Appearance studio

The existing layout, CompWork mark, Silk login and authentication flow remain intact.

- 16 accent palettes (6 new); each new accent has distinct light/dark colors and tinted surfaces.
- 16 conversation styles (4 new): Atelier, Noir, Fjord and Iris.
- 12 wallpapers (3 new): Linen, Reflection and Architecture; CSS only.
- Settings previews for both modes and conversation shapes. Selection and keyboard focus are indicated without relying solely on hue.
- Existing account preferences and API fields are retained. The design whitelist accepts the new IDs; no database migration.
- No new packages, remote fonts, image fetches or continuous animations. Appearance CSS is static except for interaction transitions. Profile updates that do not change design/font/size no longer reapply style variables.

Verification: run npm test, npm run lint and npm run build in Frontend, and python -m pytest -q in Backend. Check desktop and mobile, both color modes, changing palette/style/wallpaper and reloading or signing in on another device. Contrast tests cover the six new base accent colors against white, not every rendered UI state.
