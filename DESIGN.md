---
# Read this file before changing anything in src/ or index.html. Agent entry point: AGENTS.md.
#
# Contents
#   Front matter (this block): the token values, in this order
#     colors       the scales, then the roles in dark, then the roles light points elsewhere (-light)
#     typography   seven text styles and the wordmark
#     rounded      none, sm, md, full
#     spacing      the base-4 scale, the three density steps, control and list item heights, the measure of text, the widths of a dialog, the poster's width
#     components   resting values for each component and its states
#   Prose (after the closing ---): the rules, one "## " heading each
#     Overview            what the app is, dark first, scales and roles, how tokens are named
#     Colors              surfaces, text, violet, status, oklch only, contrast targets
#     Typography          seven styles picked by what the text is, and the wordmark
#     Layout              spacing by density, gap over padding, the three flows, edge to edge, grid not flex, the split, control height, footers
#     Elevation & Depth   flat surfaces, the one shadow, named layers
#     Shapes              radii, edges, the focus ring
#     Components          scoped styles, shared states, then each component by name
#     Do's and Don'ts     the short list to check a change against
version: alpha
name: Organtic
description: A desktop tool that renames and files media. Dense, flat, keyboard friendly, dark first.
colors:
  neutral-12: "oklch(12% 0.010 290)"
  neutral-17: "oklch(17% 0.011 290)"
  neutral-22: "oklch(22% 0.015 290)"
  neutral-27: "oklch(27% 0.019 290)"
  neutral-33: "oklch(33% 0.021 290)"
  neutral-45: "oklch(45% 0.022 290)"
  neutral-56: "oklch(56% 0.023 290)"
  neutral-71: "oklch(71% 0.017 290)"
  neutral-82: "oklch(82% 0.013 290)"
  neutral-91: "oklch(91% 0.008 290)"
  neutral-95: "oklch(95% 0.005 290)"
  neutral-100: "oklch(100% 0 0)"
  violet-33: "oklch(33% 0.135 276)"
  violet-42: "oklch(42% 0.25 276)"
  violet-48: "oklch(48% 0.25 276)"
  violet-53: "oklch(53% 0.25 276)"
  violet-60: "oklch(60% 0.13 276)"
  violet-71: "oklch(71% 0.145 276)"
  violet-88: "oklch(88% 0.056 276)"
  green-30: "oklch(30% 0.055 164)"
  green-38: "oklch(38% 0.071 164)"
  green-48: "oklch(48% 0.098 164)"
  green-80: "oklch(80% 0.115 164)"
  green-84: "oklch(84% 0.095 164)"
  green-89: "oklch(89% 0.06 164)"
  amber-30: "oklch(30% 0.055 74)"
  amber-38: "oklch(38% 0.071 74)"
  amber-48: "oklch(48% 0.097 74)"
  amber-80: "oklch(80% 0.115 74)"
  amber-84: "oklch(84% 0.095 74)"
  amber-89: "oklch(89% 0.06 74)"
  red-30: "oklch(30% 0.09 20)"
  red-38: "oklch(38% 0.104 20)"
  red-48: "oklch(48% 0.17 20)"
  red-60: "oklch(60% 0.12 20)"
  red-80: "oklch(80% 0.1 20)"
  red-84: "oklch(84% 0.075 20)"
  red-89: "oklch(89% 0.049 20)"
  surface-app: "{colors.neutral-27}"
  surface-collection: "{colors.neutral-22}"
  surface-item: "{colors.neutral-17}"
  surface-control: "{colors.neutral-22}"
  surface-popup: "{colors.neutral-27}"
  text-main: "{colors.neutral-95}"
  text-supporting: "{colors.neutral-82}"
  text-quiet: "{colors.neutral-71}"
  text-link: "{colors.violet-71}"
  outline-control: "{colors.neutral-56}"
  outline-control-strong: "{colors.neutral-71}"
  outline-area: "{colors.neutral-33}"
  outline-action: "{colors.violet-60}"
  tint-choice: "oklch(53% 0.25 276 / 0.16)"
  tint-action: "oklch(53% 0.25 276 / 0.3)"
  tint-action-pressed: "oklch(53% 0.25 276 / 0.48)"
  outline-remove: "{colors.red-60}"
  outline-remove-strong: "{colors.red-80}"
  tint-remove: "oklch(48% 0.17 20 / 0.4)"
  tint-remove-pressed: "oklch(48% 0.17 20 / 0.58)"
  tint-on-error: "oklch(89% 0.049 20 / 0.16)"
  tint-on-error-pressed: "oklch(89% 0.049 20 / 0.26)"
  tint-on-warning: "oklch(89% 0.06 74 / 0.16)"
  tint-on-warning-pressed: "oklch(89% 0.06 74 / 0.26)"
  action: "{colors.violet-48}"
  action-hover: "{colors.violet-53}"
  action-pressed: "{colors.violet-42}"
  on-action: "{colors.neutral-100}"
  here: "{colors.violet-33}"
  here-edge: "{colors.violet-71}"
  focus: "{colors.violet-71}"
  progress: "{colors.violet-71}"
  success: "{colors.green-38}"
  on-success: "{colors.green-89}"
  text-success: "{colors.green-80}"
  warning: "{colors.amber-38}"
  on-warning: "{colors.amber-89}"
  text-warning: "{colors.amber-80}"
  error: "{colors.red-38}"
  on-error: "{colors.red-89}"
  text-error: "{colors.red-80}"
  waiting: "{colors.neutral-33}"
  on-waiting: "{colors.neutral-82}"
  hover: "oklch(95% 0.005 290 / 0.06)"
  pressed: "oklch(95% 0.005 290 / 0.12)"
  scrim: "oklch(12% 0.010 290 / 0.55)"
  shadow: "oklch(12% 0.010 290 / 0.35)"
  surface-app-light: "{colors.neutral-91}"
  surface-collection-light: "{colors.neutral-95}"
  surface-item-light: "{colors.neutral-100}"
  surface-control-light: "{colors.neutral-95}"
  surface-popup-light: "{colors.neutral-100}"
  text-main-light: "{colors.neutral-17}"
  text-supporting-light: "{colors.neutral-33}"
  text-quiet-light: "{colors.neutral-45}"
  text-link-light: "{colors.violet-48}"
  outline-control-strong-light: "{colors.neutral-45}"
  outline-area-light: "{colors.neutral-82}"
  outline-action-light: "{colors.violet-48}"
  tint-choice-light: "oklch(53% 0.25 276 / 0.07)"
  tint-action-light: "oklch(53% 0.25 276 / 0.14)"
  tint-action-pressed-light: "oklch(53% 0.25 276 / 0.24)"
  outline-remove-strong-light: "{colors.red-48}"
  tint-remove-light: "oklch(84% 0.075 20 / 0.4)"
  tint-remove-pressed-light: "oklch(84% 0.075 20 / 0.6)"
  tint-on-error-light: "oklch(30% 0.09 20 / 0.16)"
  tint-on-error-pressed-light: "oklch(30% 0.09 20 / 0.26)"
  tint-on-warning-light: "oklch(30% 0.055 74 / 0.16)"
  tint-on-warning-pressed-light: "oklch(30% 0.055 74 / 0.26)"
  here-light: "{colors.violet-88}"
  here-edge-light: "{colors.violet-48}"
  focus-light: "{colors.violet-48}"
  progress-light: "{colors.violet-48}"
  success-light: "{colors.green-84}"
  on-success-light: "{colors.green-30}"
  text-success-light: "{colors.green-48}"
  warning-light: "{colors.amber-84}"
  on-warning-light: "{colors.amber-30}"
  text-warning-light: "{colors.amber-48}"
  error-light: "{colors.red-84}"
  on-error-light: "{colors.red-30}"
  text-error-light: "{colors.red-48}"
  waiting-light: "{colors.neutral-82}"
  on-waiting-light: "{colors.neutral-33}"
  hover-light: "oklch(17% 0.011 290 / 0.06)"
  pressed-light: "oklch(17% 0.011 290 / 0.12)"
