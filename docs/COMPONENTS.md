# Components

What each governed component is for and exactly how to use it: context in, markup out. Every use in the app follows from this file, and a use that does not is a mistake in one or the other. The rules that hold across all components, and the token values, are in [DESIGN.md](../DESIGN.md).

## Contents

- [Button](#button)
  - [When to use one](#when-to-use-one)
  - [Rank](#rank)
  - [Size](#size)
  - [Removing](#removing)
  - [Words and name](#words-and-name)
  - [When it cannot be pressed](#when-it-cannot-be-pressed)
  - [Icon](#icon)
  - [Look and states](#look-and-states)
  - [Markup](#markup)
- [Question in place](#question-in-place)
- [Match card](#match-card)
  - [What is on it](#what-is-on-it)
  - [Size and look](#size-and-look)
  - [The strip it sits in](#the-strip-it-sits-in)
  - [While a match is on its way](#while-a-match-is-on-its-way)
  - [Markup of the strip](#markup-of-the-strip)
- [Tabs and choices](#tabs-and-choices)
  - [Which one](#which-one)
  - [What on looks like](#what-on-looks-like)
  - [Tab](#tab)
  - [Steps](#steps)
  - [List view](#list-view)
  - [Set](#set)
  - [Sort heading](#sort-heading)
- [Fields](#fields)
  - [Which field](#which-field)
  - [Its name](#its-name)
  - [The line under it](#the-line-under-it)
  - [Width and size](#width-and-size)
  - [Text input](#text-input)
  - [Drop-down](#drop-down)
  - [Tick box](#tick-box)
  - [Look of a field](#look-of-a-field)
  - [Held, and blocked](#held-and-blocked)
  - [Markup of a form](#markup-of-a-form)
- [Messages and status](#messages-and-status)
  - [Which one says it](#which-one-says-it)
  - [What each tone means](#what-each-tone-means)
  - [Message](#message)
  - [Label](#label)
  - [Line of status](#line-of-status)
  - [Count in a list](#count-in-a-list)
  - [Progress](#progress)
  - [Said aloud](#said-aloud)
  - [Words](#words)
  - [Markup of messages and status](#markup-of-messages-and-status)
- [Rows](#rows)
  - [Which row](#which-row)
  - [What every row keeps to](#what-every-row-keeps-to)
  - [Folder over a column](#folder-over-a-column)
  - [Path](#path)
  - [List item](#list-item)
  - [File row](#file-row)
  - [Change row](#change-row)
  - [Name row](#name-row)
  - [List under a list](#list-under-a-list)
  - [Markup of rows](#markup-of-rows)
- [Areas and bars](#areas-and-bars)
  - [Which part](#which-part)
  - [What every bar keeps to](#what-every-bar-keeps-to)
  - [Split](#split)
  - [Page area](#page-area)
  - [List header](#list-header)
  - [Item header](#item-header)
  - [Section](#section)
  - [Pane bar](#pane-bar)
  - [Floating bar](#floating-bar)
  - [Step footer](#step-footer)
  - [Markup of a page](#markup-of-a-page)
- [Pop-ups and dialogs](#pop-ups-and-dialogs)
  - [What opens](#what-opens)
  - [What every one keeps to](#what-every-one-keeps-to)
  - [Dialog](#dialog)
  - [The three dialogs](#the-three-dialogs)
  - [Options menu](#options-menu)
  - [Tooltip](#tooltip)
  - [Markup of pop-ups](#markup-of-pop-ups)
- [Waiting and adding](#waiting-and-adding)
  - [Which sign for which wait](#which-sign-for-which-wait)
  - [What every wait keeps to](#what-every-wait-keeps-to)
  - [Outline](#outline)
  - [What draws its own outline](#what-draws-its-own-outline)
  - [Drop zone](#drop-zone)
  - [Files being read](#files-being-read)
  - [What adding came to](#what-adding-came-to)
  - [Markup of waiting and adding](#markup-of-waiting-and-adding)

Components are added here as each is reviewed. One that is not listed yet follows its paragraph in DESIGN.md.

## Button

`src/components/ActionButton.vue`. It makes something happen in the app.

### When to use one

| The control                                                  | Use                                                       |
| ------------------------------------------------------------ | --------------------------------------------------------- |
| Does something, or goes to a step or a page                  | `ActionButton`                                            |
| Shows one of several pages or views, or picks one of a few settings | A [tab, list view or set](#which-one)              |
| Opens a web page                                             | `WebLink`                                                 |
| Shows a season and episode, or a disc and track, to be edited | `EpisodeCode` with `editable`, which draws a small button |
| Sorts a column                                               | [`SortHeading`](#sort-heading)                            |

### Rank

`variant`. Take the first line that fits.

1. **`primary`**: the one action that carries the work forward in a footer, an item header, a dialog or, on Add files, the page area. Each of these has at most one, and it is always on the far right, the last of its group. In a footer that action may be going on to the next step or back to work, such as Preview changes, or Go to Matching once a batch is done. In an item header it has to do something to the item, so Next group is not it. An action that removes is never it.
2. **`quiet`**: a button beside a stronger one in the same group, where stronger means primary, or the default button the group is there for. A button among the top bar's tabs is quiet as well, so it stands with them. Cancel, the merge and removal in an item header beside its action on the far right (its primary, or Next group), and the removal beside a Save are all this. **Details is quiet wherever it is**, with or without a stronger button beside it.
3. **`default`** (leave `variant` out): everything else.

What counts as the same group, and what does not follow from the list:

- The left and right of a footer are two groups. The way back on the left is default.
- Stop is default, even beside the busy primary it stops: it has to be found quickly.
- Two buttons that are equal answers are both default: Save and Leave out for a problem file, Previous and Next, two choices of folder.
- Two ways to do the same job are a primary and a default: Add folder, then Add files.
- A pair of adding buttons in a list's header are both default.
- A form in the body of a page has a default submit button. The primary belongs to the header above it.
- The one button of a banner or a floating bar is default. In a floating bar with two, the second is quiet.
- A dialog that only informs has no primary; its Close is default. Beside a primary, Close and Cancel are quiet and stand before it.
- A rank depends on what is there now. A Remove that loses the button beside it becomes default.

### Size

`size`. A button is 32px tall. `size="small"` is 24px, for:

- a row of a table, a tree or a list of files, and the heading row of a table;
- the form a row opens. Its text inputs take `size="small"` too.

Nowhere else. A small button is never primary. A card, a banner and a floating bar take the regular size.

### Removing

`removes` turns the button red: its words, its edge if its rank has one, its hover and its focus ring. It goes on every button that takes something out of the app's keeping: a group from the queue, the queue itself, a batch's record, a stored token or key.

It does not go on Stop, Undo, Leave out, or Cancel. Nothing they do is lost.

| What it removes                                      | Asks first                                    |
| ---------------------------------------------------- | --------------------------------------------- |
| The whole queue, a batch's record, a token or a key  | Yes, with a [question in place](#question-in-place) |
| One group, or the ticked groups                      | No: the files are untouched and can be added again |

An action that moves files asks as well, unless the page is itself the confirmation, as Preview is for Apply. So Undo asks, and Stop asks while a batch is being applied. Stopping lookups or an undo does not ask: both can be started again.

### Words and name

- **The verb alone** when what it acts on is beside it: in the item's header, its row, its bar, its card, its notice, or next to its field. "Remove", "Merge", "Save", "Include", "Move".
- **Verb and object** when it is not: "Clear queue", "Preview changes", "Confirm all", "Add folder".
- **Going to a page** is "Go to" and the page's name: "Go to Matching", "Go to History".
- One word for one thing. **Leave out** and **Include** for a file in the batch. **Stop** ends work that is running. **Cancel** leaves a form and changes nothing. **Close** shuts a dialog. **Dismiss** clears a message. **Restore** brings back the last queue. **Undo** puts a batch's files back.
- A label can count: "Apply 43 changes", "Show 500 more". Sentence case, no full stop, no dots at the end.

**A screen reader hears the whole object.** A label that is a verb alone gets an `aria-label` that holds the same words and adds the object: "Remove this group from the queue", "Save the TMDB token". So does a label that leaves words out, such as "Files" (Add files), "Show the first" or "Confirm all"; "Confirm and next" does not need one, since the title it acts on is the heading beside it, and a button repeated for each item, which names the item: `` `Leave out ${file}` ``. No `aria-label` where the words already say it all, on Dismiss, Close, Cancel, Refresh and Search, on Show 500 more and Show in folder, or in a dialog, whose title names the object. A label that counts progress is its own name while it counts.

A button that opens one of the app's dialogs has `aria-haspopup="dialog"`. The button of the Options menu has `popovertarget`, by which the browser says whether it is open. The system's file and folder pickers, and a question in place, have neither.

`EpisodeCode` is named where it is used, like a button: the code, what pressing it changes, and the file.

### When it cannot be pressed

Each reason has its own property.

| Why                                                         | Property                        | What a person sees                                                |
| ----------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------- |
| Something is missing before it makes sense                  | `blocked="Paste a token first"` | It dims, still takes focus, and shows the reason as a note        |
| Its own work is running and says how far it is              | `loading="count"`               | The turning mark, then the label: "Applying 3 of 12"              |
| Its own work is running, or held up, with nothing to count   | `loading`                       | After 200ms the turning mark takes the label's place, same width  |
| Something else is running for a moment                      | `disabled`                      | Nothing changes but the pointer                                   |

- **Nothing dims without a reason.** `blocked` is that reason, in a few words with no full stop: what to do ("Enter a title to search for") or what is wrong ("Nothing has changed since the last save"). Leave it undefined when there is none. In a footer the same words also stand beside the button.
- `loading="count"` is for applying and undoing a batch, and for Restore on Add files: "Restoring 12 of 41". All three also take `disabled`, for when other work runs.
- `loading` is for an action that waits on something the app cannot count: one that has files matched (Search, Merge, Move, Save on a file's numbers, Include for a file set aside, and Use this on a match card), Check and save on a source's key, and Refresh in History. The last two take it only for their own work, and `disabled` whenever the app is busy. Where every row or card has one, only the one that was pressed shows it, and all of them, that one too, are `disabled` whenever the app is busy.
- **A lookup holds only its own group**, whoever started it. While a group is looked up, its Search, Merge, Move and Save turn and are `disabled`, since each would start another. Its Remove works. Nothing outside the group waits: files can be added, other groups searched, merged, confirmed and removed, and settings changed. Merge for the ticked groups is free too, whichever of them are being looked up.
- Confirm and next waits for its group's lookup. It is `disabled` at first and `blocked="It is still being looked up"` once that has lasted 200ms (`useHeld()`), so a short wait does not flash. With no match yet, Next group stands in its place.
- Switching to another match shows on the card that was pressed, so while it runs that group's Search, Merge, Move and Save are `disabled` and do not turn.
- In code, `run()` holds the window until its request returns, and `runAside()` does not. A request that returns as soon as the queue has the change (adding, searching, merging, moving) uses `run()`. One that returns with its result (another match, the numbering, the episode order) uses `runAside()`.
- Everything else that acts on the queue, a file, the settings or the system takes `:disabled="store.busy"`, even while its own work runs. That includes Show in folder, and Add folder and Add files, whose work is shown in the [drop zone](#drop-zone) or [over the queue](#files-being-read). One that acts on the group being looked up waits for that too. Stop is never held by other work. It is `disabled` only where it stays on screen while the work is stopping, which is an undo in History. For lookups it goes with its bar, and on Preview words take its place.
- A button that asks first, or opens the dialog of its action, waits as the action itself does: Clear queue is `disabled`; Merge in a group's header is `loading` while that group is looked up.
- Apply is `disabled` as well while the preview is being worked out again, since what is on screen is no longer what it would do.
- A button that only changes what the app shows (opens a dialog or a row's form, closes, unticks, lists more, goes to a page) is not held, with two exceptions. While a batch is applied everything on Preview but Stop is `disabled` or gone. The notice about problem files needs nothing for this, since no batch can start while it is there. And the buttons of a finished batch are `disabled` for their first second, since one sits where the busy button was.

### Icon

`icon="plus"` stands for the word Add, only in a list's header where the full words do not fit: a plus and "Files", named "Add files". No other button has an icon. The turning mark is drawn by `loading`.

### Look and states

The button has no fill of its own except the primary, so it shows whatever it sits on.

| State       | Default                                          | Quiet                                     | Primary                       |
| ----------- | ------------------------------------------------ | ----------------------------------------- | ----------------------------- |
| Rest        | `outline-control` edge, `text-main`              | No edge, `text-supporting`                | `action` fill, `on-action`    |
| Hover       | `outline-action` edge, `tint-action` laid over it | `tint-action` laid over it, `text-main`   | `action-hover` fill           |
| Pressed     | `tint-action-pressed`                            | `tint-action-pressed`                     | `action-pressed` fill         |
| Focus       | 2px ring in `focus`, 2px outside                 | The same                                  | The same                      |
| Not ready   | `--opacity-disabled`                             | The same                                  | The same                      |

- With `removes` the words are `text-error`, the edge `outline-remove`, and hover, pressed and focus use `tint-remove`, `tint-remove-pressed` and `outline-remove-strong`.
- **On a fill** (a notice, the problem row) the edge is `outline-control-strong`. On the error and warning fills, hover, pressed and focus use that fill's own light colour: `tint-on-error` with `on-error`, `tint-on-warning` with `on-warning`. The container sets these by pointing the button's roles elsewhere, as `NoticeBanner` and `FileRow` do. A call site never restyles a button.
- Regular is the `label` style, 12px at the sides (8px when quiet) and `radius-md`. Small is `detail`, 8px and `radius-sm`.
- Forced colours draw every button's edge, and one that is not ready in the system's grey.
- With reduced motion the turning mark stands still.

`tests/buttons.test.ts` holds the contrast of every rank in every state on every surface, in both themes, and the rules above that can be read from the markup.

### Markup

The examples leave out what each has to wait for; add it from [When it cannot be pressed](#when-it-cannot-be-pressed).

```vue
<!-- An item header: quiet ones first, its primary on the far right -->
<div class="row actions">
  <ActionButton variant="quiet" removes aria-label="Remove this group from the queue">Remove</ActionButton>
  <ActionButton variant="primary">Confirm and next</ActionButton>
</div>

<!-- A footer: the way back on the left, the step's action on the right with what is in its way -->
<StepFooter>
  <template #back><ActionButton>Go to Matching</ActionButton></template>
  <span v-if="heldUp" class="supporting">{{ heldUp }}</span>
  <ActionButton variant="primary" :blocked="heldUp">Apply changes</ActionButton>
</StepFooter>

<!-- A banner or a floating bar -->
<template #action><ActionButton>Dismiss</ActionButton></template>

<!-- A form in the page -->
<ActionButton type="submit" aria-label="Save the TMDB token" :blocked="token ? undefined : 'Paste a token first'">Save</ActionButton>
```

Buttons that belong together sit in a `row`, which spaces and wraps them. In a form the submit button has `type="submit"` and no click handler. A header's Save is outside any form and is an ordinary button. A button takes no class, except one that a component of its own puts there.

## Question in place

`src/components/InlineAsk.vue`. An action that asks first does so where its button was: the question takes the place of the button and the others in its group, with two answers. Never a system pop-up, and never a dialog.

- `question`: one short question that says what will happen: "Clear 7 groups?". Where it cannot be brought back, a sentence may say so: "Remove this record? The batch can no longer be undone."
- `keep`: the answer that changes nothing, first. "Keep", or the work that goes on: "Keep applying".
- `act`: the verb of the button that asked: "Clear", "Remove", "Undo", "Stop".
- `removes`: the same as on the button that asked.
- `disabled`: the same as on the button that asked. Stop's question needs none, since it goes when the batch stops.

Both answers are default buttons; a question has no primary. Focus goes to `keep`, and Escape is the same as `keep`. Afterwards the page returns focus to the button that asked, or to what is there instead once it is gone. The answer that goes ahead does not respond for the first half second, because it can sit exactly where the first press was, and a double click must not answer the question.

```vue
<InlineAsk v-if="clearing" question="Clear 7 groups?" keep="Keep" act="Clear" removes @keep="keepQueue" @act="clear" />
<ActionButton v-else id="clear-queue" removes @click="clearing = true">Clear queue</ActionButton>
```

## Match card

`src/components/MatchCard.vue`. One result a group could be, on Matching: enough to tell it from the others, and the two things to do with it. It is a list item (`li`) in the strip of matches and appears nowhere else. Everything more is behind Details.

### What is on it

A poster on the left. Beside it, from the top:

| Line     | A film or a show                                                | An album                                                                     |
| -------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Title    | Two lines at most, then cut with an ellipsis, the whole of it in a tooltip | The same                                                                     |
| Edition  | None                                                            | The artist, then what the edition is called: "Radiohead · collector's edition" |
| Year     | The year, then its source: "1972 · TMDB"                        | The year, then format and country: "2009 · 2×CD · GB"                        |
| Fit      | How well it fits, as the line under the group's name says it: "Exact title"    | The same, with the tracks: "Exact title, 12 of 20 tracks"                    |
| Actions  | Use this, then Details                                          | The same                                                                     |

- The title is a `strong`. It takes no focus, so from the keyboard its whole text is in the names of the buttons and in Details.
- The year leads its line because it is what tells two results of one name apart. It is never cut off: every line but the title wraps. With no year it is "Year unknown". Whether a fit is weak comes with the match (`candidate.weak`), worked out where matches are ranked.
- An album has one source, so its card does not name it. What is not known about an edition is left out along with its dot.
- **The card in use** is the match the names are made from, whether it was suggested or confirmed. It says "In use" where Use this was, keeps Details, and has `aria-current="true"`. It does not say Suggested or Confirmed: the header and the list do.
- Use this is a default button and Details a quiet one, both regular. Each is named for the match: "Use this: Solaris (1972)", "Details of Solaris (year unknown)". Two editions can share a title and a year, so an album's name goes on with its edition, format and country, those that are known: "Use this: OK Computer (2009), collector's edition, 2×CD, GB". Details opens a dialog and is never held.

### Size and look

- The poster runs edge to edge down the card's left side, with no gap and no radius of its own. It is `size-poster` (84px) wide, and the card is at least one and a half times that tall, a poster's shape: 128px with its two edges, which every size here includes. When the words need more, the card grows, and the poster fills the new height and is cropped at the sides.
- An album's cover is one and a half times as wide as a poster, 126px, so it is square at a poster's height. Its four lines need a little more, so an album's card is 138px tall and the cover is cropped a little.
- The picture has an empty `alt`, since the title is beside it. With none, or one that does not load, its place says FILM, TV or MUSIC, hidden from a screen reader. Details shows it at twice a poster's width, 168px, a cover too, and at 84px in a window both narrow and short.
- The words have 8px around them and 12px between them and the poster. The lines have no gap between them; the actions rest on the bottom, at least 8px below the last line.
- The title is `heading` in `text-main`; the rest is `detail` in `text-supporting`, but the year is `text-main` and a weak fit `text-warning`. "In use" is `label` in `text-main`.
- The card is `surface-control` with an `outline-control` edge and `radius-md`. In use it takes the `here` tint and `here-edge`. Forced colours draw a highlight around it.

`tests/matchCard.test.ts` holds what is on a card in each case, and the contrast of its words and edges in both themes.

### The strip it sits in

The page lays the cards out: a list named "Matches", one row that scrolls sideways, 8px apart. The words of a card, with the space around them and the card's edge, get at least 220px beside its poster, so a card is 304 to 380px wide, and an album's 346 to 420px. The cards share the width there is between those two. While more than one match is listed, how many stands after Search in supporting text ("12 matches"), since some may be out of sight. With no matches and no lookup there is no strip, and the group's note says why.

After Use this the keyboard is on Details of the same card, and if the choice failed, on Use this again, with the reason in the banner over the page. While it waits focus is on nothing, and if the person puts it somewhere else it stays there.

### While a match is on its way

- **Being looked up, or in line for it, with no results yet:** one card given `null`, whoever started the lookup. It is the same card with nothing on it: a block with a picture's sign where the poster goes, a bar for each line, the outline of Use this with a bar in it, and a bar for Details, each where it will be on a card whose title takes one line. The bars are medium, but the year's is short. The card keeps its `surface-control`, and its edge is the area outline. It follows the rules of every [outline](#outline). It has `aria-hidden="true"`; the list is `aria-busy` and the header says Looking up.
- **Being searched again:** the cards stay until the new ones come, with Use this `disabled`.
- **Being switched to:** the Use this that was pressed takes `loading`. Every other one is `disabled`. The card that was in use still says In use until the files have their new names.

### Markup of the strip

`busy` is true while an action the person started is running or the group is being looked up. `choosing` is the group and the match being switched to. `inUse` is the match in use, which stays the old one until the switch is done. `source` is the source's name as people know it: TMDB, TVmaze, Kitsu, MusicBrainz.

```vue
<ul v-if="group.candidates.length || group.status === 'matching'" class="strip" :class="{ albums: group.kind === 'music' }" role="list" aria-label="Matches" :aria-busy="group.status === 'matching' || undefined">
  <MatchCard v-if="!group.candidates.length" :candidate="null" :album="group.kind === 'music'" />
  <MatchCard
    v-for="(candidate, index) in group.candidates"
    :key="idOf(candidate)"
    :candidate="candidate"
    :source="SOURCES[candidate.provider]"
    :chosen="inUse === index"
    :album="candidate.kind === 'music'"
    :disabled="busy"
    :loading="choosing?.key === group.key && choosing.index === index"
    @use="choose(index)"
    @details="details?.open(idOf(candidate))"
  />
</ul>
```

## Tabs and choices

Everything that shows which one of several is on: `NavTab`, `WizardSteps`, `ViewTab`, `SegmentedSet` and `SortHeading`, all in `src/components/`.

### Which one

| To                                                                         | Use                         |
| -------------------------------------------------------------------------- | --------------------------- |
| Go to a page, or open a view that takes the place of the item shown        | `NavTab`                    |
| Show how far the work has come, and go back a step                         | `WizardSteps`, in the top bar only |
| Show part of a list, or the same list another way                          | `ViewTab`                   |
| Pick one of two or three settings                                          | `SegmentedSet`              |
| Pick one of four or more settings, or from a list whose length can change  | [`SelectInput`](#drop-down) |
| Sort a column                                                              | `SortHeading`               |
| Open a dialog or a menu, even from among tabs                              | `ActionButton`: [quiet](#rank) in the top bar, default elsewhere |
| Turn one thing on or off                                                   | [`TickBox`](#tick-box)      |

A filter is a list view and not a set, since it changes what is listed and no setting.

### What on looks like

Violet is the only sign that something is on.

| State                | Tab, option of a set                        | List view                                | Step                                                  |
| -------------------- | ------------------------------------------- | ---------------------------------------- | ----------------------------------------------------- |
| Off                  | `text-supporting`, no fill                  | `text-supporting`, no underline          | `text-quiet`, its number in an outlined badge         |
| On                   | `here` with a 1px `here-edge`, `text-main`  | 2px `here-edge` underline, `text-main`   | `text-main`, its number in a badge filled `action`    |
| Finished             |                                             |                                          | `text-main`, a check in a badge filled `success`      |
| Under the pointer    | `tint-choice`, `text-main`                  | 2px `outline-control` underline, `text-main` | `tint-choice`, `text-main`, if it can be gone to  |
| Pressed              | `tint-action`                               | As under the pointer                     | `tint-action`                                         |

What is on looks the same under the pointer and when pressed. The one exception is the step that is the way back, which is a button.

`tint-choice` is half as strong as a button's hover, so an option under the pointer never looks like the one beside it that is on. All are 32px tall in `label`, with 6px corners where they have a fill. A tab and a step have 8px at each side, an option 12px, and a list view none. In forced colours a tab, an option or a step that is on has a 2px outline in `Highlight`, and a list view that is on has its underline in it. The other views have no underline.

The focus ring goes round the one tab, step, option or view that has focus.

### Tab

`NavTab`. The words are the name of the page or view: "History", "Summary". No count and no icon.

- `current` is true when its page is on screen. Pass `"view"` for a view of the page it is on, such as Summary on Preview, so that it is not read out as a page.
- `disabled` while a batch is applied or undone, since nothing may leave the page then. It keeps its look, as everything held by running work does, and the pointer says to wait.
- The top bar's tabs are in `<nav class="tabs" aria-label="Main">`, 4px apart, with `aria-keyshortcuts`. Shortcuts follows them there as a quiet button, which is never held. In a narrow window they keep their words and stay beside the name of the app, and the steps take the line below. A pane bar's tab stands before its buttons, 8px apart, with no `nav`.

```html
<NavTab :current="store.page === id" :disabled="!!store.batch" :aria-keyshortcuts="`Control+${index + 3}`" @click="go(id)">{{ LABELS[id] }}</NavTab>
<NavTab :current="!group && 'view'" :disabled="applying" @click="store.previewSelected = null">Summary</NavTab>
```

### Steps

`WizardSteps`, once, in the middle of the top bar: Add files, Matching, Preview, Done.

- Each entry of `steps` has an `id` (null for Done), a `label`, `open` when it can be gone to, a `count` or null, and the `unit` read after the count, such as " groups in the queue". `at` counts from 1.
- The badge is a 20px circle with the number in `code`, outlined in `outline-control` until the step is reached. It stands 8px before the name, and the count 8px after it. Steps are joined by a 20px line in `outline-control`, with 4px on each side.
- A step is a button only when it can be gone to. The step on screen and those not reached are plain text.
- On History or Settings, the step the work is on is the way back. It gets a 1px `outline-control` edge, which turns `outline-action` under the pointer, and is read as "Back to Matching", followed by its count. A finished step is read as "Finished: Matching".
- `count` stands after the name in `code`, with `unit` saying what it counts to a screen reader. It is left out at zero: groups in the queue on Matching, groups confirmed on Preview.
- `held` while a batch is applied or undone: no step is a button.
- Up to 600px wide, only the step the work is on keeps its name and count. The others are their badges. A screen reader still has their names, and a tooltip shows them for the pointer and, on a step that is a button, for the keyboard.

```html
<WizardSteps :steps="steps" :at="at" :away="store.page !== store.wizard" :held="!!store.batch" @go="go" />
```

### List view

`ViewTab`. One or two words and always a count of what the view would list, also at zero.

- The views stand in a `<span class="views" role="group">` with an `aria-label` that says what they choose between: "Which groups to list", "Which changes to list", "List the album by". They are 12px apart, the one gap off the density scale: at 16px the queue's three would not fit beside their counts. The count follows its word by 4px, in `code` and the same colour.
- They rest on the rule over the list, with nothing between the underline and the rule. When they are too many for one line they wrap, and the last line rests on it. Over a list in the side pane they take the header's second row, 12px after the box that ticks everything. Beside a heading in the item pane they follow it on its line, 16px away. In a table whose first column would only count the files, they take that column's heading, and the heading row grows to their 32px.
- The view of everything comes first and is on to begin with. The queue has All, Needs you and Confirmed; an album Files and Tracks; a batch All and Problems.
- Views that could only ever show the same thing are left out: History has them only for a batch in which something did not go through.
- A view whose name does not say what is in it has a `v-tip`: "Failed, skipped and not started".
- They are never held. They only change what is shown.

```html
<span class="views" role="group" aria-label="Which changes to list">
  <ViewTab v-for="[id, label, note] in FILTERS" :key="id" v-tip="note" :pressed="filter === id" :count="…" @click="filter = id">{{ label }}</ViewTab>
</span>
```

### Set

`SegmentedSet`. Two or three options, each one or two words, in one control with a 1px `outline-control` edge. The edge of the one that is on is drawn over the control's own.

- It acts at once, with no Save of its own: the naming preset is stored as it is picked, and the Save in that header is for templates edited by hand. Picking Custom stores nothing until then.
- A choice that has work to do shows as on when the work is done, and stays where it was if it fails.
- `label` names it for a screen reader. The same words stand before it in a `<span class="fieldname">`, 8px away, unless the options explain themselves: Film, TV and Anime beside the title search have none.
- It is a radio group: one Tab stop, at the option that is on, and the arrow keys pick the option beside, going round at the ends.
- `disabled` while the app is busy, for a set whose choice is carried out on files or matches: the numbering, not the search's type or the naming preset. It keeps its look and its focus, and only the pointer changes, to `progress`.
- An entry of `options` is a value and its words. An option whose name does not explain itself has a tooltip as a third: "Also searches Kitsu, as a show" on Anime.
- There is no line between the options.

```html
<SegmentedSet v-model="kind" label="Type" :options="kinds" />

<div class="row numbers">
  <span class="fieldname">Number seasons and episodes as</span>
  <SegmentedSet label="Number seasons and episodes as" :options="NUMBERINGS" :model-value="group.numbering" :disabled="busy" @update:model-value="setNumbering" />
</div>

<div class="row">
  <span class="fieldname">Preset</span>
  <SegmentedSet label="Preset" :options="presets" :model-value="preset" @update:model-value="pick" />
</div>
```

### Sort heading

`SortHeading`. A column's name in a table's heading row, 24px tall in `small` and `text-quiet`, that sorts by that column.

- A press sorts ascending, the next descending, and the third goes back to the list's own order.
- `direction` is `"asc"` or `"desc"` for the column sorted by, which is `text-main` with a chevron, up for ascending. Leave it undefined for the others. Under the pointer or with focus they turn `text-main` and show the chevron, in `text-quiet` and pointing up, as the next press would sort. The heading takes no fill. Its room is always kept, so headings never move.
- After its words a screen reader hears "sorted ascending", "sorted descending" or "not sorted".
- Its words are the column's: "Current name", "New name". In a show's first column they are the number of files, and it sorts by episode, so it has a `v-tip`: "Sort by episode".
- A column that cannot be sorted by has plain text, `<span class="small">`. Films and albums list their files' count or views in the first column, and an album's Tracks view is always in the album's order.

```html
<SortHeading :direction="direction('target')" @click="sortBy('target')">New name</SortHeading>
<SortHeading v-tip="'Sort by episode'" :direction="direction('episode')" @click="sortBy('episode')">{{ plural(group.files.length, "file") }}</SortHeading>
```

## Fields

Everything that is typed into, picked from or ticked: `TextInput`, `SelectInput` and `TickBox`, with `FormField` and `CheckOption` around them, all in `src/components/`.

### Which field

| To                                                                 | Use                                                       |
| ------------------------------------------------------------------ | --------------------------------------------------------- |
| Type a title, a key, a template                                    | `TextInput`                                               |
| Correct a number in the form a row opens                           | `TextInput` with `size="small"` and `type="number"`       |
| Pick one of four or more, or from a list whose length can change   | `SelectInput`                                             |
| Pick one of two or three                                           | [`SegmentedSet`](#set)                                    |
| Turn a setting on or off in a page                                 | `CheckOption`: a name, and a line that says what it does  |
| Turn an option on or off in a menu                                 | `TickBox` in the menu's row, its line in a tooltip        |
| Turn on something that belongs to the control beside it            | `TickBox` in a `<label class="pick">` with its words      |
| Select rows to act on                                              | A bare `TickBox` with an `aria-label`                     |

`SelectInput` stays the choice for a list that happens to hold two or three today, as Episode order does: which orders a show has comes from its source. Its neighbour, "Number seasons and episodes as", is a set, since it is always TMDB or TVDB; it is there only for an anime matched on Kitsu.

### Its name

Every field has a name that is still there once it is filled in. A hint inside the field is never the name.

A name is `detail` in `text-supporting`; `FormField` and `row numbers` set that.

- **In a form, a dialog or a page of settings: above it, 4px away.** `FormField` with a `label`. It gives its slot an `id` and an `aria-describedby`; bind both with `v-slot="field"` and `v-bind="field"`. Give `FormField` an `id` of its own only when something else has to find the field, such as focus after a removal.
- **In a row of controls: before it, 8px away.** A `<label>` around the words and the field, in a `row numbers`: Episode order, Move to, Season, Track. Where the row has room for a mark only, the words are `sr-only`: the last episode of a file is "to" for the eye and "Last episode, for a multi-episode file" for a screen reader.
- **The title search has an `aria-label` alone**, since the Search button is beside it. "Search title", or "Search album" for music. No other field does this. Its hint is "Title", or "Album, or Artist - Album".
- **A tick box takes its words in the same `<label>`**, after the box, so that pressing them ticks it. With no words it has an `aria-label` that says what it selects: "Select Dune (2021)", "Select all files". The box over the queue is "Select all groups", or "Clear the selection" while some but not all are ticked.

A name is a few words in sentence case with no colon: "Titles in", "TVDB API key", "Subscriber PIN, if your key needs one". It says what the value is, not what to do.

### The line under it

One line in `detail`, 4px under the field, for one of two things.

- **A note**, in the `note` slot of `FormField`: an example of what the field makes, such as "Example: " and the file name in mono, or, for a saved key or token, where it is kept: "Kept in your system keychain", with no full stop. It is `text-supporting`. A field whose result can be guessed, or with nothing saved, has none. What a whole section does is a paragraph in the page.
- **What is wrong**, in `error`. It takes the note's place, in `text-error`, and says how to put it right: "TVDB rejected that key. Check the key and, if it needs one, the PIN." The field takes `invalid` with it, which gives it a `text-error` edge and `aria-invalid`. Alone it is read out as it appears (`role="alert"`); in place of a note it is read when the typing pauses, as the note is. `FormField` does both.

A template is checked as it is typed. A number is checked when the form is sent, and focus goes to the first field that is wrong; from then on it is checked as it is typed. A key is checked by the service, and its message goes once either field of the form is changed. It stands under the key, which alone is marked wrong, even if the PIN could be the cause; what was typed is kept, and the button can be pressed again.

In the form a row opens there is no room beneath, so what is wrong is one [`StatusText`](#line-of-status) with `tone="bad"` and `role="alert"` **at the end of the form, after the buttons**. The buttons stay where they are when it appears. The fields point to it with `aria-describedby`.

One empty field that the whole form is for blocks its button, with the reason: "Paste a token first". In a form of several numbers the button can be pressed and what is missing is said then.

A hint inside an empty field (`placeholder`) says what may be typed, or what leaving it empty means: "Album, or Artist - Album", "none", "single". For a stored token or key it is "Paste another to replace it"; with none stored there is no hint.

### Width and size

| Where                                                  | Height | Width                                                                    |
| ------------------------------------------------------ | ------ | ------------------------------------------------------------------------ |
| A template, a token, a key, or anything else long      | 32px   | All there is                                                             |
| A drop-down under its name, and the title search (`class="search"`) | 32px | `--size-field`, 280px                                         |
| A drop-down in a row of controls (`class="wide"`)      | 32px   | What the choice in use needs, from 160px to 280px, then it is cut        |
| A drop-down in a dialog                                | 32px   | The dialog's, which sets `--size-field` itself                           |
| A number in the form a row opens                       | 24px   | 80px                                                                     |
| A tick box                                             | 16px   | 16px, and it takes a press up to 5px outside its edge                    |

A form of one or two fields with its buttons beside them is a `form` with the class `fields`, and `two` for two fields: the names on one line, the fields and the buttons on the next, the message under its own field. Two fields share the width two to one. Up to 760px wide, everything takes a line of its own, 8px apart, and a button keeps its width. A [question in place](#question-in-place) goes inside the `row act`, where the buttons were.

### Text input

`TextInput`.

- `mono` for a path, a template or a code. The font is then `code`.
- `size="small"` in the form a row opens, and nowhere else. It is never `mono`.
- `invalid` with a message, never by itself.
- Nothing typed in this app is prose, so it is never spell-checked.
- A token, a key or a PIN has `type="password"` and `autocomplete="off"`.
- A number has `type="number"` with `min` and `max`. It keeps the browser's up and down arrows, which show under the pointer and with focus. They are used often: do not hide them.
- Something typed in a number that is not one, such as "-", stays in the field and gives the model `NaN`, never the empty value. The browser itself calls it empty, which would save it as "none". Read the model with `typed()` from `src/typed.ts`: empty is `null`, and what is not a whole number is `NaN`, which the rules in `core/` refuse with their message.
- A field that must be filled in has `aria-required="true"`. The form has `novalidate` where the app words its own messages.
- The limits: season 0 to 999, episode 1 to 9999, last episode 2 to 9999, disc 1 to 99, track 1 to 999. Season, disc and last episode may be empty, with the hints "none", "none" and "single".
- In the form a row opens, Escape closes it as Cancel does, and focus goes back to the code that opened it.

### Drop-down

`SelectInput`, with an `<option>` for each choice. It is the browser's own select, so typing finds a choice and the arrow keys move between them. The app draws both the field and the open list.

- The list is a pop-up: `surface-popup`, a 1px `outline-control` edge, `radius-md`, the overlay shadow and 4px of padding, 4px from the field. It is at least as wide as the field and opens upwards where there is more room. After ten rows it scrolls.
- The field has a 12px chevron at its right. It is as at rest while its list is open, with the focus on the choice in use.
- A choice is a 32px row in `body` and `text-main`, 8px at its sides, `radius-sm`, with no gap between rows. The one in use has `here` with its 1px `here-edge`, the one under the pointer `tint-choice`, and the one the keyboard is on the focus ring, drawn inside it. The rows of the Options menu have the same hover.
- Escape shuts the list and nothing else. What the field stands in does not see a key pressed in the open list. On a closed one Space, Enter and the arrows open it and change nothing.
- It acts at once outside a form. In a form it waits for the form's button, as Move to and Merge into do.
- When its choice has work to do, the field shows the new one once that is done, and stays as it was if it fails.
- There is never an empty choice in the list. If one of them is what is so without choosing, it comes first: "Aired order", "A new group". Sizes go by size and the default says so: "100% (default)". Where any guess would be a mistake, the field starts with what to do, "Choose a group", as an `<option value="" hidden>`: it stands in the field, is not in the list, and the form's button is blocked until something is chosen. What Merge into starts at is under [The three dialogs](#the-three-dialogs).
- Forced colours keep the chevron, and outline the choice in use in `Highlight`.

### Tick box

`TickBox`, 16px, drawn by the app so that the mixed state shows a dash. `CheckOption` is a tick box with a `label` and a `note`, for Settings.

- `checked`, and `indeterminate` when some but not all of what it stands for is ticked.
- Ticked or mixed, it is filled `action` with a 1px `here-edge`, since the fill alone is too close to a dark row. The check and the dash are `on-action`. Under the pointer, or with the pointer on its words, an empty box takes `outline-action` and `tint-action`, and a full one `action-hover` with its edge as it is.
- It acts at once. If the change cannot be saved, the box goes back to what still holds.
- The note of an option says what it does or what happens without it, in sentences, with no full stop after the last. An option that needs another one says so first: "Needs album tags on. Written in place in the same way".
- `CheckOption` has its name in `body`, 8px after the box, and its note under it in `detail` and `text-supporting`. Both are in the `<label>`, so both are read out and both can be pressed.
- In the Options menu a row is a `<label>` of 32px with the box, 8px, and the words in `body`. The sentence is its `v-tip` and is also there as `sr-only`. A ticked row takes no tint of its own. Each box is a Tab stop. How the menu opens and closes is under [Options menu](#options-menu).
- On the selected row an empty box takes `outline-control-strong`, which the row sets.
- Forced colours use the system's own tick box.
- In the queue only the box of the selected row is a Tab stop, since the arrow keys move between rows. In the list of files the boxes together are one stop as well: [File row](#file-row).
- **Select all** stands above the list it is for, before the list views or in the first column's heading. Empty, it ticks every row in the view. Mixed or full, it clears them, and so does Escape. Over the queue it stands 12px before the views.

### Look of a field

| State             | Text input and drop-down                               | Tick box, empty                               |
| ----------------- | ------------------------------------------------------ | --------------------------------------------- |
| Rest              | `surface-control`, 1px `outline-control`, `text-main`  | The same, `radius-sm`                         |
| Under the pointer | `outline-action` edge                                  | `outline-action` edge, `tint-action`          |
| Focus             | 2px ring in `focus`, 2px outside                       | The same                                      |
| Wrong             | `text-error` edge, also under the pointer              | None                                          |
| Held              | A drop-down only: as at rest, pointer `progress`       | The same                                      |
| Pressed           | As under the pointer                                   | The same                                      |
| Blocked           | None                                                   | `--opacity-disabled`, pointer `not-allowed`   |

What is typed is `body`, a hint `text-quiet`. A 32px field has 12px at its sides and `radius-md`; a small one 8px, `radius-sm` and `detail`. In the problem row the edges take that fill's own colours, as a button's do.

### Held, and blocked

- `disabled` on a drop-down or a tick box means held for a moment, while the app is busy. It keeps its look, its place in the Tab order and its focus, and does not respond. It is `aria-disabled` to a screen reader. Every setting takes `:disabled="store.busy"`. Episode order and the box beside it wait for a lookup of their own group too, as the buttons there do. What only chooses for a form (Move to, Merge into) or only selects (the ticks of the queue and the files) is not held.
- `blocked` is for a tick box that can do nothing until another option is on. It is true or false, unlike a button's, on `TickBox` and `CheckOption` alike. The box dims, its words do not, and its note says what it needs. It can still take focus, and shows ticked if that is what is stored. It is the only thing that dims a field.
- A text input is never held. The button of its form is.

### Markup of a form

```html
<!-- A name above, and a line under it that is an example or what is wrong -->
<FormField label="Films template" :error="errors.movie.join(' ')">
  <template #default="field">
    <TextInput v-bind="field" v-model="draft.movie" mono maxlength="500" :invalid="errors.movie.length > 0" />
  </template>
  <template #note>Example: <span class="mono">{{ example("movie") }}</span></template>
</FormField>

<!-- A drop-down on Settings, or in a dialog with v-model -->
<FormField v-slot="field" label="Titles in">
  <SelectInput v-bind="field" :model-value="store.settings.language" :disabled="store.busy" @update:model-value="saveSettings({ language: $event })">
    <option v-for="[code, name] in LANGUAGES" :key="code" :value="code">{{ name }}</option>
  </SelectInput>
</FormField>

<!-- One field with its buttons beside it -->
<form class="fields" @submit.prevent="setToken(token)">
  <FormField id="tmdb-secret" v-slot="field" label="TMDB API read access token">
    <TextInput v-bind="field" v-model="token" type="password" autocomplete="off" :placeholder="stored ? 'Paste another to replace it' : undefined" />
  </FormField>
  <div class="row act">
    <ActionButton type="submit" aria-label="Save the TMDB token" :blocked="token ? undefined : 'Paste a token first'">Save</ActionButton>
    <ActionButton v-if="stored" id="remove-tmdb" variant="quiet" removes aria-label="Remove the TMDB token">Remove</ActionButton>
  </div>
</form>

<!-- Two: the button that checks the key says so -->
<form class="fields two">
  <FormField id="tvdb-secret" v-slot="field" label="TVDB API key" :error="tvdbRejected">…</FormField>
  <FormField v-slot="field" label="Subscriber PIN, if your key needs one">…</FormField>
  <div class="row act"><ActionButton type="submit" aria-label="Check and save the TVDB key" :blocked="key ? undefined : 'Paste a key first'">Check and save</ActionButton></div>
</form>

<!-- The title search -->
<form class="row" novalidate>
  <TextInput id="search-title" v-model="query" class="search" aria-label="Search title" placeholder="Title" aria-required="true" maxlength="200" />
  <SegmentedSet v-model="kind" label="Type" :options="kinds" />  <!-- not for an album -->
  <ActionButton type="submit" :blocked="query ? undefined : 'Enter a title to search for'">Search</ActionButton>
</form>

<!-- In the floating bar over the files, while any are ticked -->
<span class="numbers"><label>Move to <SelectInput v-model="moveTo" class="wide">…</SelectInput></label></span>

<!-- In a row of controls -->
<div class="row numbers">
  <label>Episode order <SelectInput class="wide" :model-value="…" :disabled="busy">…</SelectInput></label>
  <label class="pick"><TickBox :checked="group.keepNumbers" :disabled="busy" @change="…" /> Keep these numbers in the new names</label>
</div>

<!-- The form a row opens -->
<form class="row numbers edit" novalidate :aria-label="`Season and episode for ${file.source}`">
  <label>Season <TextInput v-model="numbers.season" size="small" type="number" min="0" max="999" placeholder="none" :invalid="…" aria-describedby="numbers-error" /></label>
  <ActionButton size="small" type="submit" aria-label="Save the season and episode">Save</ActionButton>
  <ActionButton variant="quiet" size="small">Cancel</ActionButton>
  <StatusText v-if="numbersError" id="numbers-error" tone="bad" role="alert">{{ numbersError }}</StatusText>
</form>

<!-- A setting -->
<CheckOption label="Rename subtitles too" note="Keeps language tags such as .en.forced" :checked="store.settings.subtitles" :disabled="store.busy" @change="…" />

<!-- One that waits for another -->
<CheckOption label="Write tags into Ogg, Opus and M4A files too" note="Needs album tags on. …" :checked="…" :disabled="store.busy" :blocked="!store.settings.tags" @change="…" />
```

`tests/fields.test.ts` holds the names, the states and the contrast above.

## Messages and status

How the app says what happened, how something stands and how far work has got. `NoticeBanner`, `StatusPill`, `StatusText`, the count of a `ListItem`, `ProgressBar` and `announce`. All but the last two take a `tone`, one of the four in `src/tone.ts`.

### Which one says it

| To | Use |
| --- | --- |
| Say what just happened, or what stands in the way of the whole page | [Message](#message) |
| Name the state of one thing, beside its name | [Label](#label) |
| Explain one thing: why it is as it is, or what is wrong with it | [Line of status](#line-of-status), under it |
| Show the state of an item in a list | [Count in a list](#count-in-a-list), with the state in words as the item's note |
| Show how far counted work has got | [Progress](#progress) |
| Tell a screen reader what changed on screen | [Said aloud](#said-aloud) |
| Say why a button cannot be pressed | The button's own reason: [When it cannot be pressed](#when-it-cannot-be-pressed) |
| Say what is wrong with a field | [The line under it](#the-line-under-it) |
| Say that a list or a page is empty | A `p` with `supporting` in the place of what is missing, or under the page's heading when the whole page is empty, with no tone: what it means, and what to do next if there is something |

- Say a thing once. A line under a name does not repeat the label beside it, and a row does not repeat the reason its message gives.
- A message is about the page, or about the one item the pane shows. Something about one row of several is a line under the row.
- Words that only help, such as an example or what a setting does, are no status: they are plain `supporting` text.

### What each tone means

| `tone` | Means | For example |
| --- | --- | --- |
| `ok`, green | Done | Confirmed, Complete, changes made, a token that is set |
| `warn`, amber | Wants a look; the work can go on, or went on, without it | Check this match, a change that was **Skipped** while the rest went on, anything the person stopped, an item left out because it could not be read |
| `bad`, red | It ended the work, or a person has to act before the work can go on | Choose a match, a file that cannot be renamed, a batch that something cut short and the change that **Failed** and did so, a record of a batch that cannot be read and so cannot be undone, an action that did not work |
| `off`, grey | Nothing to decide and nothing wrong | Suggested, Looking up, Ready, Applying, Not started, Undone, Not set, a plain notice |

- Nothing is `ok` before it has happened. What a batch will do is `off`, and each group turns `ok` when its last change is made.
- What the person stopped is `warn`, wherever it is told: `byPerson` in `core/batch.ts` says whether a message is about that.
- One thing has one tone everywhere it is shown: its label, its count and its message agree. A group with one file that cannot be renamed is `bad` as a whole on Preview, since it holds up the batch.
- A tone never stands alone. The words say the same without the colour.

### Message

`src/components/NoticeBanner.vue`. `tone`, the words, and an `action` slot. A filled box: `body` text, 8px above and below, 16px at the sides, radius `md`.

**Where it goes.**

- **A strip under the top bar** for what is about the whole app: an action that failed, what start-up found. It lives in `App.vue`, runs edge to edge and has no radius. Any action that fails shows here through `run()` or `fail()`; a page does not draw its own.
- **In the page**, for what is about that page: at the top of the area it concerns, under its heading, in the 16px gap of the rest. On Add files, whose heading is inside the drop zone, it is above the zone. In an item's header it comes last, under the supporting line.

**Its button** is default, regular size, and there is one at most.

- A strip has **Dismiss**, which clears it and puts focus on the page's heading. An error stays until then, or until an action goes through; a notice, until it is dismissed. If the same action is tried again it stays while that runs, so the page does not jump.
- A message in a page has a button only for the thing to do about it: Restore, Show the first. It is not dismissed; it goes when what it says is no longer so.

**Its words.** What matters most comes first and in bold when a second sentence follows it: "**2 changes could not be made.** Everything else went through." One sentence alone is not bold, and neither is a strip whose whole text comes from a source, the system or the store.

**Several at once.** Different things take a message each, in the order: the result, then what went wrong. As strips: the plain notice, what start-up found, then the error, nearest the page. Reasons that stop the same thing, such as all that is wrong with a plan as a whole, share one message, each on a line of its own (`span` with `block`) and none bold; it comes after the message about single files. When each concerns a file, the message gives the count and the files are listed under it, each a mono name with a line of status.

**A batch's result** is one message when it ended early, amber or red: the reason in bold, then how many changes were made and that History can undo them. The page's heading is "Stopped part-way", or "Nothing was changed". "**The disk is full.** 14 of 35 changes made. History shows which, and can undo them." A batch that finished has the heading "Changes applied" and a green message that names the folder in mono, or how many folders: "23 changes made in `/media/Library`. History can undo them."; changes passed over have an amber one under it. Where to go next is in the footer, not in the message. The outcome is also announced, since focus goes to the heading. In History the same message says how many changes ended each way: "**You stopped the batch.** Of its changes: 14 done, 21 not started. Undo puts back what was done."

**Role.** `role="alert"` on a strip that appears by itself: an error, a stop, what start-up found. The plain notice has none, and nor has a message in a page: focus moves to the page's heading, which it follows.

### Label

`src/components/StatusPill.vue`. `tone` and one to three words in sentence case. `small` text, 2px above and below, 8px at the sides, fully round. No dot, no icon, never a button.

- It follows the name of its thing on the same line, 8px after it. In a group's header `GroupHeading` places it, given `kind`, `tone` and `status`, with the name in its slot; in any other heading, a `row` holds the heading and the label.
- In a table of changes it sits at the right edge: in History only when the outcomes differ, so a batch in which everything was done has none, and on Preview only while the batch is applied, "Done" in green and "Working" in grey.
- What a thing is, rather than how it stands, is not a label: Film, TV and Music are a `KindTag`, and "new folder" is quiet text in a change row, in the place of an old name.

### Line of status

`src/components/StatusText.vue`. `tone`, and `as="p"` where it stands as a paragraph of its own; otherwise it is a `span`. `detail` text with no fill, on the area's own surface.

- It goes directly under what it explains, on a line of its own. In a `ChangeRow` it is under the new name, in a `NameRow` under the name, and in a `FileRow` it takes the new name's place.
- `off` when nothing is wrong. Under a group's name the line that says how it was read and matched is `warn` or `bad` only while the group is Check this match or Choose a match, and `off` for every other state.
- A row has one. What is wrong comes before a note on it.
- It wraps and is never cut, however long.
- On the row being worked on, which has the warning fill, it takes `on-warning`, the text colour of that fill, whatever its tone.
- `role="alert"` only when it appears in answer to what the person just did, as under a form.

### Count in a list

`ListItem` draws it: `count` on the fill of `tone`, flush right and as tall as the item, with `unit` as one word in the singular for a screen reader ("file", "change").

- `note` is the state in words, the same as the item's label where it is open: "Suggested", "Complete", "Unreadable". On Preview it is "Ready" or, with a problem, "Needs attention"; while the batch is applied it is "Waiting", "2 of 5 made" or "Done". It never repeats the count.
- `count` is the whole number and does not count down or up as work goes on.
- `busy` makes the number pulse while something is on its way for that item alone.
- `alert` adds a problem inside an item that is otherwise fine, in amber after the note. It is given as words, "1 problem", and reads "Suggested · 1 problem". An item that is `bad` has none.
- With nothing to count, as for "Unreadable record" in History, `count` is a single space, so the colour stays, and `unit` is left out. Never 0 for something unknown.
- A list with no states, as in Settings, has no `count` and no `tone`.

### Progress

`src/components/ProgressBar.vue`. `label`, which names the work for a screen reader ("Lookups done"), `value`, `max`. It always has words beside it that say the same, and a way to stop within reach.

- Work on a list: in the floating bar over the list, which `LookupProgress` draws, with Stop.
- Work on the whole page, as applying a batch: `under`, along the rule of the pane bar, with the count on the button that started it and Stop in the footer.
- The words are "3 of 7 groups done". While a source makes the app wait they are "Waiting for MusicBrainz, 13 s", then "Trying MusicBrainz again". They fit on one line, so the bar keeps its height.
- Work with no known end has no bar. Which sign it gets is in [Which sign for which wait](#which-sign-for-which-wait).

### Said aloud

`announce()` from `src/store.ts` tells a screen reader what a sighted person sees change: something was confirmed, moved, removed, saved or finished. One short sentence in the past tense with a full stop. Work that begins by itself, and a wait on a source, are said once as they begin: "Looking up 7 groups.", "MusicBrainz is busy. Lookups will carry on when it answers." Not for a failure, which the strip's `alert` says already, and never for something that is not also visible. An action that goes well shows nothing beyond its own effect: there is no green message for it. A batch is the one exception, since its result has a page of its own.

### Words

- Whole sentences with a full stop in a message and a line of status. A label has none, and neither has the one-word reason a file was set aside: "Sample".
- Say what happened, then what to do or what it means. No "Error", "Oops", "Please" or "successfully".
- **Changes**, never "operations". "14 of 35 changes made."
- A batch that ran to its end is **Complete**, also when some changes were skipped; one the person ended is **Stopped**; one that something cut short is **Interrupted**; one put back is **Undone**; a record that cannot be read is **Unreadable**. A change is **Done**, **Failed**, **Skipped** or **Not started**.
- A key or token is **Set** or **Not set**. Where it is kept is the note under its field.
- A message from the system goes through `sentence()`, which adds the full stop it may lack.

### Markup of messages and status

```vue
<!-- App.vue: a strip for an action that failed. The key reads the same words out again. -->
<NoticeBanner v-if="store.error" :key="store.failures" :tone="byPerson(store.error) ? 'warn' : 'bad'" role="alert"
  >{{ store.error
  }}<template #action>
    <ActionButton @click="dismiss(() => (store.error = ''))">Dismiss</ActionButton>
  </template>
</NoticeBanner>

<!-- In a page: what stands in the way, and the way to it -->
<NoticeBanner v-if="clashes" tone="bad"
  ><b>{{ plural(clashes, "file") }} cannot be renamed as planned.</b>
  Leave the affected files out, or change the match in Matching.
  <template v-if="firstProblem" #action>
    <ActionButton aria-label="Show the first group with a problem" @click="showFirstProblem">Show the first</ActionButton>
  </template></NoticeBanner
>

<!-- A message with its files listed under it -->
<NoticeBanner tone="warn"><b>2 changes could not be made.</b> Everything else went through.</NoticeBanner>
<div role="list" aria-label="2 changes">
  <NameRow v-for="({ name, reason }, index) in store.applied.warnings" :key="index" :name="name" :reason="reason" tone="warn" />
</div>

<!-- A label after a heading, and a line under a group's name -->
<div class="row">
  <h3>The Movie Database</h3>
  <StatusPill tone="ok">Set</StatusPill>
</div>
<StatusText v-if="why" as="p" :tone="whyTone">{{ why }}</StatusText>

<!-- An item of a list -->
<ListItem :current="current" tone="warn" note="Stopped" :count="35" unit="change">12/21/2026, 11:42:00 AM</ListItem>
```

## Rows

A line of a list. `ListItem` and `GroupRow`, `FileRow`, `ChangeRow`, `NameRow`, and what goes with them: `FilePath`, `InFolder` and `AsideList`. Every list in the app is made of these; a page lays out no row of its own.

### Which row

| The list holds | Use |
| --- | --- |
| Things to open in the pane beside it: groups, batches, the sections of Settings | [List item](#list-item); on Matching, where each can be ticked, `GroupRow`, which draws one with its tick box |
| The files of one group, to check and correct before anything is renamed | [File row](#file-row) |
| Changes: what the batch will do, is doing or has done | [Change row](#change-row) |
| Files or folders the batch does not rename: left where they are, set aside, unreadable, not made, or removed for being empty | [Name row](#name-row) |

### What every row keeps to

- **The old name on the left, the new one on the right**, on every screen, in `code`: the old one `supporting`, the new one main text. There is no arrow between them. A screen reader hears "becomes".
- A row of one line is 32px (`--size-row`), and so is a row of headings. It grows only by what it holds: words that wrap, a line under the name, a form, or the two names one over the other. A list item is 62px, since it always has two lines.
- Rows run from edge to edge of their area with 16px at each side, and a 1px `outline-area` line between them. They have no fill, no corners and no hover of their own unless the whole row can be pressed, as only a list item can. The one other fill is a problem being worked on, in a file row.
- What is wrong with a row, or why it is so, is a [line of status](#line-of-status) under the new name. How a change came out is a [label](#label) at the right edge.
- A button in a row is `size="small"` and named with the row's thing: "Leave out Severance.S01E01.mkv".
- The rows sit in an element with `role="list"` and an `aria-label` that counts them, "12 files". The headings are outside it.
- In a window up to 760px wide the two names stand one over the other: on Matching in the order of the columns, in a list of changes the new name first.

### Folder over a column

A folder that every path in a column shares is said once, after the column's heading, and left out of the rows.

- Work it out with `commonFolder()` from `core/paths.ts`, which returns it with its last slash. Give it to `InFolder` in the heading, and leave it out of the rows: `FilePath` takes it as `within`, a `ChangeRow` is given names that are cut already.
- `InFolder` shows nothing when there is no shared folder, so it needs no condition.
- On Matching it is cut with an ellipsis when space is short, and its tooltip has the whole of it. On Preview it is `whole`, which wraps, since what the preview shows is all there.
- On Preview the folder new names go in is left out when the header says it already, beside Change. History says its folder in the line under the batch's name, so its headings have none.
- On Preview the folder over the new names is the group's destination. The folders inside it are rows of the tree, though every file may share them.
- What is left of a path still says every folder the files do not share.

### Path

`FilePath`, for a path in a table whose rows stay on one line, as in a `FileRow`. `path`; `tip`, the full path when `path` is only the end of it; `within`; `supporting` when the whole of it is supporting text, as an old name is.

Its folders are supporting text and give way first when space is short, then its name. The ending, `.mkv` or `.en.srt`, is never cut, because it says which of a title's files this is. A path anywhere else is a `mono` span that wraps.

### List item

`src/components/ListItem.vue`, in the `side` slot of a `SplitView`, which makes the list one stop for Tab with the arrow keys moving through it.

- The slot is the name: a title and its year in brackets in `supporting`, "OK Computer (1997)", or a batch's date and time.
- `by` is an album's artist, before the state: "Radiohead · Ready". It gives way first when space is short. Films and shows have none.
- `note`, `tone`, `count`, `unit`, `alert` and `busy` are the item's state: [Count in a list](#count-in-a-list).
- `current` is the one open in the pane. `entry` gives the first item the tab stop while none is open, as on Preview's summary.
- An item given no `note` is the [outline](#what-draws-its-own-outline) of one on its way.
- `plain` is for `GroupRow` alone, which draws the line and the tint itself so that they run under the tick box. `GroupRow` is given the group as `item`, `current` and `ticked`, and says `tick` and `open`; the words are its own work.

### File row

`src/components/FileRow.vue`. A row of the `.files` grid on Matching, whose three columns every row shares: what the file is, its name now, its new name.

- The first cell holds the tick box, in a `label` as tall as the row, and the `EpisodeCode`. Both stay whatever is in the third cell. The code of a button is named "S01E01: change season or episode for Severance.S01E01.mkv", or "disc or track", with the first part of that as its `v-tip`: "Change season or episode". The code is a small button where the number can be corrected, plain text where it cannot, and `problem` when the number is what is wrong. A number read one way and matched another says both: "#1 as S01E01".
- The third cell is the new name; or what is wrong, as a line of status in amber, with no button; or, in plain `supporting` text since nothing is wrong, "Left out of the next batch." with Include after it, or "Appears once a match is chosen."
- `problem` marks a file something is wrong with. `current` is the one whose form is open, which takes the warning fill from edge to edge. A file with nothing wrong opens the same form with no fill. The [form](#markup-of-a-form) is inside the row, under the names, and ends in Save and Cancel; for a problem in Save and Leave out, which both go on to the next problem, and Escape closes it.
- `heading` is the row of headings, which stays put over the list: the box that ticks them all, "Select all files", then the number of files; then a [sort heading](#sort-heading) with its `InFolder` over each name.
- While a file has a problem, the right edge of the headings has a `row` with `role="group"`: an amber label, "2 problems" and then "Problem 1 of 2", and Previous and Next, small and named "Previous problem" and "Next problem". They open the form of the next one down the list and go round at its ends.
- An album's Tracks view uses the same row, only to read: no boxes, and codes that are not buttons. Its headings are the views, "Title" and "File" with its `InFolder`. A row is the track's number, its title with the length in `mono supporting` at the right of the cell, and its file in main text. A track with no file is a `problem` with "No file for this track" in amber. A file on no track comes last, a `problem` with its own number, "On no track" in `supporting`, and its name.
- The list is one stop for Tab for its boxes and one for its codes. Up and Down go from row to row, box to box or code to code, and stop at the ends; Home and End go to the first and the last. Include and an open form are Tab stops of their own. Shift-click ticks every file from the last one ticked, as in the queue.

### Change row

`src/components/ChangeRow.vue`, for Preview and History. The names wrap and are never cut.

| Property | What it says |
| --- | --- |
| `before` | The old name. Left out when nothing had a name before |
| `what` | In its place, the kind of change, in `text-quiet`: "new folder", "existing folder", "new metadata file", "downloaded artwork" and, in History, where every change is a row, "album tags written" |
| `after` | The new name |
| `gone` | In place of `after`, for something that is taken away: "removed empty folder". Its own name is `before` |
| `depth`, `folder` | On Preview, how many folders deep the new name sits, 16px each, and that it is a folder |
| `outcome` | A tone and words for the label at the right edge |
| `reason`, `reasonTone` | The line under the new name. `bad` also turns the new name red |
| `beforeTip`, `afterTip` | The full paths, where the names are shortened |

- A folder's name ends in a slash. A folder that is renamed has its old name as `before`, as a file has.
- `outcome`, in History, is given to every row or to none: Done, Failed, Skipped and Not started, only when the batch's outcomes differ. On Preview it appears while the batch is applied, Done in green and Working in grey, and a row still to come has none, takes the class `waiting` and is quiet.
- `reason` on Preview is the problem, in `bad`, or a note in `off`: why a copy has another name, `Named as another version of "Dune.2021.mkv".`, or why a track's tags are left alone. In History it is why the change failed, in `bad`, or was skipped, in `warn`, unless the message over the list says it.
- The slot at the right edge holds one button, Leave out, on a row with a problem or a note on its name. It goes while a batch is applied.
- `heading` is the row of headings, with the slots `before` and `after`: "Current name" and "New name" on Preview, also while the batch is applied, "Old name" and "New name" in History. Its own slot holds the list's views.
- A row given nothing is the [outline](#what-draws-its-own-outline) of one on its way. `ends` gives it a label's outline at the right edge, for a list whose rows will have an `outcome`.
- What holds for the whole group is said once, not on every row: "Album tags are written in 12 tracks.", a line of status in `off` under the group's name. A track whose tags are left alone says why on its own row.

### Name row

`src/components/NameRow.vue`. `name`, which wraps; `reason` with its `tone`, on a line under it; and in the slot, one small button on the reason's line. With no reason the name is `supporting`, since the heading over the list says why it is there. A folder's name ends in a slash here too.

| List | `reason` | `tone` | Slot |
| --- | --- | --- | --- |
| Files set aside, in the queue's foot | "Sample", "Extra" | None | Include |
| What could not be read, in the queue's foot | The system's words | `warn` | None |
| Changes that could not be made, on the result | Why | `warn` | None |
| Folders that will be removed, last on Preview's summary, under the `h3` "2 folders left empty will be removed" | None | None | None |
| Files left where they are, under the group's changes and the `h3` "Left where they are" or "Left where it is" | None | None | None |

### List under a list

`src/components/AsideList.vue`, in the foot of the queue: name rows that are closed until asked for. `label` is their number in words with no full stop, "2 files set aside as samples or extras". `tone="warn"` when something went wrong, as with "2 items could not be read". The chevron points right when it is closed and down when it is open. One is open at a time, and it scrolls by itself, so the queue above keeps its room. The component sees to that and to the list's role and name. What could not be read comes before what was set aside.

### Markup of rows

```vue
<!-- Matching: headings, then files -->
<div class="files scroll">
  <FileRow heading>
    <span class="pick small">…</span>
    <span class="row nowrap colhead">
      <SortHeading :direction="direction('source')" @click="sortBy('source')">Current name</SortHeading>
      <InFolder :folder="folders.source" />
    </span>
    …
  </FileRow>
  <div class="rows" role="list" :aria-label="plural(group.files.length, 'file')" @focusin="stopAt" @keydown="moveRow">
    <FileRow v-for="file in files" :key="file.id" :problem="isProblem(file)" :data-file="file.id">
      <span class="row nowrap code">
        <label class="pick"><TickBox :aria-label="`Select ${file.source}`" … /></label>
        <EpisodeCode editable …>{{ file.label }}</EpisodeCode>
      </span>
      <FilePath :path="file.source" :tip="file.path" :within="folders.source" supporting />
      <span class="new"><span class="sr-only">becomes </span><FilePath :path="file.target" :within="folders.target" /></span>
    </FileRow>
  </div>
</div>

<!-- Changes: a file, a new folder, one that is removed, one that failed -->
<ChangeRow heading>
  <template #before>Old name</template>
  <template #after>New name</template>
</ChangeRow>
<div role="list" :aria-label="plural(listed.length, 'change')">
  <ChangeRow before="severance.s01e01.mkv" after="Severance (2022) - S01E01.mkv" />
  <ChangeRow what="new folder" after="Season 01/" />
  <ChangeRow before="Severance.S01/" gone="removed empty folder" />
  <ChangeRow before="a.mkv" after="B.mkv" :outcome="['bad', 'Failed']" reason="The disk is full." reason-tone="bad" />
</div>

<!-- Files the batch leaves alone -->
<AsideList label="2 files set aside as samples or extras">
  <NameRow v-for="file in store.queue.skipped" :key="file.id" :name="file.source" reason="Sample">
    <ActionButton size="small" :aria-label="`Include ${file.source}`" @click="include(file.id)">Include</ActionButton>
  </NameRow>
</AsideList>
```

## Areas and bars

The frame a page is built from. A page holds a `SplitView` or a `PageArea`, and a `StepFooter` if it is a step of the wizard. Everything inside them goes in one of the parts below; a page draws no header, band or bar of its own.

### Which part

| To show | Use |
| --- | --- |
| A list, and the one item of it that is open | [Split](#split) |
| A page with no list: a result, or nothing here yet | [Page area](#page-area) |
| The name of a list, what acts on it, and the views of it | [List header](#list-header) |
| What is open in the pane, and what can be done with it | [Item header](#item-header) |
| One part of what the pane shows | [Section](#section) |
| What concerns every item of the list, on a page whose list has no actions of its own | [Pane bar](#pane-bar) |
| What to do with the ticked rows, or with a whole list, now | [Floating bar](#floating-bar) |
| The way back and the way forward of a step | [Step footer](#step-footer) |

### What every bar keeps to

- The nested step above and below, the surface step at the sides, and a line of controls 32px tall between them. That is why the rules under two bars side by side meet; a bar with only words in it keeps the height.
- Its name or words are on the left and wrap in their own column. Its buttons stay at the top right.
- A rule in `outline-area` on the side that faces the content, and no radius. The floating bar is the exception: it lies over a list, so it has the control outline, the `md` radius and the overlay shadow, until the split stacks.

### Split

`src/components/SplitView.vue`. The list is 300px wide and the pane takes the rest.

| Prop | What it is |
| --- | --- |
| `list` | What the list holds, for a screen reader: "Groups", "Confirmed groups", "Batches", "Settings sections" |
| `detail` | What the pane shows: "Selected group", "Selected batch" |
| `current` | The key of the open item. When it changes, the pane goes to its top and the item is brought into view in the list |

| Slot | Holds |
| --- | --- |
| `head` | A `ListHeader`. Left out when there is a `bar` |
| `side` | The list items |
| `float` | A `FloatingBar`, or `LookupProgress`, which is one |
| `foot` | `AsideList`s |
| `bar` | A `PaneBar` |
| `item` | An `ItemHeader`. Left out only when nothing is open |
| default | `PaneSection`s and nothing else |
| `over` | A `FloatingBar` for the list in the pane |

Give a slot its `v-if` on the `template`, so that an empty one takes no room. The list is one tab stop, and the arrow keys, Home and End open items as they go. When an action takes away the control that had focus, as Move, Merge, Remove and `Confirm all` do, focus goes to the pane: `focusOn(".pane")`.

Where the split stacks, the order from the top is the list's header, the list, its floating bar, its foot, the pane bar, and the pane.

### Page area

`src/components/PageArea.vue`. `label` says what it holds, for a screen reader. Slot `head` takes an `ItemHeader` with the page's `h1`; the default slot takes messages and text, 16px apart. `fill` stretches its last block to the height left over and has no `head`: only Add files uses it, for the [drop zone](#drop-zone), whose own words are the heading.

### List header

`src/components/ListHeader.vue`.

- `name` is one word: "Queue", "History", "Settings". It is the page's `h1`. Matching has a hidden `h1` of its own, "Matching", so there it takes `as="h2"`.
- The default slot takes the buttons that act on the list, at the default rank: Files then Folder over the queue, Refresh over the batches, none over the settings. Several that do one thing go in a `row` with `role="group"` and a name.
- Slot `views` takes the box that ticks the whole list, then the list's `ViewTab`s in a named group. They rest on the rule.

### Item header

`src/components/ItemHeader.vue`.

- The default slot takes the name, in one of these: `GroupHeading` for a group; for anything else an `h2.title`, in a `row` with its `StatusPill` if it has one; in a page area, the page's `h1`.
- Slot `action` takes what can be done with the item: quiet buttons first, the primary last. A question in place takes the place of all of them.
- Slot `more` takes what there is to say about the item, in this order: one supporting line, or a `StatusText` for each thing said about the group, then a `NoticeBanner`. A field or a list never goes here. Leave it out when there is nothing to say.

| Pane | Name | `action`, in order | `more` |
| --- | --- | --- | --- |
| A group in Matching | `GroupHeading`, with "by" the artist and the year in supporting text | Merge, only when there is a group of its kind to merge with; Remove; then Confirm and next as the primary, or Next group at the default rank when the group is confirmed or has no match | Why it was matched, in the tone of its state when it waits on the person |
| A group in Preview | The same | Only when files go into folders: "Organise inside" as a `fieldname`, the folder in `mono`, "Use the added folder" once it was changed, and Change. While the batch is applied, no buttons | How many tracks get album tags, then one `StatusText as="p" tone="bad"` for each problem of the group, however many. A problem of one file is on its row |
| Preview's summary | `h2.title`, "Summary" | None | None: what it says is the first section |
| A batch in History | `h2.title`, when it was, and its `StatusPill` | Remove, for a batch that is finished or undone; Stop, while it is being undone; Undo as the primary | How many changes and where, and what Undo will do. Then the banner, when the batch stopped or cannot be read |
| A section of Settings | `h2.title`, the section's name | On Naming with the Custom preset: "Not saved yet" in supporting text once something changed, and Save as the primary. Otherwise none | None |
| A page area | `h1` | None | None |

### Section

`src/components/PaneSection.vue`. It draws the rule between itself and the one before.

| `kind` | For | Room around it | Width |
| --- | --- | --- | --- |
| Left out | Something to read or fill in | 16px all round, 16px between its blocks | The pane, up to 800px without the padding |
| `tools` | What acts on the section under it: finding a match | 8px above and below, 16px at the sides, 8px between | The pane |
| `rows` | A list of rows | None; the rows pad themselves | The pane |

- `heading` draws an `h3`. Give one when the pane has more than one thing to read, unless the section is the first and the item header already names it. A list of changes has an `h3.sr-only` in the slot: "Changes in this group", "What changed". `tools` and the files in Matching have none; their list, set or form has a name of its own.
- Slot `beside` takes a `StatusPill` after the heading. Slot `note` takes a sentence or two under it, in supporting text.
- In `rows`, the list is an element with the class `scroll`. It scrolls by itself, and the section shrinks to 112px, about three rows, before the pane starts to scroll.
- When the queue's view lists no group, the pane has no item header and one section with a supporting line: "Every group is confirmed. Preview shows their new names." or "No group is confirmed yet."

### Pane bar

`src/components/PaneBar.vue`. `name` is the page's `h1` and says what the list is of, or what is happening to it: "Changes", "Applying changes". `note` is a few words with no full stop unless it is a sentence: "41 in 6 groups". The default slot takes the buttons, and slot `progress` a `ProgressBar` with `under`, which runs along the rule. Only Preview has one: `NavTab` for Summary, then `OptionsMenu`, both disabled while the batch is applied. Its `note` is then a sentence, "Nothing here can be changed until they are made.", and its progress bar is named "Changes applied".

### Floating bar

`src/components/FloatingBar.vue`. A bar has one subject.

- `label` names it for a screen reader: "Selected groups", "Reading files", "Lookups", "Suggested matches", "Move the selected files". Over the queue the first of these that applies is shown, in that order.
- The default slot takes a count in words with no full stop: "2 selected", "5 suggested matches".
- Slot `action` takes one button at the default rank, or two, the second quiet. One that does not apply is left out, as Merge is with one group ticked. One that applies but cannot be done with what is ticked is blocked and says why: "An album cannot be merged with a film or show". A field goes before the button that uses it, and the bar then takes `as="form"` and `@submit.prevent`, so that Enter works.
- For ticked rows, Escape clears the ticks and focus goes back to the list. There is no Clear button.

### Step footer

`src/components/StepFooter.vue`. Slot `back` takes the way back, or what ends the step, on the far left. The default slot takes a supporting line on what is still in the way, then the step's one primary. Its words stay on the left and right of one line, and wrap within their own side.

| Page | `back` | Line | Primary |
| --- | --- | --- | --- |
| Matching | Clear queue | "7 groups left to confirm", or "No confirmed file has a match" | Preview changes, blocked with the same words until every group is confirmed |
| Preview | Go to Matching; Stop while it is applied | What holds Apply up | Apply, with the number of changes |
| Preview with nothing confirmed | None | None | Go to Matching |
| The result | Go to History | None | Go to Matching, also when the queue is empty |

Add files, History and Settings have none.

### Markup of a page

```vue
<div class="page">
  <SplitView :current="batch.id" list="Batches" detail="Selected batch">
    <template #head>
      <ListHeader name="History"><ActionButton :loading="refreshing" :disabled="store.busy" @click="refresh">Refresh</ActionButton></ListHeader>
    </template>
    <template #side><ListItem v-for="item in store.batches" :key="item.id" … /></template>
    <template #item>
      <ItemHeader>
        <div class="row">
          <h2 class="title">{{ when(batch.createdAt) }}</h2>
          <StatusPill :tone="stateOf(batch)[0]">{{ stateOf(batch)[1] }}</StatusPill>
        </div>
        <template #action><ActionButton variant="primary" …>Undo</ActionButton></template>
        <template #more><p class="supporting">…</p></template>
      </ItemHeader>
    </template>
    <PaneSection kind="rows">
      <h3 class="sr-only">What changed</h3>
      <div class="scroll">…</div>
    </PaneSection>
  </SplitView>
</div>

<!-- A list with views, on a page that has its own h1 -->
<ListHeader name="Queue" as="h2">
  <div class="row" role="group" aria-label="Add to the queue">…</div>
  <template #views>…</template>
</ListHeader>

<!-- Over the queue, and over the files -->
<template v-if="suggested" #float>
  <FloatingBar label="Suggested matches">
    {{ suggested }} suggested matches
    <template #action><ActionButton aria-label="Confirm all suggested matches" @click="confirmAll">Confirm all</ActionButton></template>
  </FloatingBar>
</template>
<template v-if="pickedHere.length" #over>
  <FloatingBar as="form" label="Move the selected files" @submit.prevent="movePicked" @keydown.esc="clearPicked">
    {{ pickedHere.length }} selected
    <template #action>
      <span class="numbers"><label>Move to <SelectInput v-model="moveTo" class="wide">…</SelectInput></label></span>
      <ActionButton type="submit" aria-label="Move the selected files">Move</ActionButton>
    </template>
  </FloatingBar>
</template>

<!-- Sections of a pane -->
<PaneSection heading="TVmaze">
  <template #note>TV shows only. Needs no account.</template>
</PaneSection>
<PaneSection heading="The Movie Database">
  <template #beside><StatusPill tone="ok">Set</StatusPill></template>
  <template #note>Films, shows and episode titles.</template>
  <form class="fields">…</form>
</PaneSection>
<PaneSection kind="rows" heading="Left where they are">
  <div class="names scroll" role="list" aria-label="2 files">…</div>
</PaneSection>

<!-- A page with no list, and its footer -->
<PageArea label="Result">
  <template #head><ItemHeader><h1 tabindex="-1">Changes applied</h1></ItemHeader></template>
  <NoticeBanner tone="ok">…</NoticeBanner>
</PageArea>
<StepFooter>
  <template #back><ActionButton @click="go('history')">Go to History</ActionButton></template>
  <ActionButton variant="primary" @click="go('review')">Go to Matching</ActionButton>
</StepFooter>
```

## Pop-ups and dialogs

What opens over the page. Little does: a page says and asks things in place, and something opens over it only when a person asked for it.

### What opens

| For | Use | In the app |
| --- | --- | --- |
| Something the person asked to read | [Dialog](#dialog), `reading` | Match details, Keyboard shortcuts |
| One choice an action needs before it can run | [Dialog](#dialog) | Merge |
| A check before something that cannot be taken back, or that moves files | [Question in place](#question-in-place), never a dialog | Clear queue, Undo, Stop, removing a record or a token |
| Options to switch on and off without leaving the page | [Options menu](#options-menu) | Preview |
| One of several values | [Drop-down](#drop-down) | Merge into, Move to, Episode order, Settings |
| A few words about a control, or words that are cut off | [Tooltip](#tooltip) | Options, blocked buttons, paths |
| What to do with ticked rows, or a whole list | [Floating bar](#floating-bar) | The queue, and the files in Matching |

The system's own question is asked in one case, from `desktop/main.ts`: closing the window or quitting while files are being changed. The window may be gone before a question in it could be answered.

### What every one keeps to

- `surface-popup`, a 1px `outline-control` edge and `radius-md`, or `radius-sm` for a tooltip.
- A dialog dims the page with `scrim` and has no shadow. The others leave the page as it is and have the overlay shadow.
- The browser puts it over everything else (`showModal`, `popover`, the open list of a select), so none has a `z-index`, and nothing cuts it off.
- Escape closes the one on top, with any tooltip on it, and leaves what is under it. So does a press outside it. Nothing typed is ever lost by it.
- Focus goes back to the button that opened it. When an action took that button away, focus goes to the pane.
- 16px or more from the window's edge for a dialog; 4px from its control for a menu, a list or a tooltip.

### Dialog

`src/components/AppDialog.vue`. Three slots, one under the other, and `open()` and `close()` on its ref.

- `title`: its name, in a few words, and the name a screen reader gives it.
- The default slot: what there is to read, or the one field. Only this part scrolls. Its name and buttons stay in view.
- `actions`: at the bottom right, first the button that closes it, with `type="submit"`, then the primary if there is one. Words about the object, such as "In use", go before them and are pushed to the left.

| | A choice | `reading` |
| --- | --- | --- |
| Width | 400px | 640px |
| Name | `heading`, 16px from the edges, no rule | `title`, in a bar with a rule under it |
| Buttons | 16px from the edges, no rule | In a bar with a rule over it |
| Its body | 16px at the sides, 16px between | 16px all round |
| Closes with | Cancel, quiet | Close, quiet beside a primary and default alone |
| Focus as it opens | The field | The body, so it starts at the top and the arrow keys scroll it |

In a narrow window it is as wide as the window less 16px at each side, and never taller than the window less the same.

A dialog never opens another, holds one field at most, and is not opened by the app itself. Its buttons need no `aria-label`, since its name holds the object.

### The three dialogs

**Merge**, `MergeDialog`. Its name is what is merged: "Merge Severance (2022)" or "Merge 3 groups". One `FormField`, "Merge into", with its note "The files take on that group's match and type." It lists the groups as the queue does, and only those of the same kind: an album is never merged with a film or show.

- From a group's header it starts at "Choose a group", and Merge is blocked with "Choose a group first". With one group to choose from, that one is chosen.
- From the ticked groups it starts at the one on screen if it is ticked, else at the first with a match.

**Match details**, `CandidateDetails`, `reading`. Its name is the title with the year in supporting text, "(year unknown)" without one. The poster is on the left. Beside it are the description, for a film or show, and 16px under it the facts; with no poster they take the whole width. Up to 600px wide the poster stands above them, and is as small as a card's when the window is as short as that too.

- The facts are a `dl`, names in `fieldname`, 8px between rows, one with no value left out: Source, Type, Artist, Released, Country, Format, Tracks, Edition, Fit, Language, then the IDs in `mono`. The year is in the name and is not said again.
- The source is a `WebLink` to the match's page, with the address in its tooltip.
- Use this is the primary. For the match in use there is none, and "In use" stands on the left in `label`.
- It closes by itself when a new search takes the match away.

**Keyboard shortcuts**, in `App.vue`, `reading`. A `dl` of key caps and what they do. A change to a shortcut changes this list and the README's.

### Options menu

`OptionsMenu`: an `id`, a `label`, its `options` and `disabled`. A default button that says how many are on, "Options 4", and under it a list of [tick boxes](#tick-box) with 4px of padding.

- It is in line with the right edge of its button, and opens upwards when there is no room below.
- It stays open while boxes are ticked. Its button closes it too, and so does leaving it with Tab, or `disabled`.
- The note of an option opens beside the menu, on the left, so it does not cover the next one. Where that leaves it less than 160px it goes under the row.

### Tooltip

`v-tip`, from `src/tip.ts`, on the control itself. It is in `detail`, up to 360px wide.

- It opens half a second after the pointer comes to rest, and at once for keyboard focus. Escape, a scroll, a press or moving off hides it.
- It is under its control, or over it when there is no room.
- `v-tip.clipped` shows only while the words are cut off, and holds the whole of them.
- What it says is read out as the control's description, after any description the control has.
- It says why a button is blocked, what an option does, or the whole of a path. It never holds the only words for something that has to be known, and never a link or a button. Never the `title` attribute.
- The pointer cannot be moved onto it. That falls short of WCAG 1.4.13 on purpose: over a list, it would stand in the way of the rows under it.

### Markup of pop-ups

```vue
<!-- Something to read -->
<AppDialog ref="help" reading>
  <template #title>Keyboard shortcuts</template>
  <dl class="keys">…</dl>
  <template #actions><ActionButton type="submit">Close</ActionButton></template>
</AppDialog>

<!-- One choice -->
<AppDialog ref="dialog">
  <template #title>{{ title }}</template>
  <FormField label="Merge into">
    <template #default="field">
      <SelectInput v-bind="field" v-model="into">
        <option v-if="!picked" value="" hidden>Choose a group</option>
        <option v-for="item in options" :key="item.key" :value="item.key">{{ nameOf(item) }}</option>
      </SelectInput>
    </template>
    <template #note>The files take on that group's match and type.</template>
  </FormField>
  <template #actions>
    <ActionButton variant="quiet" type="submit">Cancel</ActionButton>
    <ActionButton variant="primary" :blocked="picked ? undefined : 'Choose a group first'" @click="merge">Merge</ActionButton>
  </template>
</AppDialog>

<!-- A menu, and tooltips -->
<OptionsMenu id="preview-options" label="Options" :options="menu" :disabled="applying" @toggle="toggle" />
<ViewTab v-tip="'Every track has a file'" …>Tracks</ViewTab>
<strong v-tip.clipped="candidate.title">{{ candidate.title }}</strong>
```

## Waiting and adding

What shows while the app works, and where files come in. A wait says what is being waited for, in the place where it was started or where its result will be, and never covers the page.

### Which sign for which wait

| The wait | Sign | In the app |
| --- | --- | --- |
| Files are being read, and how many there are is not known | Words that count, with Stop | The [drop zone](#drop-zone) on Add files; [a bar](#files-being-read) over the queue |
| Work with a total | The count on the button that started it, `loading="count"`, and a [progress bar](#progress) where the page has room for one | Restore; Apply and Undo; lookups, which nobody pressed a button for, have the bar alone |
| Work with nothing to count, from a button | `loading` on that button | Search, Merge, Move, Save on a file's numbers, Include, Use this, Check and save, Refresh |
| Something about to appear where there is nothing yet | Its [outline](#outline) | Matches, a preview, History's first read, a batch's changes, a poster |
| Something on screen being worked out again | It stays, with a few words beside its name, and what would act on it waits | Preview's pane bar says "Working out the new names" and Apply is `disabled` |
| One item of a list | `busy` on its [count](#count-in-a-list) | A group being looked up |
| Anything under 200ms | Nothing | |

A wait gets one sign. The exception is work with a total, whose button and bar say the same count.

### What every wait keeps to

- It is held back for 200ms. `loading` and the outlines see to that themselves; words wait with `useHeld()` from `src/held.ts`, which is given what is being waited for and is true once that has lasted.
- What is on screen stays until what replaces it is here. A list is not emptied to be read again, and one that cannot be read again keeps its rows.
- Nothing moves when the wait ends: what comes takes the room its outline had.
- Empty is said only once it is known. History says "No batches yet" after it has been read, and "History could not be read", with Refresh, when it could not.
- Work over files, which may take minutes, has a Stop beside its words. Restore has none: it only finds again what was there.
- Words that count use `tabular-nums`, so that they do not shake.
- A screen reader hears a wait once as it begins, through `announce()`: "Reading files.", "Restoring the last queue." Counts are not read out. What is being filled has `aria-busy`.

### Outline

`src/components/SkeletonBlock.vue`, in the area outline's colour.

| `shape` | Stands for | Its size |
| --- | --- | --- |
| `line`, when left out | A line of text | As tall as a line of the text around it. `width` is `number` (3 characters), `short` (10), `medium` (22, when left out) or `long` (38) |
| `image` | A picture | Fills the place it is given, with a picture's sign in it |
| `block` | A fill with no words, such as the count of a list item | What its place gives it |
| `button` | A button | The words of the button go in the slot and give it its width; `quiet` leaves out the edge |
| `pill` | A label | The words of the label go in the slot |

- It pulses, and with reduced motion it is still. It is `aria-hidden`.
- Outline only what is not known yet. A page that waits keeps its real headings, columns and buttons.
- Draw as many rows as there will be when that is known, up to 8, and 5 when it is not. They stand outside the element with `role="list"`.
- Something with a layout of its own is outlined by its own component, so that the two cannot drift apart. A page draws `SkeletonBlock` itself only for the header of History's first read.

### What draws its own outline

| Component | When | What shows |
| --- | --- | --- |
| `ListItem` | Given no `note` | Its name, its state, and the block its count will be on. It is not a button |
| `ChangeRow` | Given nothing, or only `ends` | The old name and the new, and with `ends` a label |
| `MatchCard` | Given `null` | [The whole card](#while-a-match-is-on-its-way) |
| `SummaryStats` | Given no counts | A number over each label, which is there already |
| `PosterImage` | From when it has a picture to fetch until that is here | The picture's sign. With no picture, or one that does not load, the words FILM, TV or MUSIC |

### Drop zone

`src/components/DropZone.vue`. Where files are dropped or picked. Its content is centred: a heading, a supporting line, and its buttons. Nothing else in the app has a dashed edge.

| State | Property | Look | Words |
| --- | --- | --- | --- |
| At rest | None | Dashed control outline on `surface-control` | "Drop a folder or files here", then Add folder as the primary and Add files |
| Files are held over the window | `over` | Violet edge, `tint-action` | "Drop to add" |
| Files are being read | `still` | Area outline, no dashes: there is nothing to do here | "Reading files", "214 files found so far", then Stop |

- On Add files it fills the page and its heading is the page's `h1`. The buttons are hidden while files are read, so focus goes to the heading as reading begins and as it ends.
- On every other page it covers the page, under the top bar, only while files are held over the window. It is `over`, with "Drop to add" and, when the queue has groups, "They join the 12 groups in the queue." The page is as it was when the files leave.
- Only files light it up. Dragged text or a picture from the app does nothing. While a batch is applied or files are being read the pointer says that they cannot be dropped, and nothing lights up.

### Files being read

`src/components/ReadingFiles.vue`, a [floating bar](#floating-bar) over the queue for files added from Matching: "Reading files, 214 found", with Stop. It takes `reading`, the store's own, and says `stop`. It comes before the lookups' bar, which follows once the files are in the queue, and after the bar for ticked rows, which the person is using.

From any other page there is no sign until the files are in: the page is about something else, and Matching has them when it is opened.

### What adding came to

- **Files were added.** Matching opens from Add files as soon as they are in the queue, while their lookups run. Any other page stays.
- **None were added.** An amber strip under the top bar with Dismiss: "No video or music files were found there.", "Those 29 files are in the queue already." or "That file is in the queue already." It goes when files are read again.
- **Something could not be read.** The strip adds "2 items could not be read." when nothing was added, and Matching opens, where they are listed in the queue's foot.
- **It was stopped.** Nothing is added, not even what had been found, and nothing shows but the page as it was. A screen reader hears "Stopped. Nothing was added."
- **It failed.** The [error strip](#message), as for any action.

### Markup of waiting and adding

```vue
<!-- Add files -->
<PageArea label="Add files" fill>
  <DropZone :over="store.dropping" :still="reading">
    <h1 tabindex="-1">{{ reading ? "Reading files" : store.dropping ? "Drop to add" : "Drop a folder or files here" }}</h1>
    <p v-if="reading" class="supporting count">{{ plural(store.reading?.files ?? 0, "file") }} found so far</p>
    <p v-else class="supporting">Video and music files are grouped by show, film or album and matched for you to confirm.</p>
    <ActionButton v-if="reading" aria-label="Stop reading files" @click="stopReading">Stop</ActionButton>
    <div v-else class="row">
      <ActionButton variant="primary" :disabled="store.busy" @click="run(api.addFolder)">Add folder</ActionButton>
      <ActionButton :disabled="store.busy" @click="run(api.addFiles)">Add files</ActionButton>
    </div>
  </DropZone>
</PageArea>

<!-- Words held back like any other sign -->
const reading = useHeld(() => !!store.reading);

<!-- Outlines of rows, while there is nothing to show -->
<template v-if="loading"><ListItem v-for="n in expected" :key="n" /></template>
<template v-if="!changes"><ChangeRow v-for="n in Math.min(batch.count, LOADING)" :key="n" :ends="mixed" /></template>

<!-- Outlines a page draws itself: a header -->
<div class="row title"><SkeletonBlock /><SkeletonBlock shape="pill">Complete</SkeletonBlock></div>
<SkeletonBlock shape="button">Undo</SkeletonBlock>
```
