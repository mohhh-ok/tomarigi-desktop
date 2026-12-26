# Language

- UI text is generated from `scripts/locales` into `public/_locales` (and English also into `src/lib/en-messages.json`, which code imports), and every locale is checked to have the same keys
- The app is English-based. UI text comes from the locale files (English fallback). The menu bar menu is Japanese when the system language is Japanese and English otherwise. The debug log screen and mock mode are English only