typography:
  title:
    fontFamily: Red Hat Text
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.3
  heading:
    fontFamily: Red Hat Text
    fontSize: 15px
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: Red Hat Text
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: Red Hat Text
    fontSize: 15px
    fontWeight: 500
    lineHeight: 1.4
  detail:
    fontFamily: Red Hat Text
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.4
  small:
    fontFamily: Red Hat Text
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.4
  code:
    fontFamily: Red Hat Mono
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.5
  wordmark:
    fontFamily: Readex Pro
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.2
rounded:
  none: 0px
  sm: 4px
  md: 6px
  full: 999px
spacing:
  2xs: 2px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
  3xl: 40px
  surface: 16px
  nested: 8px
  dense: 4px
  control: 32px
  control-sm: 24px
  list-item: 62px
  row: 32px
  measure: 800px
  dialog: 400px
  dialog-reading: 640px
  poster: 84px
components:
  button:
    backgroundColor: "{colors.surface-item}"
    textColor: "{colors.text-main}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "{spacing.control}"
    padding: 0 12px
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "{spacing.control}"
    padding: 0 12px
  button-primary-hover:
    backgroundColor: "{colors.action-hover}"
    textColor: "{colors.on-action}"
  button-primary-pressed:
    backgroundColor: "{colors.action-pressed}"
    textColor: "{colors.on-action}"
  button-quiet:
    backgroundColor: "{colors.surface-item}"
    textColor: "{colors.text-supporting}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "{spacing.control}"
    padding: 0 8px
  button-hover:
    backgroundColor: "{colors.tint-action}"
    textColor: "{colors.text-main}"
  button-pressed:
    backgroundColor: "{colors.tint-action-pressed}"
    textColor: "{colors.text-main}"
  button-removes:
    backgroundColor: "{colors.surface-item}"
    textColor: "{colors.text-error}"
  button-removes-hover:
    backgroundColor: "{colors.tint-remove}"
    textColor: "{colors.text-error}"
  button-removes-pressed:
    backgroundColor: "{colors.tint-remove-pressed}"
    textColor: "{colors.text-error}"
  button-small:
    backgroundColor: "{colors.surface-item}"
    textColor: "{colors.text-main}"
    typography: "{typography.detail}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
    padding: 0 8px
  input:
    backgroundColor: "{colors.surface-control}"
    textColor: "{colors.text-main}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "{spacing.control}"
    padding: 0 12px
  input-small:
    backgroundColor: "{colors.surface-control}"
    textColor: "{colors.text-main}"
    typography: "{typography.detail}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
    padding: 0 8px
  checkbox:
    backgroundColor: "{colors.surface-control}"
    rounded: "{rounded.sm}"
    size: 16px
  checkbox-checked:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
  tab:
    backgroundColor: "{colors.surface-app}"
    textColor: "{colors.text-supporting}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "{spacing.control}"
    padding: 0 8px
  tab-current:
    backgroundColor: "{colors.here}"
    textColor: "{colors.text-main}"
  segment:
    backgroundColor: "{colors.surface-item}"
    textColor: "{colors.text-supporting}"
    typography: "{typography.label}"
    height: "{spacing.control}"
    padding: 0 12px
  segment-on:
    backgroundColor: "{colors.here}"
    textColor: "{colors.text-main}"
  list-item:
    backgroundColor: "{colors.surface-collection}"
    textColor: "{colors.text-main}"
    typography: "{typography.heading}"
    padding: 8px 16px
  list-item-current:
    backgroundColor: "{colors.here}"
    textColor: "{colors.text-main}"
  tone-success:
    backgroundColor: "{colors.success}"
    textColor: "{colors.on-success}"
  tone-warning:
    backgroundColor: "{colors.warning}"
    textColor: "{colors.on-warning}"
  tone-error:
    backgroundColor: "{colors.error}"
    textColor: "{colors.on-error}"
  tone-waiting:
    backgroundColor: "{colors.waiting}"
    textColor: "{colors.on-waiting}"
  pill:
    backgroundColor: "{colors.waiting}"
    textColor: "{colors.on-waiting}"
    typography: "{typography.small}"
    rounded: "{rounded.full}"
    padding: 2px 8px
  tag-kind:
    backgroundColor: "{colors.surface-item}"
    textColor: "{colors.text-quiet}"
    typography: "{typography.code}"
    rounded: "{rounded.sm}"
    padding: 4px
  banner:
    backgroundColor: "{colors.waiting}"
    textColor: "{colors.on-waiting}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: 8px 16px
  match-card:
    backgroundColor: "{colors.surface-control}"
    textColor: "{colors.text-main}"
    typography: "{typography.heading}"
    rounded: "{rounded.md}"
    padding: 8px 8px 8px 12px
  match-card-chosen:
    backgroundColor: "{colors.here}"
    textColor: "{colors.text-main}"
  popover:
    backgroundColor: "{colors.surface-popup}"
    textColor: "{colors.text-main}"
    rounded: "{rounded.md}"
    padding: 4px
  dialog:
    backgroundColor: "{colors.surface-popup}"
    textColor: "{colors.text-main}"
    rounded: "{rounded.md}"
    padding: 16px
  state-layer-hover:
    backgroundColor: "{colors.hover}"
  state-layer-pressed:
    backgroundColor: "{colors.pressed}"
  keycap:
    backgroundColor: "{colors.surface-control}"
    textColor: "{colors.text-main}"
    typography: "{typography.code}"
    rounded: "{rounded.sm}"
    padding: 4px 8px
