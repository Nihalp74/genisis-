# 006 The look

29 December 2026. Accepted for 0.7.0. Self-reviewed.

- **One thing glows.** A thread with a bead for each task shows progress, and a lit bead marks the open app. Warm light is not used for decoration anywhere else.
- **The project picker is the title.** The name appears once above HERO, Board and Atlas, and choosing another project happens there.
- **Three frames.** Under 700 px a floating dock holds five apps and the rest open from Apps. From 700 px a rail holds all nine. From 1240 px the rail shows names beside the icons. The 700 px limit is in `style.css` and in `usePhone`.
- **Contents follow their pane, not the window,** so one app in a narrow pane looks as it does on a phone.
- **Kanban columns sit side by side on a phone** and are swiped, so a column is never far below another.
- **Motion answers an action** and is off when the device asks for less motion.
- The browser tests open every app at five sizes and fail if anything is wider than the screen.
