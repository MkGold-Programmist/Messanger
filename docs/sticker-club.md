# CompWork sticker club

56 new built-in vector stickers: 16 team mascot, 16 work reactions, 12 manga-style chibi reactions, 12 comic office memes. These are original stylized illustrations, not photographs or licensed celebrity portraits. The speech bubble mascot and the W badge derive from the existing CompWork logo. The original 24 Bastik stickers, corporate uploaded packs and their stable references remain available.

The picker supports search by Russian phrases, emoji and keywords, pack filters, recent stickers and separate accessible favorite controls. Existing server namespace and authentication rules are reused. No additional packages, third-party image requests or database migrations. New graphics are static SVG components with interaction motion in the picker, not animated sticker files.

The idle chat screen retains the selected wallpaper and ConversationArt, with a small branded glass surface, working navigation, search shortcut, actual unread count and pending approval link. Mobile chat routing remains unchanged.

Verification: npm test, npm run lint, npm run build in Frontend; python -m pytest -q in Backend. Review the picker and idle screen on desktop/mobile and in both themes.