---

# Organtic

## Overview

Organtic is a desktop app for renaming and filing media. People use it in a window that is often short, to work through long lists. The interface is dense, flat and quiet: a list on the left, the selected item in full on the right, and one clear next action.

Vertical space is the scarcest thing in the app. Every rule below prefers the choice that keeps rows short and the window still. The window itself never scrolls; only lists do.

Tokens come in two tiers. A **scale** holds raw oklch values, and each step is named by its lightness: `neutral-22`, `violet-48`. A **role** says what a colour is for and points at a step: `surface-item`, `text-supporting`. A component uses roles only, never a step and never a raw value. A token of a component's own exists only where the value belongs to that component alone, such as the width of a poster.

Dark is the design. Every role is set to its dark step on `:root`, and every screen is designed and reviewed in dark. Light is derived afterwards: under `prefers-color-scheme: light` the same roles point at other steps (the names with a `-light` suffix above; a role with none keeps its dark step), and must hold the same contrast.

Token names here and CSS variable names are the same word with a prefix for its kind: `--neutral-22`, `--color-text-main`, `--font-detail`, `--space-md`, `--radius-md`, `--size-control`. A value that is not a token does not appear in a component rule.

## Colors

There are five scales. **Neutral** sits on hue 290 with very little chroma, a little more in the middle than at the ends. **Violet** is hue 276. **Green** is 164, **amber** 74 and **red** 20. A new step keeps its scale's hue and is named by its lightness; add one only when a role needs it.

