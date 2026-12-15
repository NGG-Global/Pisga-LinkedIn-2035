# Ploni font files (not in the repository)

Ploni is a licensed font (NGG holds the licence). This repository is public, so
the `.otf` files are deliberately **not** committed.

To use Ploni in a deployment whose font licence covers web embedding:

1. Copy `PloniLight.otf`, `PloniRegular.otf`, `PloniMedium.otf` and `PloniBold.otf`
   into this folder on the build machine (they are git-ignored).
2. Set `VITE_PLONI_FONT_BASE_URL=/fonts` in the build environment.

Without these two steps the app uses the open-source Assistant font, which is
bundled with the build.
