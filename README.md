# Speed Edit

Edit with the keyboard and the mouse wheel — no clicking, no dragging.

Hold a key and roll the wheel over the image to move that slider. It's the fast
path for high-volume editing: one hand on the keyboard, one on the wheel, and you
never reach for a slider handle.

## How to use it

1. Open a photo in **Develop**.
2. **Hold** a bound key — for example `A` for Exposure.
3. **Roll the wheel** up to increase, down to decrease. A readout appears over the
   image showing the slider and its live value.
4. **Release** the key. The whole scrub lands as a single undo step.

Hold **Shift** while scrolling for fine steps: press the slider's key first, then
Shift. The wheel moves the slider anywhere over the image while the key is held.
A scrub always lands on the slider's own step, so the panel moves with the
photo; fine notches add up until they make a whole step.

## Default bindings

| Key | Slider      | Key | Slider      |
|-----|-------------|-----|-------------|
| `A` | Exposure    | `T` | Temperature |
| `Z` | Contrast    | `Y` | Tint        |
| `H` | Highlights  | `I` | Vibrance    |
| `L` | Shadows     | `C` | Saturation  |
| `W` | Whites      | `Q` | Clarity     |
| `N` | Blacks      | `E` | Dehaze      |
| `R` | Texture     |     |             |

These stay clear of Safelight's own bare keys and of other extensions' default
keys. Sharpening is also available to map.

## Configure it

**Preferences ▸ Speed Edit:**

- **Enable Speed Edit** — master on/off.
- **Show value readout on the image** — the on-canvas HUD while you scrub.
- **Invert wheel direction** — flip up/down.
- **Fine-step multiplier (Shift)** — how small a fine step is (default `0.2`).
- **Key bindings** — remap any key to any slider and set its step-per-notch.
  Click a key cell and press the key you want; pick the slider; tweak the step.
  A key another shortcut already uses is flagged, as in Preferences ▸ Shortcuts.

Each binding is also a shortcut in **Preferences ▸ Shortcuts** ("Scrub
Exposure", …), where it can be rebound or reset like any other.

The slider list also includes scrubbable sliders contributed by **other installed
extensions** (any float/int control with a declared range), when your Safelight
build exposes them. A binding to an extension that's since been removed simply
goes inert and is marked *unavailable* until it returns.

## How it behaves

- Each notch calls the **same** Develop control the built-in sliders use, so the
  panels and histogram update live as you scroll.
- Scrubs always move the **photo's own** sliders, even while a mask's Adjust
  tab is open: a mask's values are left alone.
- It's **view-and-value only**: it never touches the render path, thumbnails or
  export. What you scrub is exactly what you could have moved by hand.
- Safelight's own shortcuts come first: a key one of them uses never starts a
  scrub, and keys typed into a text field are left to the field.

## Languages

From 1.2.0, on Safelight 3.2.11 or newer, Preferences ▸ Speed Edit, the
readout and the shortcuts' names follow Safelight's language: English, French,
German, Simplified Chinese and Traditional Chinese. The translations are in
`locales/`, keyed by the English text. Another extension's slider keeps the
name that extension gives it, and Undo's step names stay in English, because
they are saved with the edit.

## Requirements

Safelight 3.2.11 or later, for the interface's language (`minAppVersion`
3.2.11); hold shortcuts came in 3.2.9.

## Licence

MIT — see [LICENSE](LICENSE).