**Surfaces say whose an area is.** The app has three levels, and each has a grey of its own:

- `surface-app` is the app's own frame: the top bar and a step's footer.
- `surface-collection` is the list a person works through.
- `surface-item` is the one thing they are working on, and the window behind everything. It stands furthest from the frame: the darkest grey in dark, white in light.

Two more surfaces sit on those. `surface-control` is something set into an area: a match card, an input, a tick box, a key cap. `surface-popup` is something over the page: a menu, a dialog, a tooltip, a floating bar. A button takes no surface; it shows the one it is on.

**Text has three levels, by how much it matters to the task.** `text-main` is what a person is working on: names, new file names, headings. `text-supporting` is what helps them decide: a status, a match's description, the current file name. `text-quiet` is what they can skip once they know the app: column headings, steps not reached, the hint in an empty field. Quiet text never sits on `here`.

**Violet means where you are and what to do next, and nothing else.**

- `action` is the fill of the primary button, a ticked box and the current step's badge, with `on-action` on it. It has a hover and a pressed step.
- `here` is the tint of whatever is on: the selected row, the current tab, the option picked in a set, the match in use. `here-edge` is the line around it, and the underline of a list view.
- `tint-action` and `outline-action` are a button under the pointer: a tint laid over it and the edge that goes with it.
- `tint-choice` is a tab, a step or an option of a set under the pointer. It is half as strong, so what could be picked never looks like what is on.
- `focus`, `progress` and `text-link` are the focus ring, a progress bar and a link to a web page.

That a match is only suggested, and a notice, are not violet. The match a group uses is, suggested or confirmed: it is where you are.

**Status colour is for a problem or for something done.** Green is done, amber wants a look while the work can go on, red has failed or cannot go on without a person. What only waits, such as Suggested, Looking up or Ready, is grey: `waiting`. Nothing is green before it has happened, and what a person stopped themselves is amber, not red. Each status has a fill (`success`), the text on that fill (`on-success`) and its text on a plain surface (`text-success`). One fill serves a count, a pill and a banner alike.

Red is also what a button that removes something is drawn in: `text-error` words, an `outline-remove` edge, and `tint-remove` under the pointer. It is never a red fill, so it does not look like a problem.

**Edges.** `outline-control` bounds anything a person acts on. `outline-action` is that edge under the pointer. `outline-control-strong` is the edge at rest where the control sits on a tint or a status fill. `outline-area` is the line between areas and rows, and the progress track; nothing depends on seeing it.

**The rest.** `hover` and `pressed` are the main text colour at 6% and 12%: layers, laid over whatever a row or field sits on, never fills in their own right. A button, a tab and an option have tints in violet instead. `scrim` and `shadow` are one near black at two strengths.

Every colour is written in `oklch()`. A colour with transparency uses the slash form, and one derived from a step uses relative syntax, `oklch(from var(--neutral-95) l c h / .06)`. The one place a hex value remains is the Electron window's `backgroundColor`, which does not accept oklch and mirrors `surface-item` in dark. Hex, `rgb()`, `hsl()` and named colours do not appear in the stylesheet or in markup. Values stay inside the sRGB gamut.

Contrast targets follow WCAG 2.2 AA. Text holds 4.5:1. An edge or a fill holds 3:1 where it is the only way to recognise a control or its state. A button known by its label does not need it, so the primary button has no visible border; it keeps a transparent one, which forced colours draw. The `here` tint is under 3:1 against its neighbours, so it always comes with `here-edge`.

## Typography

Two families. **Red Hat Text** is everything that is prose or a label. **Red Hat Mono** is for a file name, a path, a code or a count.

Seven styles, each picked by what the text is, not by how it should look. A style carries its size, weight and line height together, and a component never sets any of them apart. A line height of 1 is the one exception, for a single line centred in a badge, tag, key cap or count.

- `title` 18px, semibold: the selected item's title, the heading of a page with no list, a summary number.
- `heading` 15px, semibold: a name in a list or on a card, a section's heading.
- `body` 15px: longer text, and what is typed in a field.
- `label` 15px, medium: buttons, tabs, steps, list views.
- `detail` 14px: statuses, descriptions, field names, hints, notes, what a match card says under its title.
- `small` 12px, medium: column headings, pills.
- `code` 13px, medium, mono: file names, paths, codes, counts, key caps.

Nothing is in capitals for its style and nothing is tracked. State does not change a weight: the current step and the active list view are told apart by colour, a badge or a rule.

The wordmark is set in Readex Pro. It is a logo, not a text style, and the face is used nowhere else.

## Layout

Spacing is a scale on a base of 4: 2, 4, 8, 12, 16, 24, 32, 40. When a design calls for a value between two steps, round down on the vertical axis and up on the horizontal one.

