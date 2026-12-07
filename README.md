
# Quiet Care — Smart-Home Monitoring Simulator

**Module:** LZSCC.241 — Human-Computer Interaction  
**Project:** #5 — Quiet Care (Modified)  
**University:** Lancaster University Leipzig  
**Status:** Core prototype implemented — final evaluation in preparation  
**Last updated:** 7 December 2026  

## Live Prototype

**[Launch Quiet Care Simulation](https://zeyadzido1-alt.github.io/HCI_GP_AB1/)**

The prototype runs directly in a web browser without requiring additional software or physical hardware.

## Project Overview

Older adults living alone can face risks that other people don't notice right away. But a home that alerts about everything quickly becomes distracting, intrusive or easy to ignore.

Quiet Care is a browser-based smart-home simulation that explores this trade-off. The participant plays the older resident. They move her around a four-room apartment with the keyboard, follow her daily routine, and respond when the smart home talks to them. Carers, family and emergency services are never played; they appear only as background messages in the Alerts panel.

Across three in-game days, the house behaves in three different ways (Conditions A, B and C). This allows us to investigate notification effectiveness, usability, trust and perceived intrusiveness.

## Research Question

How effectively can a smart-home system use severity-based alerts to help carers identify and respond to risks involving older adults living alone, while maintaining trust and minimizing intrusiveness within the household?

The prototype has evolved towards evaluating these concerns from the resident's perspective.

## Prototype Development

The first interactive prototype was presented on 17 November 2026.

The updated prototype, including the three experimental conditions and preliminary evaluation findings, was presented on 1 December 2026.

### Implemented Features

- Isometric four-room apartment containing a bedroom, bathroom, kitchen and living room.
- Keyboard-controlled resident movement and environmental interactions.
- Collision detection and household tasks.
- Day, sunset and night cycles.
- Simulated household incidents and monitoring devices.
- Three experimental conditions within one session.
- Severity-based alerts and participant response options.
- Customizable monitoring devices and intrusiveness meter.
- In-game questionnaires and final comparison questions.
- Automatic interaction logging and CSV data collection.
- Browser-based deployment through GitHub Pages.
- Read-only carer dashboard displaying resident status, task progress and severity-based notifications.
- Automatic upload tracking and local storage of pending evaluation results.


## Experimental Conditions

| Condition | Description |
|---|---|
| Home A — Standard | Loud, full-screen red alarms. |
| Home B — Calm | Gentler notifications with explicit severity labels. |
| Home C — Custom | Calm notifications with participant-selected monitoring devices and an intrusiveness meter. |

Each participant experiences all three conditions in an assigned order.

## Controls

| Key | Action |
|---|---|
| WASD / Arrow keys | Move the resident |
| E | Interact with objects |
| 1 | I'm fine |
| 2 | Call carer |
| 3 | Request emergency help |
| P | Activate help pendant |

## Development Roadmap

| Phase | Target Date | Status |
|---|---|---|
| Project planning and initial research | 8 November | Completed |
| Initial interactive prototype | 17 November | Completed |
| Core simulation and monitoring functionality | 30 November | Completed |
| Pilot evaluation and third presentation | 1 December | Completed |
| Final testing protocol | 6 December | Completed |
| Questionnaire confirmation and prototype freeze | 7 December | Pending |
| Final participant testing | 9 December | Planned |
| Data consolidation | 10 December | Planned |
| Initial data analysis | 12 December | Planned |
| Final presentation slides | 14 December | Planned |
| Final presentation | 15 December | Planned |
| Internal project completion | 17 December | Planned |
| Final report and code submission | 18 December | Planned |

Internal development targets are subject to group agreement and prototype readiness.

## Technology

| Technology | Purpose |
|---|---|
| HTML | Application structure |
| CSS | Interface styling and visual presentation |
| JavaScript | Simulation logic and interactions |
| SVG | Apartment, character and environmental graphics |
| GitHub Pages | Live prototype deployment |
| GitHub Issues and Projects | Task and progress management |
| GitHub Wiki | Project documentation |

All household incidents and sensors are simulated. No physical sensors or additional hardware are required.

## Repository Structure

    HCI_GP_AB1/
    ├── grandma-apartment/
    │   ├── assets/
    │   ├── index.html
    │   ├── carer.html
    │   ├── config.js
    │   ├── style.css
    │   ├── game.js
    │   └── README.md
    ├── index.html
    └── README.md


The grandma-apartment directory contains the simulation implementation. The root index.html provides access to the prototype through GitHub Pages.

## Running the Prototype

### Online

Open the [live simulation](https://zeyadzido1-alt.github.io/HCI_GP_AB1/).

### Locally

Clone or download this repository and open `grandma-apartment/index.html` in a web browser. If required, serve the directory using a local development server.

## Evaluation

A preliminary evaluation was conducted with six participants, producing 18 simulated days and 126 incident records.

The final evaluation targets 30–35 participants using a within-subject design.

Evaluation measures include:

- Response accuracy and response time.
- Alert severity matching.
- Task disruption and perceived interruption.
- Trust and perceived intrusiveness.
- Overall usability using the System Usability Scale (SUS).
- Monitoring preferences and user autonomy.

Quantitative data is collected through automatic logs and questionnaires, supported by five post-game interview questions.

Detailed methodology and preliminary findings are available on the [User Evaluation Wiki page](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/User-Evaluation).

## Team

| Member | Original Role |
|---|---|
| Zeyad | Project Manager; Documentation Co-Lead |
| Yousef | Research Lead; Documentation Co-Lead |
| Victor | Design Lead; Implementation Co-Lead |
| Maria | Implementation Co-Lead |
| Patrick | Evaluation Lead |

Updated final-phase responsibilities are documented in [Team Roles and Contributions](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Team-Roles-and-Contributions).

## Project Documentation

| Page | Description |
|---|---|
| [Wiki Home](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki) | Project overview and navigation |
| [Project Plan](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Project-Plan) | Development phases and objectives |
| [Research and Requirements](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Research-and-Requirements) | Background research and system requirements |
| [Design and Prototyping](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Design-and-Prototyping) | Design decisions and prototype development |
| [User Evaluation](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/User-Evaluation) | Evaluation methodology and results |
| [Team Roles and Contributions](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Team-Roles-and-Contributions) | Team responsibilities |
| [Weekly Progress Logs](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Weekly-Progress-Logs) | Weekly progress and individual contributions |
| [Meeting Notes and Decisions](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Meeting-Notes-and-Decisions) | Group decisions and milestones |

## Project Management

- [GitHub Issues](https://github.com/zeyadzido1-alt/HCI_GP_AB1/issues)
- [Project Board](https://github.com/users/zeyadzido1-alt/projects/1)

## AI Assistance Disclosure

AI tools may be used to support planning, documentation and implementation. Any AI assistance will be disclosed in the final report, and all team members remain responsible for understanding and verifying their contributions.


AI tools may be used to support planning, documentation and implementation. Any AI assistance will be disclosed in the final report, and all team members remain responsible for understanding and verifying their contributions.
