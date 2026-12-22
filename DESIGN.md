---
name: Earendil CRM
description: Internal CRM for Earendil's ~20 staff: client master, lead-to-payment workflow, tasks, GST and annual compliance tracking for ~500 clients, with WhatsApp/email reminders.
colors:
  ground: "#F5F5F5"
  surface: "#FFFFFF"
  text: "#242424"
  muted: "#616161"
  border: "#E0E0E0"
  appbar: "#0A2A66"
  primary: "#0A3D91"
typography:
  body:
    fontFamily: Segoe UI (system stack)
  mono:
    fontFamily: Cascadia Mono / Consolas (system stack)
rounded:
  control: "4px"
  card: "6px"
spacing:
  unit: "4px"
---

# Earendil CRM: design system

## Overview
Follows Microsoft 365 / Dynamics 365 conventions so it feels familiar to corporate staff:
a 48px brand app bar (menu, product name, global search, help, user menu), a light navigation pane that collapses
to a 52px icon rail (remembered per browser; a drawer on phones), and white cards on a light grey ground.

## Colour
Ground `#F5F5F5`, cards `#FFFFFF`, text `#242424`, secondary text `#616161`, borders `#E0E0E0`.
App bar `#0A2A66` (dark blue); the one action colour is `#0A3D91` (hover `#08327A`, pressed `#062661`).
States are a coloured 8px dot plus text (green done, orange waiting, red blocked/overdue, blue info), never a
filled pill. Neutral labels (entity type, source) are grey tags with 4px corners. Values the system set
automatically carry a small lightning "Auto" mark in the column or field label, not on every cell.

## Typography
System UI stack (Segoe UI on Windows): page title 20px/600, card title 15px/600, body and table cells 14px,
table headers 13px/600. Monospace only for identifiers (lead code, task ref, PAN, GSTIN, CIN, DIN). Dates,
amounts and counts use the body font with tabular figures.

## Layout
Every page: breadcrumb, title, actions on the right. Summary tiles are cards (label over value). Tables sit in a
card with the filter bar on top; every row is single-line (44px, 40px dense), text never wraps (ellipsis instead),
numbers right-aligned, header row on `#FAFAFA`. A second line in a cell is only for a code or owner beneath a name.

## Shape and depth
4px corners on controls and tags, 6px on cards, 8px on dialogs. Cards use a soft two-layer shadow instead of a
border; only menus, dialogs and the task drawer float higher.

## Motion
120-240ms ease-out, opacity/transform only; prefers-reduced-motion honoured.