Space follows density: the deeper something is nested, the closer it sits to its neighbours. Three steps of the scale carry this, each with a name of its own.

- `surface` 16px is the default: the padding inside every area and dialog, and the gap between sections and between the blocks of a page. One value throughout, so content starts and ends on the same lines from the top bar to the footer.
- `nested` 8px is anything further in: the controls of a row, the parts of a section, a name standing before its field.
- `dense` 4px is the exception: a tight cluster of buttons or tabs, a label over the thing it names, a field and the line under it, the two lines of a list item.

A bar takes the nested step above and below. The drop zone, which is one large target, takes 24px from the plain scale.

The gap between things and the padding of a container use one of these three. The plain scale (12px in a button or input, 2px in a pill) is for the inside of a control. Space comes from `gap` first, then `padding`. Margin is not used for spacing; the stylesheet clears the browser's own margins once and sets none. A pane has no padding of its own: each of its sections pads itself, and a list, which runs edge to edge, pads its rows, so nothing needs a negative margin.

Page structure and scroll regions are built with CSS grid and `overflow`, as are the header, item header, footer, banner and field. Flex is for content flow inside a component: a wrapping row of buttons, a run of pills. The region that fills takes `minmax(0, 1fr)`; the list inside it scrolls.

**Actions go with the flow they move.** The app has three, and each has its own area and surface. The *app* flow is the steps: going forward or back sits in the top bar and the footer, so Clear queue is there, as a way back. The *collection* flow is everything being worked through on a screen: adding to it, filtering it and acting on many at once sit on the list. The *item* flow is the one selected: its actions sit in its own header.

**Areas run edge to edge**, with no gap, border or radius around them, only a line in the area outline between one and the next. A list starts on the rule above it, one that fills the item pane runs down to the footer, and messages about the whole app are full-width strips under the top bar. A page that is one area rather than a list beside an item, such as Done or Add files, is a page area: the item surface from the top bar down. On Add files the drop zone fills it, inside the area's 16px, with what it is for as the page's heading and how much is already queued beneath its buttons. Its dashed edge marks somewhere to act. Files held over the window give it the violet edge and tint, on any page, where it covers the page until they are let go or taken away; while files are read it is quiet, with their number and Stop in place of its buttons.

Every screen is the same split: a list 300px wide on the left, the selected item on the right. The list opens with its header and the pane with its own, and the two rules under them meet. The pane's header keeps its place while what is under it scrolls. Lists run the width of the pane; what is read or filled in stops at the measure, 800px, so that a line can still be read on a wide window. Up to 760px wide the split stacks, and the list takes up to 55% of the height, or 75% while a list under it is open. It never shows less than two items, when it has two.

Every size is a CSS pixel, designed and reviewed at 100%. The interface size (Settings, Display, and the zoom keys) scales every size together, text, controls, spacing and edges alike, so no rule sizes text apart from the rest, and no rule reads the screen's pixel density. The breakpoints scale with it: at 200% a 1280px window lays out as 640px and the split stacks. A screen holds together from 80% to 200%.

Every control is 32px tall: buttons, inputs, tabs, steps, segmented sets, list view tabs and option rows. A small size of 24px exists for the buttons of a table or list row and of a table's headings, and for the buttons and inputs of the form a row opens, and nowhere else.

A list that can run to hundreds of rows, such as the groups on Matching, the confirmed groups on Preview, the batches in History or one batch's changes, does not draw the rows out of sight: each row takes `content-visibility: auto`, with its own resting height as the size until it has been drawn — `list-item` (62px) for a two-line list item, `row` (32px) for a line of a batch's changes. Every row stays in the page, so keyboard movement, find and screen readers reach all of them. Each row is a component of its own, so a change to one row redraws only that row.

A list that can run to thousands of rows is listed a page at a time: the first 200, then a button at the end of the list that adds 500 more and says how many of how many are shown. The button goes when everything is listed, and focus moves to the list. Where the rows can differ in outcome, list views beside the list's heading narrow them to the ones worth looking at, so nothing is ever out of reach behind a count.

The wizard's steps after the first (Matching, Preview, Done) end in a footer: the destructive or back action on the left, the step's one primary action on the far right, and, beside it, a few words on what is still in its way. On a page that runs edge to edge the footer is a bar on `surface-app`. An action on the whole list does not go in the footer, except Clear queue, which is Matching's way back. Add files has no footer, since its two buttons are its way forward. History and Settings are not steps and have none either. The way back from them is the step the wizard is on, which takes the control outline in the top bar while they are open; no button on the page repeats it.

## Elevation & Depth

The app is flat. Depth is a step of surface colour and a 1px edge. There is one shadow, under a pop-up, a tooltip or a floating bar. A dialog sits on the scrim with the control outline and no shadow. Layers are named: sticky column headings, then overlays, then the skip link.

## Shapes

