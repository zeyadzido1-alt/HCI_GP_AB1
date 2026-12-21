
Repository: https://github.com/zeyadzido1-alt/HCI_GP_AB1

# Quiet Care — Smart-Home Monitoring Simulator

**Module:** LZSCC.241 — Human-Computer Interaction  
**Project:** #5 — Quiet Care (Modified)  
**University:** Lancaster University Leipzig  
**Status:** Implementation and final evaluation completed  
**Last updated:** 21 December 2026

## Live Prototype

[Launch Quiet Care Simulation](https://zeyadzido1-alt.github.io/HCI_GP_AB1/)

## Project Overview

Quiet Care is an interactive, browser-based smart-home simulation investigating the relationship between safety, trust, usability, privacy and notification intrusiveness for older adults living independently.

Participants play Margaret, a 78-year-old resident, completing everyday household activities and responding to simulated incidents and monitoring alerts across three experimental conditions.

The prototype is a research simulation rather than a validated healthcare or emergency monitoring product. No physical sensors are required.

## Research Questions

- How does notification design affect response accuracy, response time and perceived interruption?
- How do monitoring systems affect trust and perceived intrusiveness?
- How do users balance privacy, autonomy and safety when choosing their monitoring devices?

## Implemented Features

- Interactive isometric four-room apartment.
- Keyboard-controlled resident movement and household interactions.
- Simulated daily routines and safety incidents.
- Three experimental monitoring conditions.
- Severity-based alerts and participant response options.
- Customizable monitoring devices and an intrusiveness meter.
- In-game questionnaires and final comparison questions.
- Automatic interaction logging and CSV data collection.
- Read-only carer dashboard.
- Local storage and evaluation data upload tracking.
- Browser-based deployment through GitHub Pages.

## Experimental Conditions

| Condition | Description |
|---|---|
| Home A — Standard | Loud, full-screen red alarms with full monitoring coverage. |
| Home B — Calm | Gentler notifications with full monitoring coverage. |
| Home C — Custom | Participant-selected monitoring devices and a choice between gentle and loud alerts. |

Each participant experiences all three conditions in an assigned order.

## Controls

| Key | Action |
|---|---|
| WASD / Arrow keys | Move the resident |
| E | Interact with objects |
| Space | Bed interaction |
| 1 | I'm fine |
| 2 | Call carer |
| 3 | Request emergency help |
| P | Activate help pendant |

## Software Requirements

- A modern desktop web browser with JavaScript, SVG and local storage support. A recent stable version of Chrome or Firefox is recommended.
- Python 3.10 or newer for optional local HTTP hosting.
- Git 2.x if cloning the repository rather than downloading the source archive.
- Ubuntu or another operating system supporting the above tools.

The prototype uses HTML5, CSS, JavaScript and SVG. No Node.js installation, npm packages or compilation step is required. The listed software versions are recommended configurations rather than verified minimum compatibility requirements.

## Installation and Running on Ubuntu

Clone the repository:

```bash
git clone https://github.com/zeyadzido1-alt/HCI_GP_AB1.git
cd HCI_GP_AB1
```

Alternatively, extract the source code included in the final submission and open a terminal in the extracted repository folder.

Start a local HTTP server:

```bash
python3 -m http.server 8000
```

Open the following address in a web browser:

http://localhost:8000/grandma-apartment/

The game should display the loading screen followed by the facilitator setup screen, where a participant ID and experimental condition order can be selected.

An optional read-only carer dashboard is available at:

http://localhost:8000/grandma-apartment/carer.html

For demonstration purposes, use a clearly labelled dummy participant ID. Live research uploads must be disabled in the local configuration before completing demonstration sessions to avoid contaminating the evaluation dataset.

## Repository Structure

```text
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
```

The grandma-apartment directory contains the simulation implementation. The root index.html provides access to the prototype through GitHub Pages.

## Development Completion

| Phase | Status |
|---|---|
| Project planning and research | Completed |
| Initial interactive prototype | Completed |
| Core simulation and monitoring functionality | Completed |
| Pilot evaluation | Completed |
| Final testing protocol | Completed |
| Questionnaire confirmation and prototype freeze | Completed |
| Final participant testing | Completed |
| Data consolidation and validation | Completed |
| Quantitative and qualitative analysis | Completed |
| Final presentation | Completed |
| Final project report | Completed |
| Recorded demonstration | Completed |

## User Evaluation

The evaluation consisted of an initial formative pilot study involving six participants, followed by a summative within-subject evaluation.

The final evaluation produced:

- 24 identifiable participant sessions.
- 23 complete sessions covering Homes A, B and C.
- 69 simulated days.
- 551 incident records.
- 10,732 interaction events.
- 23 retained qualitative interview records.

One incomplete session (PC4) was excluded from the repeated-measures quantitative comparisons. Pilot data and internal development tests were kept separate from the final dataset.

Evaluation methods included:

- Automatic gameplay and interaction logs.
- Post-condition questionnaires.
- System Usability Scale (SUS).
- Final monitoring preference questions.
- Five structured post-game interview questions.

## Main Findings

| Measure | Home A | Home B | Home C |
|---|---:|---:|---:|
| Median reply accuracy | 42.9% | 71.4% | 80% |
| Median serious-event response time | 2.00 s | 3.30 s | 2.75 s |
| Total false alarms | 42 | 25 | 20 |
| Total incorrect "I'm fine" responses while hurt | 21 | 13 | 6 |
| Median perceived interruption (1–5) | 4 | 3 | 2 |
| Total unmet needs | 24 | 13 | 29 |

Home A produced the fastest responses but the lowest reply accuracy. Home B achieved the fewest unmet needs in the simulation, while Home C provided the highest reply accuracy and lowest perceived interruption.

The mean overall SUS score was 56.85. Additionally, 22 of 23 participants preferred to live in Home B or Home C.

The findings demonstrate trade-offs between notification effectiveness, privacy and monitoring coverage within the simulated environment.

## Evaluation Data and Analysis Reproduction

The prototype produces four CSV files per participant:

- `events.csv` — recorded interactions and gameplay events.
- `incidents.csv` — incident details, alerts, responses and outcomes.
- `ratings.csv` — questionnaire responses and usability ratings.
- `days.csv` — daily performance and simulated outcomes.

Anonymised evaluation logs and supporting analysis documents are to be included separately in the final coursework submission archive rather than published as identifiable participant data on GitHub.

### Quantitative analysis

To reproduce the reported comparisons:

1. Open the participant CSV files using Python, spreadsheet software or an equivalent statistical analysis tool.
2. Group files using the anonymised participant identifiers.
3. Exclude incomplete sessions, superseded exports and internal development tests.
4. Retain the 23 complete sessions for the main within-subject comparisons.
5. Group the relevant observations by Homes A, B and C.
6. Calculate participant-level response accuracy, response time, false alarms, unmet needs and questionnaire ratings.
7. Calculate descriptive totals and medians for each condition.
8. Use Friedman tests for three-condition comparisons, Wilcoxon signed-rank tests for paired comparisons and Spearman correlations for monitoring intrusiveness and associated outcomes.
9. Calculate the overall SUS score using the standard 10-item SUS scoring method.

Statistical significance values are exploratory because multiple comparisons were not corrected.

The quantitative analysis document provides the metric definitions, exclusions and reported results. No standalone automated analysis script is supplied in this repository.

### Qualitative analysis

The five post-game interview questions were analysed using descriptive thematic coding.

Seven direct participant responses were treated as primary evidence, while sixteen facilitator summaries were treated as supplementary observations because their provenance could not be independently confirmed.

The qualitative analysis document contains the coding results, participant quotations, recurring themes and limitations.

### Expected analysis output

The reproduced results should show median reply accuracy of approximately 42.9%, 71.4% and 80% for Homes A, B and C respectively, alongside an overall mean SUS score of 56.85, when using the same inclusion criteria and metric definitions.

Further methodological details are available on the [User Evaluation Wiki](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/User-Evaluation) and the [Final Report Wiki](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Final-Report).

## Limitations and Future Work

- Participants were predominantly young adults role-playing an older resident.
- The final sample was smaller than the original recruitment target.
- Condition orders were not fully balanced.
- Home C changes both monitoring coverage and notification preferences.
- Some interview summaries could not be independently verified.
- Results concern simulated outcomes rather than real-world healthcare effectiveness.

Future improvements include severity-sensitive alerts, clearer monitoring coverage warnings, improved medication response windows, an always-available help action and evaluation with representative older adults.

## Team and Contributions

| Member | Original Role | Final-Phase Responsibilities |
|---|---|---|
| Zeyad | Project Manager; Documentation Co-Lead | Presentation, project management and quality control |
| Yousef | Research Lead; Documentation Co-Lead | Research and analysis support |
| Victor | Design Lead; Implementation Co-Lead | Implementation and data analysis support |
| Maria | Implementation Co-Lead | Data management and technical support |
| Patrick | Evaluation Lead | Evaluation analysis and final report |

Further individual contributions are documented in the project wiki and weekly progress logs.

## Project Documentation

- [Wiki Home](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki)
- [Project Plan](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Project-Plan)
- [Research and Requirements](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Research-and-Requirements)
- [Design and Prototyping](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Design-and-Prototyping)
- [User Evaluation](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/User-Evaluation)
- [Final Report](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Final-Report)
- [Team Roles and Contributions](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Team-Roles-and-Contributions)
- [Weekly Progress Logs](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Weekly-Progress-Logs)
- [Meeting Notes and Decisions](https://github.com/zeyadzido1-alt/HCI_GP_AB1/wiki/Meeting-Notes-and-Decisions)

## Project Management

- [GitHub Issues](https://github.com/zeyadzido1-alt/HCI_GP_AB1/issues)
- [Project Board](https://github.com/users/zeyadzido1-alt/projects/1)

## AI Assistance Disclosure

Generative AI tools, including ChatGPT, were used to support project planning, documentation, research organization, data analysis, visualization and presentation preparation.

The group remains responsible for the implementation, experimental procedures, interpretation of findings and verification of the submitted work.
