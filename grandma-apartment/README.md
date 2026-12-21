
# Quiet Care — Simulation Implementation

**Module:** LZSCC.241 — Human-Computer Interaction  
**University:** Lancaster University Leipzig  
**Status:** Final prototype completed  
**Last updated:** 21 December 2026

## Overview

This directory contains the completed Quiet Care smart-home monitoring simulation, developed to investigate notification effectiveness, usability, privacy, trust and user autonomy from the perspective of an older resident living independently.

## Implementation

The simulation uses HTML5, CSS, JavaScript and SVG.

Implemented functionality includes:

- Interactive isometric apartment.
- Resident movement and household interactions.
- Simulated daily routines and incidents.
- Three experimental monitoring conditions.
- Severity-based notifications.
- Customizable monitoring devices.
- Intrusiveness scoring.
- Read-only carer dashboard.
- In-game questionnaires.
- Automatic interaction logging and CSV exports.

## File Structure

| File | Purpose |
|---|---|
| index.html | Main simulation interface |
| game.js | Gameplay, incident handling and interaction logic |
| config.js | Simulation settings, timings and data upload configuration |
| style.css | Interface styling |
| carer.html | Read-only carer monitoring dashboard |
| assets/ | Graphical resources and simulation assets |

## Running the Prototype

The prototype can be accessed through [GitHub Pages](https://zeyadzido1-alt.github.io/HCI_GP_AB1/).

For local execution, open a terminal in the root repository directory and run:

```bash
python3 -m http.server 8000
```

Then open:

http://localhost:8000/grandma-apartment/

A modern browser with JavaScript enabled is required.

For demonstration sessions, use a dummy participant identifier and disable live research uploads in the local configuration.

## Evaluation

The completed prototype was evaluated through a six-participant pilot study followed by a final within-subject evaluation involving 23 complete participant sessions.

The evaluation included automatic gameplay logs, questionnaires, SUS and structured post-game interviews.

## Project Documentation

For complete installation instructions, evaluation results, analysis methodology, team contributions and AI assistance disclosure, refer to the following:

- [Main README](../README.md)
- [Project Wiki](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki)
- [User Evaluation](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/User-Evaluation)
- [Final Report](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Final-Report)