Three radii. `sm` 4px for small things: tick boxes, tags, key caps, the poster in a dialog, option rows. `md` 6px for controls, panels, cards, banners, menus and dialogs. A row or a bar that runs edge to edge has none. `full` for pills, counts, badges and progress bars. Edges are 1px. The focus ring is 2px.

## Components

Each component is a Vue file in `src/components` and carries its own rules in a scoped style block; a page does the same for what only it lays out. `src/style.css` holds what the whole app shares: tokens, the reset, element defaults and the classes any page may use. Nothing is styled inline: no `style` attribute, no `:style` binding, and no `v-bind()` in a style block, which compiles to an inline style. A value that comes from data reaches CSS as a class, an attribute or a native element's own value; the one exception is a position worked out in script, such as the tooltip's.

All interactive components answer the same states.

- **Hover** lays the hover layer over a row that fills its list. A button takes a tint and an edge in its own hue instead: violet, or red when it removes something. A field takes the violet edge, and a tick box that edge and the tint. A tab, a step and an option of a set or of an open list take the lighter violet tint and no edge, and a list view a grey underline. The step that is the way back has an edge already, which turns violet.
- **Pressed** lays the pressed layer, or the button's stronger tint. The primary button has hover and pressed fills of its own, so its white label keeps its contrast.
- **Focus** is a 2px ring in the focus colour, offset 2px outside the control, or drawn inside the row for list items.
- **Not ready** is 50% opacity with a not-allowed pointer. A button that is not ready can still be reached by keyboard and says why in a tooltip; nothing dims without a reason. A tick box that waits for another option dims too, and its note says which.
- **Busy** keeps the resting look and changes the pointer. A running action never dims the screen. A lookup holds only its own group: the rest of the queue, and the rest of the app, can be used while any number of them run. Of that group's own buttons those that would start a lookup (Search, Merge, Move, Save on a file's numbers) turn, Remove works, and Confirm dims with its reason once the wait has lasted, or Next group stands in its place when there is no match yet. Only a batch being applied or undone holds the window. Search, Merge, Move and Save on Matching, while their group is looked up, Include for a file set aside, the Use this that was pressed, Check and save, and Refresh in History also say so on the button: after the same 200ms a skeleton is held back, a turning mark takes the label's place at the same width, so nothing beside it moves and a short wait shows nothing. Waiting shows where it was started (the button) or where its result lands (a bar on the rule under a heading, a pulsing tally, a skeleton). What is on screen stays while it is worked out again, with a few words beside its name. Work the person can stop says how far it has got in words beside the action, with a Stop button: files being read, lookups on Matching, a batch on Preview, an undo in History. Lookups say it in the floating bar over the bottom of the queue they fill. When that work is waiting on someone else, its words say who and for how long in place of how far ("Waiting for MusicBrainz, 12 s"), counted down each second, while its bar still shows how far; a screen reader hears it once as the wait begins. A batch being applied or undone holds the window still until it ends: the button that started it stays where it was, turns to loading and counts the changes made, and focus leaves it for the heading, so a second press does nothing. Before its first report it says it is checking. On Preview the summary stays open while files are checked, then the list follows the batch rather than the person: the group in hand is selected and its change scrolled into view, each change says Done or Working and those still to come recede, and the list, the options and every control on a change wait. Stop takes the way back's place, away from the busy button, and asks once more in place ("Stop after the file in hand?", Keep applying first, Escape keeps applying) before it ends the batch; once it has, it says it is stopping. Every other way to change the batch, change page or add files waits. The outcome that replaces a batch holds its buttons for a second, since one sits where the busy button was.
- **Invalid** gives an input an error edge and a sentence underneath that says why, or after the buttons in the form a row opens.

