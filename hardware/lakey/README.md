# Lakey-compatible USB adapters

Some USB Morse adapters — the HAM CWUSB in **Lakey mode** (USB `34bf:ff0b`) is the one Morsey was developed against — present themselves to the computer as a plain **USB mouse**: the left contact is the left mouse button and the right contact is the right mouse button (closed = pressed, open = released). Morsey reads those standard browser mouse events directly, so there is **no driver, no serial port, no permission prompt and no connection step**. Any desktop browser works.

| Contact | Mouse button | Morsey contact |
|---|---|---|
| left (dit side) | left button | tip |
| right (dah side) | right button | ring |

Middle, back and forward buttons are ignored. **Reverse** in the keyer bar swaps the roles as usual, and the key type (straight, bug, iambic A/B) decides what the contacts mean, exactly as with any other input.

## Using it

1. Plug in the adapter in Lakey mode.
2. Pull up the keyer bar, choose **Input method → Lakey**, and pick your key type.
3. **Test the contacts.** Put the cursor inside the **Lakey capture area** and operate your key. The TIP / RING lights follow the contacts.
4. **Practise.** On the **Send** and **QSO** pages Lakey is live across the whole page, exactly like the keyboard keys — put the cursor anywhere that is not a control and key. Keep it away from buttons, links and sliders (see below). While Lakey is selected the bar also shows a **LAKEY INPUT** surface beside its status pills (on a narrow screen it wraps onto its own row); it shows live TIP/RING state and is the one place that keys on every page.

The choice is saved with your other settings. Choosing Lakey does not turn off keyboard, on-screen-key or USB-bridge input.

## What the mouse does

- On **Send and QSO** a press anywhere on the page keys, **except** on a real control (button, link, input, slider, tab, switch) or anywhere in the keyer bar: those keep ordinary mouse behaviour, so the on-screen keys, navigation and settings still click normally. On other pages only the capture surfaces key.
- A press on plain page background or inside a capture surface suppresses the browser's own mouse behaviour: no text selection, dragging or middle-click autoscroll, and the right-button context menu is cancelled on plain background (and for half a second after a ring release, since some platforms raise it after the button comes up). Those presses are keying contacts, not clicks.
- Middle, back and forward buttons are never touched.
- A **release** is honoured wherever the cursor is, so a closure that began inside never sticks if you drift out of the surface.
- Held contacts are released when you switch input method or key type, collapse or expand the panel (which swaps the surface), leave the page, switch tabs or windows, or the window loses focus.

## Limitations

- Mouse events cannot identify the device that produced them, so Morsey cannot show whether an adapter is "connected" — only that the cursor is in the capture area and that contacts are being seen. A real mouse works the same way and can be used to try the surface.
- The cursor must not rest on a control or in the keyer bar when you key — presses there are ordinary clicks (the capture surface in the bar is the exception). Window blur and a hidden tab release anything held.
- Touch screens synthesise mouse events, so a touch inside the surface keys the left contact.
- On Linux, Chrome fires `contextmenu` on right-button press; the surface cancels it. If your desktop environment grabs the right button for something else, test with the contact-test lights first.
- A single-lever paddle never closes both contacts at once, so squeeze behaviour is covered by unit tests rather than by this hardware.
