# Morsey — Gamified CW Trainer

**Live at [morsey.net](https://morsey.net/)** — installable as a PWA, works offline.

A modern, dark-mode morse code (CW) trainer for amateur radio operators. Built with **Nuxt 4**, **Nuxt UI**, and **Tailwind CSS** — no backend, no accounts, everything runs in your browser and persists to `localStorage`.

## Training method

Morsey implements the two techniques the CW community considers non-negotiable:

- **Koch method** — you start with only two characters (K and M) played at *full character speed*, so you learn each character's rhythm rather than counting dits and dahs. A new character is added only when you hold **90% accuracy over your last 30 answers** (the same threshold LCWO uses). Order follows the standard LCWO Koch sequence across 41 characters (A–Z, 0–9, `.` `,` `?` `/` `=`).
- **Farnsworth timing** — characters are keyed at 20 WPM by default while the spacing between characters/words is stretched per the ARRL Farnsworth standard, giving you thinking time that shrinks as you raise your effective speed.

On top of that, training is **gamified**: XP with levels, answer combos, a daily practice streak, adaptive drilling (missed characters and phrases appear more often), and a progressive unlock map.

## Modules

| Module | What it trains |
|---|---|
| **Koch Trainer** (`/learn`) | Receiving single characters (Listen & Choose grid or keyboard), 5-character copy groups, whole **words** (top-100 English + ham shorthand, filtered to your unlocked letters), and realistic **callsigns** built from real ITU country prefixes |
| **Ham Phrases** (`/phrases`) | Q-signals, prosigns (`AR`, `SK`, `BT`…), RST reports (`599`, `5NN`, `559`), and CW shorthand (`CQ`, `UR`, `73`, `QTH`, `DX`…) across six progressive tiers with mastery tracking |
| **Sending Practice** (`/send`) | Keying with any key type — decoded in real time, validated against target characters/phrases, and graded by a **fist analysis** report (dah:dit weight vs the ideal 3:1, element-length consistency) |
| **Stream Decoding** (`/decode`) | A live over-the-air CW terminal: feed it the rig's audio (aux / line-in, USB sound card, or a microphone at the speaker) and it prints what it hears while passing the audio through to your headphones, levelled so transmit sidetone and receive audio sit at the same volume. Spectrum display with click-to-tune passband, adaptive threshold with floor/threshold/peak meter, speed tracking, prosigns as chips, WAV recorder. Synthesized test clips (clean → hand-sent → noisy → QSB → QRM → weak) ship as WAVs under `public/samples/cw/` for the file source and drive the decoder test suite |
| **QSO Simulator** (`/qso`) | A complete scripted first contact: copy a CQ call, answer with your callsign, copy the RST/name/QTH exchange (sent twice, as on the air), key your half, and copy the 73/`SK` sign-off. Receive-only mode available |
| **Stats** (`/stats`) | Per-character accuracy heatmap in Koch order and a 30-day activity chart (answers or XP per day) |
| **Reference** (`/reference` + nav overlay) | Searchable legend of every character, prosign, and abbreviation — also opens as a slideover from any page (search by text, meaning, or pattern like `.-`), with one-click audio |

## The keyer bar

A radio-style control bar sits at the bottom of every page — collapsed it shows lit status pills (key type, REV, WPM, tone, band conditions, input method, TX); pulled up it's the rig menu:

- **Key type**: straight key (also bugs and sideswipers — they make their own timing) or paddle, single- or dual-lever, with iambic B (Curtis-B memory, the default) or A, and a dit/dah swap. The hardware is always a dumb contact passthrough; this setting decides what the contacts mean, exactly like an HF transceiver's keyer menu.
- **Band conditions**: simulated **QRN** (receiver-filtered atmospheric noise), **QSB** (slow fading), and **QRM** (a weaker off-frequency station) applied to receive training — train through the noise like the G4FON tradition.
- **Input method**: Keyboard (also VBand adapters), **Lakey adapter**, or Pico bridge. Keyboard keys, the on-screen keys and a connected bridge always work whatever is selected (a connected bridge keeps its lit Pico pill); Lakey listens only while selected, because it shares the mouse. Keyboard shows the key mappings and TIP/RING contact-test LEDs. Lakey shows a capture area (see [`hardware/lakey/`](hardware/lakey/README.md)). Pico bridge has connect, the LEDs, bridge-ready status and an event counter for wiring-day debugging. The choice is saved with your settings.

## Hardware support

- **Radio audio in** (`/decode`): any transceiver's headphone / line-out into the computer's line-in or a USB sound card. The browser's voice processing (AGC, noise suppression, echo cancellation) is switched off for the capture, so the keyed tone arrives intact. Set the decoder's centre pitch to the rig's CW pitch (700 Hz on a QMX).

- **Lakey-compatible USB adapters** (mouse-emulating, e.g. the HAM CWUSB in Lakey mode) work with the Lakey adapter input method — no driver, serial port or connection step. See [`hardware/lakey/`](hardware/lakey/README.md).
- **USB adapters that emulate a keyboard** (VBand-style) work out of the box with the default Keyboard input method: `[` / `]` or Left/Right `Ctrl` for a paddle, `Space` for a straight key.
- **Pico key bridge** (`hardware/pico-bridge/`): any key → 3.5 mm TRS → Raspberry Pi Pico → USB serial, read through the **Web Serial API** (Chrome/Edge). **Linux users:** the port is `root:dialout` by default, so see the one-time [Linux setup](hardware/pico-bridge/README.md#linux-setup) (udev rule or `dialout` group + reboot) before hitting CONNECT.
- No hardware? Use `Space` as a straight key, `[` / `]` (or Left/Right `Ctrl`) as paddles, or the on-screen touch key.

The audio engine is the native **Web Audio API** — a pure sine sidetone (700 Hz default, adjustable) with 5 ms gain ramps so it never clicks.

Morsey is also an installable **PWA**: every page and asset is precached by a service worker, so the whole trainer works offline once loaded.

## Development

```bash
pnpm install
pnpm dev            # http://localhost:3000
pnpm run generate   # static build in .output/public
pnpm test           # keyer engine + CW decoder test suites
```

## Deployment

Merges to `main` run the same checks as a pull request and then deploy to **GitHub Pages** via `.github/workflows/deploy.yml` (static `nuxt build --preset github_pages`, served from the custom domain **morsey.net**). One-time setup: in the repo settings, set **Pages → Source → GitHub Actions** and the custom domain.

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers the setup and the checks a pull request has to pass.

## License

Morsey is free software, licensed under the **GNU Affero General Public License v3.0 or later** (see [LICENSE](LICENSE)). You may use, study, share and modify it. If you distribute a modified version, or run one for other people to use over a network, you must make your modified source available under the same license. This keeps Morsey free for everyone downstream.

73 · DE MORSEY