**Button.** Default, primary and quiet, in two sizes, and red when it removes something. A footer, an item header, a dialog and the Add files page each have at most one primary. The primary has a fill and no border, the default an edge and no fill, and quiet neither at rest. All but the primary show whatever surface they sit on, as do tabs, segments and the kind tag; their tokens name the surface they are usually on. On a status fill or the `here` tint the edge is the stronger control outline. Which rank, size and words a button takes, and what it shows while it waits, is in [docs/COMPONENTS.md](docs/COMPONENTS.md#button).

**Question in place.** An action that cannot be taken back, or that moves files, asks once more where its button was: a question and two answers, the one that changes nothing first and in focus. See [docs/COMPONENTS.md](docs/COMPONENTS.md#question-in-place).

**Input and field.** A field is its name in supporting `detail` above a 32px input, with one line under it for an example or what is wrong. The name is always in view; a hint inside the field never stands in for it. Mono inputs use `code`. In the form a row opens it is small: 24px and `detail`, with its name before it. A number keeps its up and down arrows. A value of a few words gets a field of 280px, not the width of the pane. Which field to use, and how each is named, sized and held, is in [docs/COMPONENTS.md](docs/COMPONENTS.md#fields).

**Drop-down.** An input with a chevron. Its open list is a pop-up like a menu's, and the choice in use takes the `here` tint and edge.

**Tick box.** 16px, drawn by the app so that the mixed state shows a dash. Ticked, it is filled in the action colour with the `here-edge`, so it stands out on a dark row. Its label is part of the target.

**Tabs, steps, list views.** The current tab takes the `here` tint and edge. A finished step shows a success badge and is a button; the current step shows a badge in the action fill; a step not yet reachable is quiet text. Up to 600px wide only the step the work is on keeps its name, and the others are their badges, so the steps stay on one line. List views are text tabs resting on the rule above the list, each followed by a plain count, and wrap when the list is too narrow for them, the last line resting on the rule. An album's file table takes its Files and Tracks views in the first column heading, in place of the file count, so the table needs no row above it.

**Segmented set.** Two or three options in one outlined control. The option that is on takes the `here` tint and edge.

One sign for what is on, everywhere: the violet tint with its 1px edge (`here`, `here-edge`) on a tab, a row, an option or the match in use, and the same violet as an underline on a list view. On a row the edge is drawn inside the item and above its contents, so it runs unbroken across a list item's tally. Which of these to use, and how each behaves, is in [docs/COMPONENTS.md](docs/COMPONENTS.md#tabs-and-choices).

**List item and tally.** A name, under it its state in supporting text with an album's artist before it, and, flush right, a count on its status fill.

**Pill and tag.** Four tones, shared with the tally, the line of status and the banner: success, warning, error and waiting. One to three words, after the name of the thing they are about. A pill is never a button.

**Banner.** What just happened, or what stands in the way of a whole page: a sentence or two and at most one default button, on the fill of its tone; a plain notice takes waiting. Its button is see-through with the stronger edge, and on the error and warning fills its hover and focus are that fill's own light colour. One about the whole app is a strip under the top bar; one about a page stays inside it.

**Line of status.** Why one thing is as it is, in `detail` under the thing, with no fill. It is grey unless something is wrong. How a group was read and matched is one, under the group's name: amber or red only while the group needs a person, since the pill beside the name already says where it stands. Which of banner, pill, line, count and bar to use, and what each says, is in [docs/COMPONENTS.md](docs/COMPONENTS.md#messages-and-status).

**Match card.** A poster from edge to edge on the left, and beside it, inside the nested step, the title, the year with its source, the fit, and Use this and Details. An album's card has a cover as wide as a poster is tall, and in place of the source says its artist, edition, format and country, since editions of one album share a title. The one in use takes the `here` tint and edge and says In use. What each line says, its sizes and how the cards wait are in [docs/COMPONENTS.md](docs/COMPONENTS.md#match-card).

**Rows.** A line of a list, 32px tall, edge to edge with a line between. Wherever a file has two names the old one is on the left in supporting text and the new one on the right in main text, both in mono. A folder that a whole column shares is said once, over the column, and the ending of a file's name is never cut. A problem being worked on takes the warning fill from edge to edge. Which row a list takes, and what each part of it says, is in [docs/COMPONENTS.md](docs/COMPONENTS.md#rows).

**Sort heading.** A column heading in quiet `small` text that sorts by its column: ascending, then descending, then back to the list's own order. The column sorted by is main text and shows a chevron that points up for ascending and down for descending. The chevron keeps its room on every heading, so headings never move, and shows under the pointer and with focus. It is a plain text button, like a list view, so the heading row keeps its height.

**Skeleton.** What is on its way, outlined in its own shape, so what loads takes its place without anything moving. A line of text is a bar as tall as a line of the text around it; a picture is a block that fills the picture's place, with a picture's sign in it; a button is its outline with a bar for its words, or the bar alone for a quiet one, as wide as the real button; a label is its own shape, and a count is the block it sits on. All are in the area outline. Something with a layout of its own, such as a match card, is outlined by its own component, so the two cannot drift apart. A page that is waiting keeps its real heading and controls and outlines only what it does not know yet. Nothing is outlined that is on screen already. Skeletons are held back for 200ms, so a short wait shows none, then pulse; with reduced motion they are still.

**Floating bar.** The one thing to do now with a whole list, over the bottom of it: a few words in supporting `detail` on the left and one or two actions on the right, a field before them if they need one, on the pop-up surface with the control outline and the overlay shadow, inset by the nested step. It opens without moving a row. Each list has one at most, and it holds one thing at a time. Over the queue that is the ticked groups with Merge and Remove, else the files being read with their number and Stop, else the lookups running with a progress bar and Stop, else the suggested matches with Confirm all; over the files it is the ticked files with Move. With none of these there is no bar. It has no button that clears the ticks: the box over the list and Escape do. The queue leaves room below its last row so it can be scrolled clear, and the files end above theirs. Where the split stacks it is a plain bar from edge to edge: under the queue, and along the bottom of the pane.

**Item header.** The top of the item pane, a bar like the list's header beside it. The name in `title` with its pill, and its actions at the top right: quiet ones first, the item's primary on the far right, where it stays when its label grows to count. Under them, across the pane, one supporting line on what the item is and what its action will do, or a line of status, then a banner. It keeps its place while the pane scrolls, so the name and the primary stay in view. The one exception in a wide window is a header with more to say than half the pane holds: it stops at half and scrolls as a whole. A batch being undone puts Stop beside the busy button. In a narrow window the actions take a row of their own only when they no longer fit beside the name, and a header with a line under its name scrolls away with the rest.

**List header.** The top of the list: the list's name in `heading` on the left and what acts on the list on the right, with its views, if any, on a second row resting on the rule.

**Section.** One part of what a pane shows, under a rule of its own unless it is the first. What is read or filled in takes the surface step all round and stops at the measure. Tools, such as the search for a match, take the nested step above and below. A list has no padding, starts on the rule above it, and takes the height the pane has left.

**Pane bar.** What concerns every item of a list at once, over the pane that shows one of them, on the collection surface: a `heading` and a few supporting words on the left, buttons on the right, 8px above and below. The list beside it runs to the top. Preview has one, with how many changes there are, Summary and Options; a screen whose list has actions of its own puts them in the list's header instead. While a batch runs its words say what is happening and a progress bar runs along its rule. Where the split stacks, it sits between the list and the pane.

**Summary view.** What a whole list adds up to, shown in the item pane in place of an item. Its tab in the pane bar takes the `here` tint and edge while it is open, and no item is selected. Preview opens on it. It says first whether anything has happened yet, then what stands in the way, then the counts in columns, each number in `title` over what it counts, then the folders that will be removed. A problem reported there has a button that opens the first group it concerns, and the footer says why Apply is off, since the reason may be in a view not on screen.

**Select all.** The box above a list has three states. Empty, it ticks every row in the view; mixed or full, it clears them, and so does Escape.

**Merge dialog.** Merging asks which group to keep, in a dialog with one drop-down, whether it starts from the ticked groups or from the item's header. It offers only groups that can be merged. From the header nothing is chosen for the person, since any guess would put files under the wrong title.

**Tooltip.** A short note about a control, on the pop-up surface with the control outline and the overlay shadow, in `detail`. It shows for the pointer after a pause and for keyboard focus at once, and Escape dismisses it. On an option of an open menu it stands beside the menu, clear of the next option. Never use the `title` attribute: it is out of reach of the keyboard. A tooltip on cut-off text shows only while the text is cut off.

**Pop-up and dialog.** A pop-up is a list of 32px option rows under the button that opened it, or over it where there is no room. A dialog is for something a person asked to read, 640px wide, or for one choice an action needs before it can run, 400px wide. Every dialog has its name at the top and its buttons at the bottom right, the primary last, and only what is between them scrolls. Escape or a press outside closes any of them. Match details has the poster on the left, and beside it the description and then the facts, 16px below; with no poster the words take the whole width. In a window 600px wide or less the poster goes above them, at a card's size when the window is as short as that too. See [docs/COMPONENTS.md](docs/COMPONENTS.md#pop-ups-and-dialogs).

## Do's and Don'ts

- Do put an action with the flow it moves: the app's, the collection's or the item's.
- Do keep rows short. When in doubt, take the smaller vertical step.
- Do put progress next to the action that started it or in the place its result will land.
- Do pick a surface by whose the area is: the app's, the collection's or the item's.
- Do pair every status colour with words.
- Do show before and after side by side.
- Do put secondary information behind a Details button.
- Do build page structure and scroll regions with grid.
- Do space with `gap`, then `padding`, using a spacing variable.
- Do keep a component's rules in its own scoped style block.
- Don't design a screen in light first. Light is checked after dark is settled.
- Don't mark the selected item with a stripe on its left edge.
- Don't style an action as a link. Links are only for things that open a web page.
- Don't dim a button without saying why.
- Don't ask in a system pop-up. Ask in place. The one exception is closing the window while files are being changed.
- Don't use arrow characters in the interface.
- Don't use the `title` attribute for a tooltip.
- Don't put a dot or an icon inside a pill.
- Don't dim, shift or flash the screen while something loads.
- Don't let the window scroll. Don't cap the width of a list, and don't let what is read or filled in run past the measure.
- Don't lay out a page or a scroll region with flex. Flex is for content flow inside a component.
- Don't space with margin.
- Don't style inline, unless script has to set a position.
- Don't use the area outline as the only edge of something a person acts on.
- Don't use violet to say that something is suggested, or for a notice or decoration.
- Don't use a status colour for something that only waits, or green for something not done yet.
- Don't use red for what a person chose, or for what they can carry on past.
- Don't put an explanation of one thing on a fill. Put it in a line under the thing.
- Don't put quiet text on the `here` tint.
- Don't write a colour in hex, rgb, hsl or by name. Use oklch.
- Don't write a raw colour, size or duration in a component rule, or a scale step. Use a role.
- Don't set a font size, weight or letter spacing in a component. Pick one of the seven styles.
