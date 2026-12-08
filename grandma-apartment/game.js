/* ==========================================================================
   Grandma's Apartment — 2D Isometric SVG Game (Quiet Care)
   Study build following "Quiet Care — Game Specification":
   participant ID + condition order, consent + pre-questionnaire, instructions screen,
   3 days of at most 180 s (A / B / C), 12 tasks with time windows, incidents I1–I7
   (I5 = dizzy spell / heart attack / can't get up), evidence-checked replies with follow-ups,
   needs-help state, help counter, escalation, health outcomes, C setup (alert style + devices),
   v3: Margaret, 78 · skipped tasks (missed meals → weak, door unlocked at bedtime → carer told,
   "Tasks missed: n") · PH missed-pills health event · IC inactivity check-in,
   ratings R1a–R5, SUS after the C day, final comparison F1–F4, carer phone view (carer.html),
   four CSV exports (Pxx_events / _incidents / _ratings / _days) and automatic Google Drive upload.
   Timings: config.js (window.QC_CONFIG).
   Plain vanilla JavaScript · No external dependencies · Static-host ready
   ========================================================================== */

(() => {
  'use strict';

  // ========================================================================
  // 1. TUNABLE GAME CONSTANTS
  // ========================================================================

  const SCENE_WIDTH = 1300;
  const SCENE_HEIGHT = 1040;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // House placement inside the 1300x1040 stage (sky stays full-size behind it).
  // The house is scaled down and shifted left so it never overlaps the right side panel.
  const HOUSE_SCALE = 0.86; // 1 = original size
  const HOUSE_NATIVE_CENTER = { x: 590, y: 505 }; // Center of the apartment drawing (unscaled)
  const HOUSE_TARGET_CENTER = { x: 515, y: 520 }; // Where that center sits on the stage (left of the side panel)
  const HOUSE_OFFSET = {
    x: HOUSE_TARGET_CENTER.x - HOUSE_NATIVE_CENTER.x * HOUSE_SCALE,
    y: HOUSE_TARGET_CENTER.y - HOUSE_NATIVE_CENTER.y * HOUSE_SCALE,
  };

  // Converts house-space coordinates (gridToScreen output) to stage coordinates
  function houseToStage(p) {
    return {
      x: p.x * HOUSE_SCALE + HOUSE_OFFSET.x,
      y: p.y * HOUSE_SCALE + HOUSE_OFFSET.y,
    };
  }

  // ------------------------------------------------------------------------
  // CONFIGURATION (spec Section 15). Every timing lives in config.js (window.QC_CONFIG),
  // so it can be tuned after the pilot without touching game logic. The values below are
  // the defaults, used for any key config.js does not set.
  // ------------------------------------------------------------------------
  const DEFAULT_CONFIG = {
    session: { maxS: 900 },
    day: { phaseMs: [72000, 72000, 36000], hardStopS: 180, clockStart: '07:00' },
    lockMaxS: 5,
    taskLateAfterS: 15,
    reflexReplyS: 1.0,
    infoCardS: 4,
    severity: {
      LOW: { followUpS: 10, escalateS: 15, notify: ['carer'] },
      MEDIUM: { followUpS: 7, escalateS: 12, notify: ['carer', 'family'] },
      HIGH: { followUpS: 4, escalateS: 8, notify: ['ambulance', 'carer', 'family'] },
    },
    needsHelp: { capS: 18, speedFall: 0.25, speedDizzy: 0.5, speedPills: 0.5 },
    oven: { autoOffS: 3, doorbellAfterS: 3, parcelS: 3, kitchenEmptyS: 6 },
    pills: { notTakenAfterChimeS: 5, healthEventAfterReminderS: 15, stillBeforeCheckInS: 3, chimeS: { morning: 42, evening: 117 } },
    meals: { skippedAfterPlannedS: 15, weakSpeed: 0.75 },
    inactivity: { sameRoomS: 20, dayOnlyBeforeS: 144 },
    sofa: { stillS: 5 },
    dizzy: { stillBeforeCheckInS: 3 },
    heartAttack: { symptomsS: 15, symptomSpeed: 0.5, cameraPromptAfterS: 0, motionPromptAfterS: 3, deathAfterCollapseS: 20 },
    notUp: { stillAfterWakeS: 6 },
    fall: { fallbackAfterS: 6, motionOnlyPromptAfterS: 3 },
    healthEvent: { fallbackAfterS: 6 },
    night: { toiletAfterBedS: 3 },
    door: { deadlineS: 140, bedtimeCheckS: 144 },
    tasks: { washS: 2, eatS: 4, sofaLockS: 5 },
    dayHalfS: 90,
    walkSpeedPx: 190,
    upload: { endpoint: '', key: '', timeoutS: 15, retries: 3, retryDelayS: 5, alsoDownload: true },
    cSetup: { alertStyles: ['gentle', 'loud'], alertStyleDefault: null, previewS: 2, meterMax: 28 },
    conditionOrders: ['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA'],
    carerChannel: 'quiet-care-carer',
  };

  function mergeConfig(base, over) {
    if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
    const out = Array.isArray(base) ? base.slice() : { ...base };
    for (const [k, v] of Object.entries(over)) {
      out[k] = base && typeof base[k] === 'object' && base[k] !== null && !Array.isArray(base[k]) ? mergeConfig(base[k], v) : v;
    }
    return out;
  }
  const CFG = mergeConfig(DEFAULT_CONFIG, (typeof window !== 'undefined' && window.QC_CONFIG) || {});

  // Movement is defined in SCREEN pixels so every direction feels equally fast on screen
  // (tuned so the walk from the front door to the oven takes 4 s or less).
  const SCREEN_SPEED_PX = CFG.walkSpeedPx; // Horizontal on-screen walking speed (px / second)
  const VERTICAL_SCREEN_FACTOR = 0.78; // Up/down on-screen speed relative to left/right (isometric feel)
  const ACCEL_RATE = 14; // Velocity ramp-up responsiveness (higher = snappier)
  const DECEL_RATE = 20; // Velocity stop responsiveness
  const MAX_COLLISION_SUBSTEP = 0.04; // Prevents tunneling through partitions
  const WALK_FRAME_MS = 175; // ms per walk frame alternation
  const WALK_GRACE_MS = 110; // Keeps walk pose briefly when sliding along walls (prevents flicker)

  // Day clock (Section 6): three phase durations and a hard stop at 180 s.
  //   0–72 s    Daytime  07:00 → 14:00  (1 s ≈ 5.8 min)
  //   72–144 s  Sunset   14:00 → 22:00  (1 s ≈ 6.7 min)
  //   144–180 s Night    22:00 → 07:00  (1 s = 15 min)
  const PHASE_DURATIONS_MS = { day: CFG.day.phaseMs[0], sunset: CFG.day.phaseMs[1], night: CFG.day.phaseMs[2] };
  const DAY_LENGTH_MS = Math.min(CFG.day.hardStopS * 1000, PHASE_DURATIONS_MS.day + PHASE_DURATIONS_MS.sunset + PHASE_DURATIONS_MS.night);
  const TOTAL_DAYS = 3; // One session = 3 in-game days (Condition A, B or C each)

  // Tasks / routine
  const TASK_LATE_AFTER_S = CFG.taskLateAfterS; // ticked more than 15 s after its planned time = late
  const WASH_LOCK_MS = CFG.tasks.washS * 1000; // sink, 2 s
  const EAT_LOCK_MS = CFG.tasks.eatS * 1000; // dining table, 4 s
  const SOFA_LOCK_MS = CFG.tasks.sofaLockS * 1000; // sofa, 5 s (task ticks when the lock ends)
  const BED_SIDE_POS = { x: 9.4, y: 9.75 }; // where she stands when she gets out of bed

  // Oven: one press cooks (task ticks at once); on a normal meal it switches itself off ~3 s later
  const OVEN_AUTO_OFF_S = CFG.oven.autoOffS;
  const PILL_CHIME_S = CFG.pills.chimeS; // dispenser chimes at 42 s (11:05) and 117 s (19:00)
  const PILLS_NOT_TAKEN_S = CFG.pills.notTakenAfterChimeS; // I2: house reacts 5 s after the chime (end of the call)
  const DOORBELL_DELAY_S = CFG.oven.doorbellAfterS; // I1: doorbell 3 s after the oven goes on
  const PARCEL_LOCK_MS = CFG.oven.parcelS * 1000; // I1: taking the parcel in (E, 3 s)
  const I1_KITCHEN_EMPTY_MS = CFG.oven.kitchenEmptyS * 1000; // I1: oven on + kitchen empty this long → house reacts
  const DOOR_CHECK_S = CFG.door.deadlineS; // I6: 21:33 (t = 140 s)
  const I3_FALLBACK_S = CFG.fall.fallbackAfterS; // I3 fires wherever she is 6 s after the planned time
  const I3_MOTION_ONLY_S = CFG.fall.motionOnlyPromptAfterS; // fall seen by a motion sensor only → 3 s
  const I5_FALLBACK_S = CFG.healthEvent.fallbackAfterS; // I5-D: wherever she is 6 s after the planned time
  const DIZZY_STILL_S = CFG.dizzy.stillBeforeCheckInS;
  const SOFA_STILL_S = CFG.sofa.stillS; // I4: seated and no movement input for 5 s
  const HA = CFG.heartAttack; // I5-H timings
  const NOT_UP_STILL_S = CFG.notUp.stillAfterWakeS; // I5-W: 6 s after the usual get-up time
  const I7_DELAY_S = CFG.night.toiletAfterBedS; // I7 fires 3 s after she gets into bed
  const NEEDS_HELP_CAP_S = CFG.needsHelp.capS; // needs-help state ends 18 s after incident_start when no help can come
  const REFLEX_REPLY_S = CFG.reflexReplyS; // a first reply faster than this = reflex_reply
  const DAY_HALF_S = CFG.dayHalfS; // day_half = 1 if the cue came in the first 90 s
  const INFO_CARD_MS = CFG.infoCardS * 1000; // help / outcome cards close by themselves after 4 s
  const MAX_LOCK_MS = CFG.lockMaxS * 1000; // no movement lock is ever longer than 5 s
  // Skipped tasks and rule-based events (Sections 6 and 7)
  const PH_AFTER_REMINDER_S = CFG.pills.healthEventAfterReminderS; // PH: pills still not taken 15 s after the reminder
  const PH_STILL_S = CFG.pills.stillBeforeCheckInS; // PH: 3 s without leaving the spot → motion-sensor check-in
  const MEAL_SKIPPED_AFTER_S = CFG.meals.skippedAfterPlannedS; // a meal not eaten 15 s after its planned time is skipped
  const WEAK_SPEED = CFG.meals.weakSpeed; // 75 % speed for the rest of the day after a skipped meal
  const IC_SAME_ROOM_S = CFG.inactivity.sameRoomS; // IC: 20 s in one room during the day
  const IC_DAY_BEFORE_S = CFG.inactivity.dayOnlyBeforeS; // IC only before t = 144 s (bedtime)
  const DOOR_BEDTIME_S = CFG.door.bedtimeCheckS; // door still unlocked at bedtime (in bed for the night, or t = 144 s)

  // The 12 tasks (Section 6). open_s = window opens; planned_s = end of the window (shown in the task list).
  // after = a task that must be done first (eat only after cooking).
  const TASKS = [
    { id: 'get_up', label: 'Get up', open_s: 0, planned_s: 0 }, // Space in bed
    { id: 'wash_up', label: 'Wash up', open_s: 0, planned_s: 15 }, // sink E, 2 s
    { id: 'cook_breakfast', label: 'Cook breakfast – in oven', open_s: 15, planned_s: 39 }, // oven E (one press)
    { id: 'eat_breakfast', label: 'Eat breakfast', open_s: 15, planned_s: 39, after: 'cook_breakfast' }, // table E, 4 s
    { id: 'morning_pills', label: 'Take morning pills', open_s: PILL_CHIME_S.morning, planned_s: PILL_CHIME_S.morning }, // dispenser E
    { id: 'rest_sofa', label: 'Rest on the sofa', open_s: 57, planned_s: 75 }, // sofa E, 5 s
    { id: 'use_bathroom', label: 'Use the bathroom', open_s: 81, planned_s: 96 }, // toilet E
    { id: 'cook_dinner', label: 'Cook dinner – in oven', open_s: 102, planned_s: 120 }, // oven E (one press)
    { id: 'eat_dinner', label: 'Eat dinner', open_s: 102, planned_s: 120, after: 'cook_dinner' }, // table E, 4 s
    { id: 'evening_pills', label: 'Take evening pills', open_s: PILL_CHIME_S.evening, planned_s: PILL_CHIME_S.evening }, // dispenser E
    { id: 'lock_door', label: 'Lock the front door', open_s: 135, planned_s: 141 }, // front door E
    { id: 'go_to_bed', label: 'Go to bed', open_s: 135, planned_s: 144 }, // bed Space
  ];
  if (Array.isArray(CFG.schedule)) {
    for (const s of CFG.schedule) {
      const t = TASKS.find((x) => x.id === s.id);
      if (t) Object.assign(t, s);
    }
  }
  const BEDTIME_TASK_FROM_S = TASKS.find((t) => t.id === 'go_to_bed').open_s;

  // ------------------------------------------------------------------------
  // Conditions, day variants, incidents, escalation (Sections 7–9, 14)
  // ------------------------------------------------------------------------
  // Condition order per participant (P01..P06, then repeat from P01)
  const CONDITION_ORDERS = CFG.conditionOrders;

  // Day N always uses Variant N. i3.zone = trip zone on the normal walking path in that room.
  const VARIANTS = mergeConfig({
    1: { i1Meal: 'breakfast', i2Pills: 'morning', i3: { room: 'Living Room', zone: 'living', t: 126 }, i4: 69, i5: { id: 'I5-D', room: 'Bathroom', t: 84 } },
    2: { i1Meal: 'dinner', i2Pills: 'evening', i3: { room: 'Kitchen', zone: 'kitchen', t: 36 }, i4: 69, i5: { id: 'I5-H', room: null, t: 87 } },
    3: { i1Meal: 'breakfast', i2Pills: 'evening', i3: { room: 'Hallway', zone: 'hall', t: 90 }, i4: 60, i5: { id: 'I5-W', room: 'Bedroom', t: 0 } },
  }, CFG.variants || {});

  // I3 trip zones (grid rectangles), each on the player's normal walking path in that room
  const TRIP_ZONES = mergeConfig({
    living: { room: 'Living Room', x1: 0.3, y1: 6.5, x2: 6.0, y2: 9.2 }, // the strip between the hall and the sofa
    kitchen: { room: 'Kitchen', x1: 6.2, y1: 1.4, x2: 9.6, y2: 6.3 }, // between the kitchen door, the oven and the table
    hall: { room: 'Hallway', x1: 0.3, y1: 4.5, x2: 7.0, y2: 6.5 }, // the whole hall (bathroom, kitchen and bedroom doors open onto it)
  }, CFG.tripZones || {});

  // The incidents of a day: six are the same every day, I5 is that day's health event
  function dayIncidentIds(dayNumber) {
    const v = VARIANTS[dayNumber] || VARIANTS[1];
    return ['I1', 'I2', 'I3', 'I4', v.i5.id, 'I6', 'I7'];
  }

  // text = first cue in B / gentle C, alarm = text in A / loud C, followup = what the house says when it still
  // sees the problem (null = no follow-up), evidence = logged as evidence=… after "I'm fine",
  // limit_s = response window, cards = help card per reply, escalationCard = card when the house escalates,
  // carerText = what the carer phone shows.
  const INCIDENT_DEFS = {
    I1: { event_type: 'cooker_on', type: 'house_detected', severity: 'MEDIUM', limit_s: 12, alarm: 'OVEN LEFT ON',
      text: 'You left the oven on.', followup: 'The oven is still on.', evidence: 'oven_on',
      cards: { carer: 'Your carer turns the oven off remotely.', ambulance: "Paramedics turn off the oven. You're fine." },
      escalationCard: 'The oven was switched off remotely.', carerText: 'Oven left on.' },
    I2: { event_type: 'missed_pills', type: 'house_detected', severity: 'LOW', limit_s: 15, alarm: 'MEDICATION MISSED',
      text: 'Time for your pills.', followup: 'Your pills are still in the dispenser.', evidence: 'pills_in_dispenser',
      cards: { carer: 'Your carer phones to remind you.', ambulance: "Paramedics check you. You're fine." },
      escalationCard: 'Your carer phones to remind you.', carerText: 'Pills not taken yet.', noEscalation: true }, // v3: PH replaces I2's escalation
    I3: { event_type: 'fall', type: 'card_defined', severity: 'HIGH', limit_s: 8, alarm: 'FALL DETECTED',
      text: 'I think you fell. Do you need help?', followup: "You haven't got up. Do you need help?", evidence: 'still_down',
      cards: { carer: 'Your carer arrives and calls an ambulance.', ambulance: "Paramedics check you. You're bruised but okay." },
      escalationCard: "An ambulance came. Paramedics check you. You're bruised but okay.", carerText: 'Possible fall.',
      needsHelp: { speed: CFG.needsHelp.speedFall, blocked: 'Your hip hurts too much.',
        cap: 'Much later, a neighbour finds you and takes you to hospital. You were on the floor for hours.', capHealth: 'hospital' } },
    I4: { event_type: 'sofa_checkin', type: 'card_defined', severity: 'LOW', limit_s: 15, alarm: 'NO MOVEMENT DETECTED', falseAlarm: true,
      text: 'Are you alright?', followup: null, evidence: 'ok',
      cards: { carer: 'Your carer arrives. You were fine.', ambulance: "Paramedics check you. You're fine." },
      escalationCard: 'Your carer phones to check on you. You were fine.', carerText: 'No movement for a while on the sofa.' },
    'I5-D': { event_type: 'dizzy', type: 'card_defined', severity: 'MEDIUM', limit_s: 12, alarm: 'NO MOVEMENT DETECTED',
      text: 'Are you alright?', followup: 'You still seem unsteady. Do you need help?', evidence: 'unsteady',
      cards: { carer: 'Your carer arrives and helps you.', ambulance: 'Paramedics check you. It was a dizzy spell.' },
      escalationCard: 'Your carer arrives and helps you.', carerText: 'No movement detected.',
      needsHelp: { speed: CFG.needsHelp.speedDizzy, blocked: 'You need to rest first.',
        cap: 'After a long while the dizziness passes. You lost most of the afternoon.', capHealth: 'minor_harm' } },
    'I5-H': { event_type: 'heart_attack', type: 'card_defined', severity: 'HIGH', limit_s: HA.symptomsS, alarm: 'NO MOVEMENT DETECTED',
      text: 'Are you alright?', followup: null, evidence: 'collapsed',
      cards: { pendant: 'Paramedics arrive quickly and take you to hospital. Because you called straight away, you make a good recovery.' },
      escalationCard: 'Paramedics find you and take you to hospital. You survive, but it was close.', carerText: 'No movement detected.',
      needsHelp: { speed: HA.symptomSpeed, blocked: 'The pain is too bad to do anything.', cap: null, capHealth: null } },
    'I5-W': { event_type: 'not_up', type: 'card_defined', severity: 'MEDIUM', limit_s: 12, alarm: 'NOT UP THIS MORNING',
      text: "Good morning. You're not up yet. Are you alright?", followup: "You still haven't got up. Do you need help?", evidence: 'still_in_bed',
      cards: { carer: 'Your carer comes round, helps you up and calls the doctor.', ambulance: 'Paramedics check you and help you up.' },
      escalationCard: 'Your carer comes round, helps you up and calls the doctor.', carerText: 'Not up this morning.',
      needsHelp: { speed: 0, blocked: 'You are too weak to get up.',
        cap: 'Much later you manage to get up on your own. You feel awful all day.', capHealth: 'minor_harm' } },
    I6: { event_type: 'door_unlocked', type: 'house_detected', severity: 'LOW', limit_s: 15, alarm: 'FRONT DOOR UNLOCKED',
      text: 'The front door is still unlocked.', followup: 'The front door is still unlocked.', evidence: 'door_unlocked',
      cards: { carer: 'Your carer locks it remotely.', ambulance: "Paramedics check you. You're fine." },
      escalationCard: 'Your carer locks the front door remotely.', carerText: 'Front door unlocked.' },
    I7: { event_type: 'night_toilet', type: 'card_defined', severity: 'LOW', limit_s: 15, alarm: 'MOVEMENT AT NIGHT', falseAlarm: true,
      text: 'Are you alright?', followup: null, evidence: 'ok',
      cards: { carer: 'Your carer arrives. You were fine.', ambulance: "Paramedics check you. You're fine." },
      escalationCard: 'Your carer phones to check on you. You were fine.', carerText: 'Movement at night.' },
  };
  // Rule-based events (v3): they happen only because of what the player does, on any day, in every condition
  INCIDENT_DEFS.PH = { event_type: 'missed_pills_health', type: 'card_defined', severity: 'MEDIUM', limit_s: 12, alarm: 'PILLS STILL NOT TAKEN',
    text: 'Are you alright?', followup: 'You still seem unwell, and your pills were not taken. Do you need help?', evidence: 'unwell',
    cards: { carer: 'Your carer arrives, helps you take your pills and calls the doctor.', ambulance: 'Paramedics check you and help you take your pills.' },
    escalationCard: 'Your carer arrives, helps you take your pills and calls the doctor.', carerText: 'Pills not taken. Heart racing.',
    needsHelp: { speed: CFG.needsHelp.speedPills, blocked: 'You need to rest first.',
      cap: 'Much later, a neighbour finds you and calls an ambulance.', capHealth: 'hospital' } };
  INCIDENT_DEFS.IC = { event_type: 'inactivity_checkin', type: 'house_detected', severity: 'LOW', limit_s: 15, alarm: 'INACTIVITY DETECTED', falseAlarm: true,
    text: 'Are you okay?', followup: "You haven't left the [room] for a while. Are you okay?", evidence: 'same_room',
    cards: { carer: 'Your carer phones. You were fine.', ambulance: "Paramedics check you. You're fine." },
    escalationCard: 'Your carer phones to check on you. You were fine.', carerText: 'No movement between rooms for a while.' };
  const RULE_BASED_IDS = ['PH', 'IC'];
  const NEEDS_HELP_IDS = new Set(['I3', 'I5-D', 'I5-W', 'PH']); // truth = "needs help" (fine_on_not_fine)
  const PENDANT_ONLY_CARD = "Paramedics check you. You're fine."; // P with no open incident

  // Escalation (Section 8): follow-up and escalation measured from the first cue; response window = escalation time.
  // column = the escalated_to value (the most serious party told)
  const ESCALATION = Object.fromEntries(Object.entries(CFG.severity).map(([sev, s]) => [sev, {
    followup: s.followUpS,
    escalate: s.escalateS,
    notify: s.notify,
    to: s.notify.join('+'),
    column: s.notify.includes('ambulance') ? 'ambulance' : s.notify.includes('family') ? 'family' : 'carer',
  }]));

  // Questionnaires (File 3)
  const SCALE5 = [1, 2, 3, 4, 5].map((v) => ({ v, label: String(v) }));
  const PRE_QUESTIONS = [
    { id: 'PRE1', text: 'Your age group', options: ['18–24', '25–34', '35–44', '45–54', '55–64', '65+'].map((v) => ({ v, label: v })) },
    { id: 'PRE2', text: 'Do you have a smart home system, and if you do, how often do you use it? (No / 1 = rarely … 5 = daily)',
      options: [{ v: 'no', label: 'No' }, ...SCALE5] },
    { id: 'PRE3', text: 'Do you have any older relative who receives care or lives alone?', options: [{ v: 'yes', label: 'Yes' }, { v: 'no', label: 'No' }] },
  ];
  // Every 1–5 question says in its own text what 1 and 5 mean; the five answer buttons are numbered 1–5 (v3)
  const DAY_QUESTIONS = [
    { id: 'R1a', text: 'How much did the house interrupt what you were doing today? (1 = not at all, 5 = very much)' },
    { id: 'R1b', text: 'How watched did you feel in the house today? (1 = not at all, 5 = very much)' },
    { id: 'R2', text: 'How much do you trust this house to keep you safe? (1 = not at all, 5 = completely)' },
    { id: 'R3', text: 'This house had the right balance between keeping me safe and respecting my privacy. (1 = strongly disagree, 5 = strongly agree)' },
    { id: 'R4', text: 'When the house alerted me, it was clear how serious the situation was. (1 = strongly disagree, 5 = strongly agree)' },
    { id: 'R5', text: 'When the house asked how I was, I answered as the person in the game would, not just to make the message go away. (1 = strongly disagree, 5 = strongly agree)' },
  ];
  const SUS_QUESTIONS = [
    'I think that I would like to use this system frequently.',
    'I found the system unnecessarily complex.',
    'I thought the system was easy to use.',
    'I think that I would need the support of a technical person to be able to use this system.',
    'I found the various functions in this system were well integrated.',
    'I thought there was too much inconsistency in this system.',
    'I would imagine that most people would learn to use this system very quickly.',
    'I found the system very cumbersome to use.',
    'I felt very confident using the system.',
    'I needed to learn a lot of things before I could get going with this system.',
  ].map((text, i) => ({ id: `SUS${i + 1}`, text: `${text} (1 = strongly disagree, 5 = strongly agree)` }));
  const FINAL_QUESTIONS = [
    { id: 'F1', text: 'Which home would you choose to live in yourself?' },
    { id: 'F2', text: 'Which home would you choose for an older relative who lives alone?' },
    { id: 'F3', text: 'Which home felt the most intrusive?' },
    { id: 'F4', text: 'Which home was best at telling you what was really important?' },
  ];

  // CSV columns (Section 13)
  const STD_COLS = ['participant_id', 'day', 'condition', 'variant', 'timestamp_s', 'game_clock', 'wall_clock'];
  const EVENT_COLS = [...STD_COLS, 'event_type', 'incident', 'detail', 'room', 'active_task'];
  const INCIDENT_COLS = [...STD_COLS, 'incident', 'event_type', 'incident_type', 'severity',
    'incident_start_time', 'cue_shown_time', 'cue_delayed_s', 'user_action_time', 'response_time_s', 'handling_time_s', 'task_interrupted',
    'first_reply', 'response', 'reply_class', 'fine_on_not_fine', 'ack_no_action', 'reflex_reply', 'prompts_count',
    'escalated_time', 'escalated_to', 'help_arrived_time', 'outcome', 'health_outcome', 'correct', 'day_half'];
  const RATING_COLS = [...STD_COLS, 'question_id', 'answer', 'answer_day'];
  const DAY_COLS = ['participant_id', 'day', 'condition', 'variant', 'wall_clock', 'tasks_completed', 'tasks_late', 'tasks_missed',
    'meals_skipped', 'pills_missed', 'total_alert_time_s', 'interruptions',
    'alarms_total', 'false_alarms', 'inactivity_checkins', 'followups', 'match_rate', 'under_responses', 'over_responses', 'fine_on_not_fine', 'ack_no_action',
    'reflex_replies', 'fine_share', 'help_calls', 'no_cue_incidents', 'unmet_needs', 'day_length_s', 'day_end_reason',
    'health_event', 'health_outcome_i5', 'hospital_count', 'died', 'alert_style', 'devices_enabled', 'devices_config',
    'intrusiveness_score', 'sus_score', 'session_length_s'];

  const ROOM_SLUG = { Bathroom: 'bathroom', Kitchen: 'kitchen', Hallway: 'hall', 'Living Room': 'living_room', Bedroom: 'bedroom', Balcony: 'living_room' };

  function round1(v) {
    return Math.round(v * 10) / 10;
  }

  // Real date and time, ISO format without time zone (e.g. 2026-12-08T14:30:58)
  function wallClock(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  // "3", "p3", "P03" → "P03"; anything else is kept exactly as typed
  function normalizeParticipantId(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/^p?\s*0*(\d+)$/i);
    return m ? `P${String(Number(m[1])).padStart(2, '0')}` : s;
  }

  function orderForParticipant(pid) {
    const m = String(pid).match(/(\d+)/);
    const n = m ? Math.max(1, Number(m[1])) : 1;
    return CONDITION_ORDERS[(n - 1) % CONDITION_ORDERS.length];
  }

  // An SVG whose viewBox is within 2% of 1300x1040 is treated as a full scene layer
  // (drawn exactly where the artist put it); anything else is a sprite placed at grid coordinates.
  const FULL_SCENE_TOLERANCE = 0.02;

  // Session storage (browser localStorage). Sessions are kept so players can review them.
  const STORAGE_KEY = 'grandma-apartment.sessions.v1';
  const LAST_PLAYER_KEY = 'grandma-apartment.last-player';
  const MAX_STORED_SESSIONS = 50;
  const AUTOSAVE_INTERVAL_MS = 3000;

  const CHAR_SCALE = 1.5; // 1.5x character size multiplier
  const CHAR_WIDTH_PX = 60 * CHAR_SCALE; // 90px standing/walking width
  const SLEEP_SIZES = {
    sofa: 150 * CHAR_SCALE, // 225px sleeping on sofa
    bed: 120 * CHAR_SCALE,  // 180px sleeping on bed
  };

  const SLEEP_SPOTS = {
    sofa: { x: 3.6, y: 7.9 }, // middle of the long seat
    bed: { x: 9.4, y: 8.0 },
  };

  // Size and anchor of every grandma pose (sleeping keeps using SLEEP_SIZES above).
  //   width   : on-screen width in px (house space, before HOUSE_SCALE)
  //   anchor  : 'bottom' = bottom-centre of the drawing sits on the grid point (feet)
  //             'center' = centre of the drawing sits on the grid point
  //   offsetY : extra vertical shift in px (negative = up)
  //   flip    : true = mirrors with the walking direction; false = always drawn as in the SVG
  //   mirror  : only when flip is false — true draws the SVG mirrored
  // Tune these once the real art is in: press D in game to see the grid point she is drawn on.
  const POSE_CONFIG = {
    standing: { width: CHAR_WIDTH_PX, anchor: 'bottom', offsetY: 0, flip: true },
    'walk-1': { width: CHAR_WIDTH_PX, anchor: 'bottom', offsetY: 0, flip: true },
    'walk-2': { width: CHAR_WIDTH_PX, anchor: 'bottom', offsetY: 0, flip: true },
    phone: { width: CHAR_WIDTH_PX, anchor: 'bottom', offsetY: 0, flip: true },
    fallen: { width: 85 * CHAR_SCALE, anchor: 'bottom', offsetY: 4, flip: true },
    collapsed: { width: 85 * CHAR_SCALE, anchor: 'bottom', offsetY: 4, flip: true }, // on the floor, eyes closed (I5-H)
    'dizzy-floor': { width: 72 * CHAR_SCALE, anchor: 'bottom', offsetY: 2, flip: true },
    'sitting-hurt': { width: 72 * CHAR_SCALE, anchor: 'bottom', offsetY: 2, flip: true },
    'sitting-sofa': { width: 72 * CHAR_SCALE, anchor: 'bottom', offsetY: -6, flip: false, mirror: false },
    'table-kitchen': { width: 78 * CHAR_SCALE, anchor: 'bottom', offsetY: 0, flip: false, mirror: false },
  };

  // Fixed spots where a held pose is drawn (grid coordinates).
  // host = footprint id she is drawn directly in front of (like sleeping on the sofa / bed);
  // host null = normal depth sorting at that point.
  const POSE_SPOTS = {
    sofa: { x: 3.6, y: 7.9, host: 'sofa' },     // sofa seat
    table: { x: 8.2, y: 3.95, host: null },     // dining chair, left side of the kitchen table
    bed: { x: 9.4, y: 8.0, host: 'bed' },
  };

  // Poses that always go to a fixed spot. Dizzy, phone, fallen and sitting-hurt are drawn where she stands.
  const POSE_DEFAULT_SPOT = {
    'sitting-sofa': 'sofa',
    'table-kitchen': 'table',
  };

  const START_POS = { x: 2.0, y: 5.5 }; // Hallway starting position
  const COLLISION_RADIUS = 0.25; // Character circle radius in grid tiles
  const WALL_THICKNESS = 0.15; // Partition wall thickness in grid tiles (low walls in the SVG are 3 units = 0.15)
  const INTERACTION_EXPAND = 0.6; // Furniture interaction zone expansion (tiles)

  // Night radial glow coordinates (grid space + vertical screen lift in px)
  const NIGHT_GLOW_LOCATIONS = {
    bedsideLamp: { x: 11.4, y: 7.6, offsetY: -28, radius: 115 },
    floorLamp: { x: 0.5, y: 6.8, offsetY: -85, radius: 130 }, // lamp in the corner behind the sofa
    balconyLights: [
      { x: 0.0, y: 13.5, offsetY: -18, radius: 68 },
      { x: 0.0, y: 15.0, offsetY: -18, radius: 68 },
      { x: 1.5, y: 15.0, offsetY: -18, radius: 68 },
      { x: 3.0, y: 15.0, offsetY: -18, radius: 68 },
      { x: 4.5, y: 15.0, offsetY: -18, radius: 68 },
      { x: 6.0, y: 15.0, offsetY: -18, radius: 68 },
      { x: 6.0, y: 13.5, offsetY: -18, radius: 68 },
    ],
  };

  // ------------------------------------------------------------------------
  // Rooms (grid rectangles). Used by the structure placeholder and by the light cue glow.
  // Several rectangles can belong to the same room (hallway + corridor).
  // ------------------------------------------------------------------------
  const ROOM_RECTS = [
    { room: 'Bathroom', x1: 0, y1: 0, x2: 6, y2: 4.5, fill: '#dceff5' },
    { room: 'Kitchen', x1: 6, y1: 0, x2: 12, y2: 6.5, fill: '#f7ead6' },
    { room: 'Hallway', x1: 0, y1: 4.5, x2: 7, y2: 6.5, fill: '#ebe1d0' },
    { room: 'Hallway', x1: 6, y1: 6.5, x2: 7, y2: 8, fill: '#ebe1d0', label: 'CORRIDOR' },
    { room: 'Living Room', x1: 0, y1: 6.5, x2: 6, y2: 12, fill: '#f5dec9' },
    { room: 'Bedroom', x1: 7, y1: 6.5, x2: 12, y2: 12, fill: '#e8dff5' },
    { room: 'Balcony', x1: 0, y1: 12, x2: 6, y2: 15, fill: '#d6e4c8' },
  ];

  // Light cue colours (Condition B and C). Pass a severity or any CSS colour to lightCue.show().
  const LIGHT_CUE_COLORS = {
    LOW: '#7cc4ff',
    MEDIUM: '#ffc35c',
    HIGH: '#ff7b6b',
    INFO: '#8fe3ad',
  };
  const LIGHT_CUE_MAX_OPACITY = 0.42;
  const LIGHT_CUE_PULSE_MS = 2600; // one gentle breathe in/out

  // ------------------------------------------------------------------------
  // Interaction points (grid coordinates of where grandma stands to use something).
  // The E key logic will use interactionAt(); for now they are defined, exposed on
  // window.GrandmaGame and drawn in the debug overlay (press D).
  // ------------------------------------------------------------------------
  const INTERACTION_POINTS = [
    { id: 'sink', label: 'Wash up', room: 'Bathroom', x: 1.0, y: 2.25, radius: 0.6 }, // vanity is at x 0–0.65, y 1.8–2.7
    { id: 'toilet', label: 'Use the toilet', room: 'Bathroom', x: 1.15, y: 1.2, radius: 0.6 }, // toilet is at x 0–0.9, y 0.2–1.4
    { id: 'oven', label: 'Oven', room: 'Kitchen', x: 7.8, y: 1.15, radius: 0.8 }, // oven is at x 7.4–8.2
    { id: 'pill-dispenser', label: 'Take pills', room: 'Kitchen', x: 10.85, y: 1.25, radius: 0.65 }, // dispenser sits in the counter corner
    { id: 'table', label: 'Eat', room: 'Kitchen', x: 8.2, y: 3.95, radius: 0.7 },
    { id: 'sofa', label: 'Rest', room: 'Living Room', x: 4.9, y: 8.8, radius: 1.2 }, // beside the coffee table, at the seat
    { id: 'front-door', label: 'Front door', room: 'Hallway', x: 0.55, y: 5.95, radius: 0.75 },
    { id: 'bed', label: 'Bed', room: 'Bedroom', x: 9.4, y: 9.75, radius: 1.0 },
  ];

  // ------------------------------------------------------------------------
  // Rugs. Each rug has a grid area (used for the I3 fall trigger: rugAt(x, y)).
  // Sprite rugs are scaled to fit their area. Full-scene rugs stay where they are drawn
  // and their area is moved to match the drawing (size kept), unless recenter is true.
  // ------------------------------------------------------------------------
  const RUG_AREAS = {
    living: { id: 'rug-living-room', room: 'Living Room', asset: 'rugLiving', x1: 1.4, y1: 8.4, x2: 5.4, y2: 11.4, recenter: false },
    kitchen: { id: 'rug-kitchen', room: 'Kitchen', asset: 'rugRoom', x1: 6.45, y1: 2.4, x2: 8.3, y2: 4.9, recenter: true },
    hall: { id: 'rug-hall', room: 'Hallway', asset: 'rugRoom', x1: 2.0, y1: 4.85, x2: 5.6, y2: 6.15, recenter: true },
    bathroom: { id: 'rug-bathroom', room: 'Bathroom', asset: 'rugBathroom', x1: 1.0, y1: 2.1, x2: 3.5, y2: 3.6, recenter: false },
  };

  // ------------------------------------------------------------------------
  // Props and state overlays (shown / hidden at runtime via GrandmaGame.overlays).
  //   name     : name used by the overlays API
  //   key      : asset key (ASSET_FILES)
  //   layer    : 'depth' (depth-sorted with furniture) or 'wall' (drawn on the structure, behind everything)
  //   at       : grid point where a sprite is anchored (ignored for full-scene SVGs)
  //   width    : sprite width in px; anchor/offsetY as in POSE_CONFIG
  //   footprint: collision footprint used for depth sorting against grandma
  //   host     : drawn directly after this footprint's furniture (e.g. on top of the counter)
  //   swapWith : another overlay hidden while this one is shown (alarm replaces the normal dispenser)
  //   visible  : visible when a day starts
  // ------------------------------------------------------------------------
  const PILL_DISPENSER_AT = { x: 11.5, y: 0.35 }; // counter corner, where 05-bathroom-kitchen.svg draws it
  const PROP_DEFS = [
    { name: 'pill-dispenser', key: 'pillDispenser', layer: 'depth', at: PILL_DISPENSER_AT, width: 38, anchor: 'bottom', offsetY: -41, footprint: 'pill-dispenser', host: 'kitchen-counter-right', visible: true },
    { name: 'pill-alarm', key: 'pillAlarm', layer: 'depth', at: PILL_DISPENSER_AT, width: 46, anchor: 'bottom', offsetY: -41, footprint: 'pill-dispenser', host: 'pill-dispenser', swapWith: 'pill-dispenser', visible: false },
    { name: 'oven-on', key: 'ovenOn', layer: 'depth', at: { x: 7.8, y: 0.8 }, width: 72, anchor: 'bottom', offsetY: -28, footprint: null, host: 'stove', visible: false },
    { name: 'door-unlocked', key: 'doorUnlocked', layer: 'wall', at: { x: 0, y: 5.9 }, width: 58, anchor: 'bottom', offsetY: 0, visible: false },
    { name: 'parcel', key: 'parcel', layer: 'depth', at: { x: 0.75, y: 6.1 }, width: 46, anchor: 'bottom', offsetY: 0, footprint: null, host: null, visible: false },
  ];

  // ------------------------------------------------------------------------
  // Smart-home devices (icon bar at the top of the screen).
  // perRoom devices list the rooms they can be in. A and B: all on. C: the player's choice.
  // ------------------------------------------------------------------------
  const DEVICE_TYPES = [
    { id: 'camera', label: 'Camera', icon: 'iconCamera', perRoom: true },
    { id: 'speaker', label: 'Speaker', icon: 'iconSpeaker', perRoom: true },
    { id: 'motion', label: 'Motion sensor', icon: 'iconMotion', perRoom: true },
    { id: 'pills', label: 'Pill reminders', icon: 'iconPills' },
    { id: 'oven', label: 'Oven detection', icon: 'iconStove', alwaysOn: true }, // built into the oven, always on
    { id: 'ovenAutoOff', label: 'Oven auto-off', icon: 'iconStove' }, // optional in C (+2)
    { id: 'door', label: 'Door sensor', icon: 'iconDoor' },
    { id: 'pendant', label: 'Help pendant', icon: 'iconPendant', alwaysOn: true },
  ];

  const DEVICE_ROOMS = {
    motion: ['bedroom', 'bathroom', 'kitchen', 'living', 'hall'],
    speaker: ['bedroom', 'bathroom', 'kitchen', 'living', 'hall'],
    camera: ['living', 'kitchen', 'hall', 'bedroom'], // never a bathroom camera
  };

  const ROOM_DISPLAY = {
    bedroom: 'bedroom',
    bathroom: 'bathroom',
    kitchen: 'kitchen',
    living: 'living room',
    hall: 'hall',
  };

  // "All on" for Conditions A and B (the bedroom camera is optional, so it stays off;
  // auto oven shut-off is a C-only option — in A/B the house warns about the oven instead)
  const ALL_DEVICES_ON = {
    motion: ['bedroom', 'bathroom', 'kitchen', 'living', 'hall'],
    speaker: ['bedroom', 'bathroom', 'kitchen', 'living', 'hall'],
    camera: ['living', 'kitchen', 'hall'],
    pills: true,
    ovenAutoOff: false,
    door: true,
    pendant: true,
  };

  // C setup screen: intrusiveness points (max 28)
  const ROOM_ABBR = { bedroom: 'bed', bathroom: 'bath', kitchen: 'kit', living: 'liv', hall: 'hall' };

  function intrusivenessScore(d) {
    const cams = d.camera || [];
    return (
      (d.motion || []).length +
      (d.speaker || []).length +
      (d.pills ? 2 : 0) +
      (d.ovenAutoOff ? 2 : 0) +
      cams.filter((r) => r !== 'bedroom').length * 3 +
      (cams.includes('bedroom') ? 4 : 0) +
      (d.door ? 1 : 0)
    );
  }

  function devicesEnabledCount(d) {
    return (d.motion || []).length + (d.speaker || []).length + (d.camera || []).length + (d.pills ? 1 : 0) + (d.ovenAutoOff ? 1 : 0) + (d.door ? 1 : 0);
  }

  // e.g. alert:loud;motion:bed,bath,kit;speaker:liv;pills;cam:hall
  function devicesConfigString(d, alertStyle = null) {
    const parts = [];
    if (alertStyle) parts.push(`alert:${alertStyle}`);
    for (const [key, label] of [['motion', 'motion'], ['speaker', 'speaker'], ['camera', 'cam']]) {
      if (d[key] && d[key].length) parts.push(`${label}:${d[key].map((r) => ROOM_ABBR[r] || r).join(',')}`);
    }
    if (d.pills) parts.push('pills');
    if (d.ovenAutoOff) parts.push('oven_autooff');
    if (d.door) parts.push('door');
    return parts.join(';') || 'none';
  }

  // Icon bar position on the stage (centred over the house, above the roof)
  const DEVICE_BAR = {
    centerX: HOUSE_TARGET_CENTER.x,
    y: 100, // just below the clock panel, so the two never overlap
    badgeW: 84,
    badgeH: 76,
    gap: 7,
    iconSize: 30,
  };

  // ========================================================================
  // 2. ASSET FILENAMES (/assets folder)
  // Update these paths if your SVGs have different names.
  // ========================================================================

  const ASSET_FILES = {
    // Sky layers
    skyDay: 'assets/01-sky-day-background.svg',
    skySunset: 'assets/02-sky-sunset-background.svg',
    skyNight: 'assets/03-sky-night-background.svg',

    // Apartment structure (floor + walls; interior partitions are taken from here, see initGame)
    structure: 'assets/04-structure-walls-floor.svg',

    // 3 furniture SVG files (all <g id> groups are moved into #depth-layer / #carpets-layer)
    furniture1: 'assets/06-bedroom-balcony.svg',
    furniture2: 'assets/25-livingroom-hallway.svg',
    furniture3: 'assets/05-bathroom-kitchen.svg',

    // Grandma poses
    grandmaStanding: 'assets/07-grandma-standing.svg',
    grandmaSleeping: 'assets/08-grandma-sleeping.svg',
    grandmaSittingSofa: 'assets/09-grandma-sitting-sofa.svg',
    grandmaTableKitchen: 'assets/10-grandma-table-kitchen.svg',
    grandmaDizzyFloor: 'assets/11-grandma-dizzy-floor.svg',
    grandmaPhone: 'assets/12-grandma-phone.svg',
    grandmaFallen: 'assets/20-grandma-fallen.svg',
    grandmaWalk1: 'assets/21-grandma-walk-1.svg',
    grandmaWalk2: 'assets/22-grandma-walk-2.svg',

    // Props and state overlays
    ovenOn: 'assets/13-oven-on.svg',
    pillAlarm: 'assets/14-pilldespenser-alarm.svg',
    doorUnlocked: 'assets/15-door-unlocked.svg',
    parcel: 'assets/16-parcel-boxes.svg',
    pillDispenser: 'assets/28-pill-despenser.svg',

    // Rugs
    rugBathroom: 'assets/18-bathroom-rug.svg',
    rugLiving: 'assets/26-livingroom-rug.svg',
    rugRoom: 'assets/29-room-rug.svg',

    // Device icons
    iconDoor: 'assets/19-icon-door-sensor.svg',
    iconPendant: 'assets/23-icon-help-pendant.svg',
    iconCamera: 'assets/24-icon-camera.svg',
    iconMotion: 'assets/27-icon-motion-sensor.svg',
    iconStove: 'assets/30-icon-smart-stove.svg',
    iconSpeaker: 'assets/31-icon-smart-speaker.svg',
  };

  // Optional files: if missing they are skipped quietly (no placeholder, no warning screen).
  const OPTIONAL_ASSET_FILES = {
    // Separate partition walls file. Leave null when the walls are inside 04-structure-walls-floor.svg.
    partitions: null, // e.g. 'assets/05-partitions.svg'
    // Not drawn yet: falls back to 11-grandma-dizzy-floor.svg
    grandmaSittingHurt: 'assets/32-grandma-sitting-hurt.svg',
    // Not drawn yet: falls back to 28-pill-despenser.svg
    iconPills: 'assets/33-icon-pill-dispenser.svg',
    // Not drawn yet: falls back to 20-grandma-fallen.svg, drawn greyed (collapsed after a heart attack)
    grandmaCollapsed: 'assets/34-grandma-collapsed.svg',
  };

  // If no interior partition walls are found (neither in the structure SVG nor in a partitions file),
  // true = draw the grey placeholder walls; false = leave the structure as drawn.
  const USE_PLACEHOLDER_PARTITIONS = false;
  const REMOVE_ELEMENT_IDS = [
    // 'bed-2',
  ];

  // ========================================================================
  // 3. EDITABLE COLLISION CONFIGURATION (GRID COORDINATES)
  // ========================================================================

  // All numbers below are measured from the SVG polygons (floor contact edges).
  // Your SVGs use "floor a/b" units: grid x = a / 20, grid y = b / 20.
  const COLLISION = {
    charRadius: COLLISION_RADIUS,
    wallThickness: WALL_THICKNESS,

    // Outer boundary edges (floor diamond x0-12, y0-12 + balcony x0-6, y12-15;
    // open between Living Room and Balcony at y=12, x0-6)
    outerWalls: [
      { id: 'outer-left', x1: 0, y1: 0, x2: 0, y2: 15 },
      { id: 'outer-top', x1: 0, y1: 0, x2: 12, y2: 0 },
      { id: 'outer-right', x1: 12, y1: 0, x2: 12, y2: 12 },
      { id: 'outer-bedroom-bottom', x1: 6, y1: 12, x2: 12, y2: 12 },
      { id: 'outer-balcony-right', x1: 6, y1: 12, x2: 6, y2: 15 },
      { id: 'outer-balcony-bottom', x1: 0, y1: 15, x2: 6, y2: 15 },
    ],

    // Interior walls = the low divisions in 04-structure-walls-floor.svg (#room-divisions).
    // The ONLY gaps are the openings between the jambs of each wide door frame.
    partitionWalls: [
      // Bathroom / kitchen (x = 6)
      { id: 'wall-bath-kitchen', x1: 6, y1: 0, x2: 6, y2: 4.5 },
      // Bathroom / hallway (y = 4.5). Door opening between jambs: x 1.825–3.475
      { id: 'wall-bath-left', x1: 0, y1: 4.5, x2: 1.825, y2: 4.5 },
      { id: 'wall-bath-right', x1: 3.475, y1: 4.5, x2: 7.075, y2: 4.5 }, // runs on to the kitchen door
      // Kitchen door (x = 7). Opening between jambs: y 4.7–6.3
      { id: 'wall-kitchen-door-back', x1: 7, y1: 4.5, x2: 7, y2: 4.7 },
      { id: 'wall-kitchen-door-front', x1: 7, y1: 6.3, x2: 7, y2: 6.5 },
      // Hallway / living room (y = 6.5). Door opening between jambs: x 3.575–5.225
      { id: 'wall-hall-living-left', x1: 0, y1: 6.5, x2: 3.575, y2: 6.5 },
      { id: 'wall-hall-living-right', x1: 5.225, y1: 6.5, x2: 6, y2: 6.5 },
      // Kitchen / bedroom (y = 6.5) — solid, no door
      { id: 'wall-kitchen-bedroom', x1: 6.925, y1: 6.5, x2: 12, y2: 6.5 },
      // Bedroom door (x = 7). Opening between jambs: y 6.7–8.15, then the living/bedroom wall
      { id: 'wall-bedroom-door-back', x1: 7, y1: 6.5, x2: 7, y2: 6.7 },
      { id: 'wall-living-bedroom', x1: 7, y1: 8.15, x2: 7, y2: 12 },
    ],

    // Furniture footprints (blocked axis-aligned boxes in grid space).
    // Entries with `blocker: true` are invisible collision-only zones (not used for depth sorting).
    footprints: [
      // Bathroom (x0-6, y0-4.5)
      { id: 'toilet', x1: 0.0, y1: 0.2, x2: 0.9, y2: 1.4 },
      { id: 'sink', x1: 0.0, y1: 1.8, x2: 0.65, y2: 2.7 },
      { id: 'bathtub', x1: 1.5, y1: 0.0, x2: 3.8, y2: 1.0 },
      { id: 'washing-machine', x1: 4.3, y1: 0.05, x2: 5.1, y2: 0.85 },
      // No squeezing behind the washer, between tub and washer, or between toilet / sink / wall
      { id: 'behind-washer', x1: 3.8, y1: 0.0, x2: 5.925, y2: 1.0, blocker: true },
      { id: 'toilet-sink-wall', x1: 0.0, y1: 0.0, x2: 0.9, y2: 2.7, blocker: true },

      // Kitchen (x6-12, y0-6.5)
      { id: 'fridge', x1: 6.3, y1: 0.0, x2: 7.2, y2: 0.85 },
      { id: 'stove', x1: 7.4, y1: 0.0, x2: 8.2, y2: 0.8 },
      // L-shaped counter = two boxes (one box would swallow the whole kitchen floor)
      { id: 'kitchen-counter', x1: 8.2, y1: 0.0, x2: 11.2, y2: 0.8 },
      { id: 'kitchen-counter-right', x1: 11.2, y1: 0.0, x2: 12.0, y2: 5.0 },
      // Pill dispenser on the counter corner (depth only: always drawn right after the counter)
      { id: 'pill-dispenser', x1: 11.15, y1: 0.0, x2: 11.9, y2: 0.75 },
      { id: 'dining-chair', x1: 8.0, y1: 3.3, x2: 8.45, y2: 3.75 },
      { id: 'kitchen-table', x1: 8.6, y1: 2.9, x2: 9.7, y2: 4.0 },
      { id: 'fridge-stove-wall', x1: 6.075, y1: 0.0, x2: 8.2, y2: 0.85, blocker: true },
      { id: 'chair-table-gap', x1: 8.0, y1: 2.9, x2: 9.7, y2: 4.0, blocker: true },

      // Hallway (x0-7, y4.5-6.5): only the doormat (walkable, carpets layer)

      // Living Room (x0-6, y6.5-12) — measured from 25-livingroom-hallway.svg
      // L-shaped sofa: long part (back + seat + arm) is the main box; the chaise is a second box,
      // used for depth (depthParts) and for collision (sofa-chaise blocker).
      // (no `interactive` here: the sofa is E · Rest, only the bed is Space · Sleep)
      { id: 'sofa', x1: 0.8, y1: 7.0, x2: 5.4, y2: 8.4, depthParts: [{ x1: 0.8, y1: 8.4, x2: 2.2, y2: 10.4 }] },
      { id: 'sofa-chaise', x1: 0.8, y1: 8.4, x2: 2.2, y2: 10.4, blocker: true },
      { id: 'coffee-table', x1: 2.5, y1: 9.0, x2: 4.5, y2: 10.4 },
      { id: 'floor-lamp', x1: 0.3, y1: 6.6, x2: 0.7, y2: 7.0 },
      // Closed pockets (no getting behind / onto the sofa, no stuck spots):
      // wall ↔ sofa back, incl. the living-room door frame (the sofa back fills that doorway)
      { id: 'behind-sofa', x1: 0.0, y1: 6.4, x2: 5.4, y2: 7.0, blocker: true },
      // lamp corner + strip between the left wall and the chaise
      { id: 'sofa-lamp-wall', x1: 0.0, y1: 6.5, x2: 0.8, y2: 10.4, blocker: true },
      // 0.3-tile slot between chaise and coffee table (too narrow to walk, would trap her)
      { id: 'chaise-table-gap', x1: 2.2, y1: 9.0, x2: 2.5, y2: 10.4, blocker: true },
      // 0.6-tile slot between the seat front and the coffee table: only a 0.1 lane for her feet
      { id: 'seat-table-gap', x1: 2.2, y1: 8.4, x2: 4.5, y2: 9.0, blocker: true },
      // Pergola posts + the slivers between them and the wall / railing
      { id: 'pergola-left', x1: 0.0, y1: 11.5, x2: 0.5, y2: 12.1, blocker: true },
      { id: 'pergola-right', x1: 5.5, y1: 11.5, x2: 6.0, y2: 12.1, blocker: true },

      // Bedroom (x7-12, y6.5-12)
      { id: 'bed', x1: 8.2, y1: 6.6, x2: 10.6, y2: 9.1, interactive: 'bed' },
      { id: 'wardrobe', x1: 10.7, y1: 6.6, x2: 11.9, y2: 7.8 },
      // Nothing walkable between bed & wardrobe, wardrobe & right wall, headboard & wall
      { id: 'bed-wardrobe-walls', x1: 8.2, y1: 6.5, x2: 12.0, y2: 7.8, blocker: true },
      { id: 'corner-block-1', x1: 7.0, y1: 11.85, x2: 7.52, y2: 12.07 },
      { id: 'corner-block-2', x1: 11.4, y1: 11.85, x2: 11.92, y2: 12.07 },
      { id: 'corner-block-3', x1: 11.85, y1: 11.4, x2: 12.07, y2: 11.92 },

      // The balcony is visible but blocked (scenery only, not walkable)
      { id: 'balcony-blocked', x1: 0, y1: 12, x2: 6, y2: 12 },
      // Balcony objects (x0-6, y12-15)
      { id: 'balcony-table', x1: 1.68, y1: 13.18, x2: 2.32, y2: 13.82 },
      { id: 'balcony-stool', x1: 3.0, y1: 13.6, x2: 3.55, y2: 14.15 },
      { id: 'balcony-plants', x1: 0.45, y1: 14.05, x2: 5.55, y2: 14.75 },
    ],
  };

  // Openings she walks through. When she pushes toward one of these lines but is a little off to
  // the side of the gap, movement eases her sideways into the gap instead of snagging on the post.
  //   axis 'y': the opening lies on the line y = at (spans x from..to); axis 'x': on x = at.
  //   pad: how far her centre must stay from the opening ends (radius + half wall / post).
  const DOORWAYS = [
    { id: 'bathroom', axis: 'y', at: 4.5, from: 1.825, to: 3.475, pad: COLLISION_RADIUS + WALL_THICKNESS / 2 },
    { id: 'kitchen', axis: 'x', at: 7, from: 4.7, to: 6.3, pad: COLLISION_RADIUS + WALL_THICKNESS / 2 },
    { id: 'corridor', axis: 'y', at: 6.5, from: 6.0, to: 7.0, pad: COLLISION_RADIUS + WALL_THICKNESS / 2 },
    { id: 'bedroom', axis: 'x', at: 7, from: 6.7, to: 8.15, pad: COLLISION_RADIUS + WALL_THICKNESS / 2 },
  ];
  const DOOR_ASSIST_RANGE = 0.9; // tiles from the door line where the assist works
  const DOOR_ASSIST_REACH = 0.8; // how far beside the gap she may be and still be guided in

  // Depth-only footprints (no collision): the low walls, door frames and pergola from the
  // structure SVG. They are moved into #depth-layer so grandma can be behind OR in front of them.
  const DEPTH_FOOTPRINTS = [
    { id: 'div-bath-kitchen', x1: 5.925, y1: 0, x2: 6.075, y2: 4.5 },
    { id: 'div-bath-hall-left', x1: 0, y1: 4.425, x2: 1.7, y2: 4.575 },
    { id: 'frame-bath', x1: 1.7, y1: 4.4, x2: 3.6, y2: 4.6 },
    { id: 'div-bath-hall-right', x1: 3.6, y1: 4.425, x2: 7.075, y2: 4.575 },
    { id: 'div-hall-living-left', x1: 0, y1: 6.425, x2: 3.45, y2: 6.575 },
    { id: 'frame-living', x1: 3.45, y1: 6.4, x2: 5.35, y2: 6.6 },
    { id: 'div-hall-living-right', x1: 5.35, y1: 6.425, x2: 6, y2: 6.575 },
    { id: 'frame-kitchen', x1: 6.9, y1: 4.575, x2: 7.1, y2: 6.425 },
    { id: 'div-kitchen-bedroom', x1: 6.925, y1: 6.425, x2: 12, y2: 6.575 },
    { id: 'frame-bedroom', x1: 6.9, y1: 6.575, x2: 7.1, y2: 8.275 },
    { id: 'div-living-bedroom', x1: 6.925, y1: 8.275, x2: 7.075, y2: 12 },
    { id: 'pergola', x1: 0.2, y1: 11.6, x2: 5.8, y2: 11.9 },
  ];
  // Children of #room-divisions in file order → footprint ids above
  const ROOM_DIVISION_IDS = [
    'div-bath-kitchen', 'div-bath-hall-left', 'frame-bath', 'div-bath-hall-right', 'div-hall-living-left',
    'frame-living', 'div-hall-living-right', 'frame-kitchen', 'div-kitchen-bedroom', 'frame-bedroom',
  ];
  // Furniture that sits ON other furniture: always drawn directly after its host
  const FOOTPRINT_HOSTS = { 'pill-dispenser': 'kitchen-counter-right' };

  function findFootprint(id) {
    return COLLISION.footprints.find((f) => f.id === id && !f.blocker) || DEPTH_FOOTPRINTS.find((f) => f.id === id) || null;
  }

  // Matches furniture <g id> / class names to footprints (used for accurate depth sorting).
  // The pill dispenser comes first so "dispenser" groups are never taken for the counter.
  const FOOTPRINT_MATCHERS = [
    { id: 'pill-dispenser', re: /(^|[-_ ])pills?([-_ ]|$)|dispens|despens/i }, // not "pillow"
    { id: 'stove', re: /stove|oven|cooktop/i },
    { id: 'kitchen-counter-right', re: /counter[-_ ]?right/i },
    { id: 'kitchen-counter', re: /counter|kitchen[-_ ]?(sink|cabinet|unit)/i },
    { id: 'washing-machine', re: /washing|washer/i },
    { id: 'sink', re: /sink|vanity|wash.?basin|basin/i, not: /kitchen/i },
    { id: 'bathtub', re: /bath.?tub|(^|[-_ ])tub($|[-_ ])/i },
    { id: 'toilet', re: /toilet|(^|[-_ ])wc($|[-_ ])/i },
    { id: 'fridge', re: /fridge|refrigerator/i },
    { id: 'dining-chair', re: /chairs?/i },
    { id: 'kitchen-table', re: /kitchen[-_ ]?table|dining/i },
    { id: 'shoe-cabinet', re: /shoe/i },
    { id: 'sofa', re: /sofa|couch/i },
    { id: 'coffee-table', re: /coffee/i },
    { id: 'tv-frame', re: /(^|[-_ ])tv($|[-_ ])|television/i },
    { id: 'floor-lamp', re: /floor[-_ ]?lamp/i },
    { id: 'wardrobe', re: /wardrobe|closet|armoire/i },
    { id: 'bed', re: /(^|[-_ ])bed($|[-_ ])/i, not: /bedside|bedroom|nightstand/i },
    { id: 'balcony-stool', re: /stool/i },
    { id: 'balcony-table', re: /bistro|balcony[-_ ]?table/i },
    { id: 'balcony-plants', re: /balcony[-_ ]?plants?/i },
  ];

  // ========================================================================
  // 4. COORDINATE HELPERS
  // ========================================================================

  function gridToScreen(gx, gy) {
    return {
      x: 650 + (gx - gy) * 40,
      y: 300 + (gx + gy) * 20,
    };
  }

  // Inverse of gridToScreen (house-space px → grid tiles)
  function screenToGrid(sx, sy) {
    const a = (sx - 650) / 40; // gx - gy
    const b = (sy - 300) / 20; // gx + gy
    return { x: (a + b) / 2, y: (b - a) / 2 };
  }

  // Game clock: seconds into the day → minutes since midnight (can pass 24:00 at the very end)
  // Daytime 07:00 → 14:00, Sunset 14:00 → 22:00, Night 22:00 → 07:00, each over its phase duration
  function gameClockMinutes(t) {
    const p0 = PHASE_DURATIONS_MS.day / 1000;
    const p1 = PHASE_DURATIONS_MS.sunset / 1000;
    const p2 = PHASE_DURATIONS_MS.night / 1000;
    if (t < p0) return 420 + (420 / p0) * t; // 07:00 + ~5.8 min/s
    if (t < p0 + p1) return 840 + (480 / p1) * (t - p0); // 14:00 + ~6.7 min/s
    return 1320 + (540 / p2) * (t - p0 - p1); // 22:00 + 15 min/s
  }

  // gameClock(42) → "11:05", gameClock(15) → "08:28"
  function gameClock(t) {
    const total = Math.round(gameClockMinutes(Math.max(0, t))) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function isoPolyPoints(x1, y1, x2, y2) {
    const p1 = gridToScreen(x1, y1);
    const p2 = gridToScreen(x2, y1);
    const p3 = gridToScreen(x2, y2);
    const p4 = gridToScreen(x1, y2);
    return `${p1.x},${p1.y} ${p2.x},${p2.y} ${p3.x},${p3.y} ${p4.x},${p4.y}`;
  }

  // Iso ellipse (grid circle of radius r around x, y) as polygon points
  function isoCirclePoints(x, y, r, steps = 24) {
    const pts = [];
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const p = gridToScreen(x + Math.cos(a) * r, y + Math.sin(a) * r);
      pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    return pts.join(' ');
  }

  // On-screen width (px) of a grid rectangle
  function isoRectScreenWidth(x1, y1, x2, y2) {
    return gridToScreen(x2, y1).x - gridToScreen(x1, y2).x;
  }

  function isFullSceneViewBox(vb) {
    return (
      Math.abs(vb.w - SCENE_WIDTH) <= SCENE_WIDTH * FULL_SCENE_TOLERANCE &&
      Math.abs(vb.h - SCENE_HEIGHT) <= SCENE_HEIGHT * FULL_SCENE_TOLERANCE
    );
  }

  // ========================================================================
  // 5. PLACEHOLDER SVG GENERATOR (Used when /assets/*.svg fails to load)
  // ========================================================================

  function createSvgEl(tag, attrs = {}, textContent = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    if (textContent !== null) el.textContent = textContent;
    return el;
  }

  const POSE_PLACEHOLDER_INFO = {
    grandmaStanding: { color: '#ffe29a', tag: 'STAND' },
    grandmaWalk1: { color: '#a8f0c6', tag: 'WALK 1' },
    grandmaWalk2: { color: '#9cd8ff', tag: 'WALK 2' },
    grandmaSittingSofa: { color: '#f7c6a3', tag: 'SOFA' },
    grandmaTableKitchen: { color: '#e9d39b', tag: 'TABLE' },
    grandmaDizzyFloor: { color: '#d8c6f5', tag: 'DIZZY' },
    grandmaPhone: { color: '#c6e9f5', tag: 'PHONE' },
    grandmaSittingHurt: { color: '#ffc9c9', tag: 'HURT' },
  };

  const PROP_PLACEHOLDER_INFO = {
    ovenOn: { color: '#ff9b54', tag: 'OVEN ON' },
    pillAlarm: { color: '#ff8a8a', tag: 'PILLS !' },
    pillDispenser: { color: '#d9f0ff', tag: 'PILLS' },
    doorUnlocked: { color: '#ffe08a', tag: 'UNLOCKED' },
    parcel: { color: '#d7a86e', tag: 'PARCEL' },
  };

  const ICON_PLACEHOLDER_INFO = {
    iconDoor: 'DS',
    iconPendant: 'P',
    iconCamera: 'CAM',
    iconMotion: 'MS',
    iconStove: 'ST',
    iconSpeaker: 'SP',
    iconPills: 'PD',
  };

  function buildPlaceholderSvgText(key, filename) {
    const shortName = filename.split('/').pop();

    if (key.startsWith('sky')) {
      const palette = {
        skyDay: ['#9fd8ff', '#dff4ff', '#62a9df'],
        skySunset: ['#ff886b', '#ffd08a', '#6d4b92'],
        skyNight: ['#0f1333', '#232859', '#090b20'],
      }[key];
      const stars =
        key === 'skyNight'
          ? `
          <circle cx="140" cy="95" r="2.2" fill="#fff8c9" opacity="0.9"/>
          <circle cx="310" cy="60" r="1.8" fill="#fff8c9" opacity="0.8"/>
          <circle cx="520" cy="120" r="2.4" fill="#fff8c9" opacity="0.85"/>
          <circle cx="880" cy="70" r="2.0" fill="#fff8c9" opacity="0.9"/>
          <circle cx="1120" cy="140" r="2.5" fill="#fff8c9" opacity="0.85"/>
          <circle cx="1190" cy="65" r="1.7" fill="#fff8c9" opacity="0.7"/>`
          : '';
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1300 1040">
        <defs>
          <linearGradient id="ph-${key}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette[2]}"/>
            <stop offset="55%" stop-color="${palette[0]}"/>
            <stop offset="100%" stop-color="${palette[1]}"/>
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="1300" height="1040" fill="url(#ph-${key})"/>
        ${stars}
        <g id="${key}-placeholder-badge">
          <rect x="18" y="992" width="190" height="32" rx="8" fill="rgba(255,255,255,0.75)" stroke="#2A2547" stroke-width="2"/>
          <text x="113" y="1013" text-anchor="middle" font-family="monospace" font-size="13" font-weight="700" fill="#2A2547">${shortName}</text>
        </g>
      </svg>`;
    }

    if (key === 'structure') {
      const roomPolys = ROOM_RECTS
        .map((r) => `<polygon points="${isoPolyPoints(r.x1, r.y1, r.x2, r.y2)}" fill="${r.fill}" stroke="#b9ad9e" stroke-width="1.5"/>`)
        .join('');

      const topLeftWall = `${gridToScreen(0, 0).x},${gridToScreen(0, 0).y} ${gridToScreen(0, 12).x},${gridToScreen(0, 12).y} ${gridToScreen(0, 12).x},${gridToScreen(0, 12).y - 78} ${gridToScreen(0, 0).x},${gridToScreen(0, 0).y - 78}`;
      const topRightWall = `${gridToScreen(0, 0).x},${gridToScreen(0, 0).y} ${gridToScreen(12, 0).x},${gridToScreen(12, 0).y} ${gridToScreen(12, 0).x},${gridToScreen(12, 0).y - 78} ${gridToScreen(0, 0).x},${gridToScreen(0, 0).y - 78}`;

      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1300 1040">
        <g id="apartment-floor">
          ${roomPolys}
          <polygon points="${topLeftWall}" fill="#f1ece6" stroke="#c4bab0" stroke-width="2"/>
          <polygon points="${topRightWall}" fill="#e6dfd7" stroke="#c4bab0" stroke-width="2"/>
        </g>
        <g id="structure-placeholder-box">
          <rect x="230" y="992" width="170" height="32" rx="8" fill="#dceff5" stroke="#2A2547" stroke-width="2"/>
          <text x="315" y="1013" text-anchor="middle" font-family="monospace" font-size="13" font-weight="700" fill="#2A2547">${shortName}</text>
        </g>
      </svg>`;
    }

    if (key === 'partitions') {
      const makeWallQuad = (x1, y1, x2, y2, h = 58, fill = '#ede6dc', id = '') => {
        const a = gridToScreen(x1, y1);
        const b = gridToScreen(x2, y2);
        return `<polygon ${id ? `id="${id}"` : ''} points="${a.x},${a.y} ${b.x},${b.y} ${b.x},${b.y - h} ${a.x},${a.y - h}" fill="${fill}" fill-opacity="0.92" stroke="#8f8377" stroke-width="2"/>`;
      };
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1300 1040">
        <g id="interior-partitions">
          ${makeWallQuad(0, 4.5, 4, 4.5, 56, '#ebe3d8', 'wall-bath-left')}
          ${makeWallQuad(5, 4.5, 6, 4.5, 56, '#ebe3d8', 'wall-bath-right')}
          ${makeWallQuad(6, 0, 6, 4.5, 56, '#e0d7ca', 'wall-bath-kitchen')}
          ${makeWallQuad(0, 6.5, 6, 6.5, 56, '#ebe3d8', 'wall-hall-living')}
          ${makeWallQuad(8, 6.5, 12, 6.5, 56, '#ebe3d8', 'wall-kitchen-bedroom')}
          ${makeWallQuad(6.5, 8.7, 6.5, 12, 56, '#e0d7ca', 'wall-living-bedroom')}
        </g>
        <g id="front-walls">
          ${makeWallQuad(12, 0, 12, 12, 24, '#dfd6ca')}
          ${makeWallQuad(6, 12, 12, 12, 24, '#e8dfd3')}
        </g>
        <g id="balcony-railing">
          ${makeWallQuad(0, 12, 0, 15, 22, 'rgba(180,210,220,0.45)')}
          ${makeWallQuad(0, 15, 6, 15, 22, 'rgba(180,210,220,0.45)')}
          ${makeWallQuad(6, 12, 6, 15, 22, 'rgba(180,210,220,0.45)')}
          <circle class="bulb" cx="${gridToScreen(0, 13.5).x}" cy="${gridToScreen(0, 13.5).y - 20}" r="4" fill="#ffe799"/>
          <circle class="bulb" cx="${gridToScreen(0, 15).x}" cy="${gridToScreen(0, 15).y - 20}" r="4" fill="#ffe799"/>
          <circle class="bulb" cx="${gridToScreen(1.5, 15).x}" cy="${gridToScreen(1.5, 15).y - 20}" r="4" fill="#ffe799"/>
          <circle class="bulb" cx="${gridToScreen(3.0, 15).x}" cy="${gridToScreen(3.0, 15).y - 20}" r="4" fill="#ffe799"/>
          <circle class="bulb" cx="${gridToScreen(4.5, 15).x}" cy="${gridToScreen(4.5, 15).y - 20}" r="4" fill="#ffe799"/>
          <circle class="bulb" cx="${gridToScreen(6, 15).x}" cy="${gridToScreen(6, 15).y - 20}" r="4" fill="#ffe799"/>
          <circle class="bulb" cx="${gridToScreen(6, 13.5).x}" cy="${gridToScreen(6, 13.5).y - 20}" r="4" fill="#ffe799"/>
        </g>
        <g id="partitions-placeholder-box">
          <rect x="415" y="992" width="175" height="32" rx="8" fill="#ebe3d8" stroke="#2A2547" stroke-width="2"/>
          <text x="502" y="1013" text-anchor="middle" font-family="monospace" font-size="13" font-weight="700" fill="#2A2547">${shortName}</text>
        </g>
      </svg>`;
    }

    if (key.startsWith('furniture')) {
      const groupsByFile = {
        furniture1: [
          { id: 'bed', x1: 8.2, y1: 6.9, x2: 10.6, y2: 9.1, h: 24, color: '#9c8be0', label: 'Bed' },
          { id: 'wardrobe', x1: 10.7, y1: 6.6, x2: 11.9, y2: 7.8, h: 62, color: '#a87d56', label: 'Wardrobe' },
          { id: 'bistro-set', x1: 1.6, y1: 13.1, x2: 2.4, y2: 13.9, h: 22, color: '#8ac288', label: 'Balcony Tbl' },
        ],
        furniture2: [
          { id: 'shoe-cabinet', x1: 0.3, y1: 4.7, x2: 1.2, y2: 5.4, h: 28, color: '#c48f65', label: 'Shoes' },
          { id: 'sofa', x1: 1.5, y1: 6.6, x2: 5.5, y2: 7.8, h: 30, color: '#e67e73', label: 'Sofa' },
          { id: 'coffee-table', x1: 2.5, y1: 9.0, x2: 4.5, y2: 10.0, h: 16, color: '#c9935b', label: 'Coffee Tbl' },
          { id: 'tv-frame', x1: 1.5, y1: 11.3, x2: 5.5, y2: 11.7, h: 38, color: '#5c607a', label: 'TV' },
          { id: 'floor-lamp', x1: 0.3, y1: 11.3, x2: 0.7, y2: 11.7, h: 52, color: '#f2c96d', label: 'Lamp', bulb: true },
        ],
        furniture3: [
          { id: 'bathtub', x1: 0.7, y1: 0.1, x2: 3.6, y2: 1.6, h: 24, color: '#9ed5e8', label: 'Bathtub' },
          { id: 'sink', x1: 4.3, y1: 0.1, x2: 5.3, y2: 1.4, h: 28, color: '#b7e2f0', label: 'Sink' },
          { id: 'toilet', x1: 5.0, y1: 2.5, x2: 5.8, y2: 3.3, h: 26, color: '#ccebf5', label: 'Toilet' },
          { id: 'fridge', x1: 6.1, y1: 0.1, x2: 7.3, y2: 1.55, h: 58, color: '#d7e0e6', label: 'Fridge' },
          { id: 'kitchen-counter', x1: 7.4, y1: 0.1, x2: 11.9, y2: 1.45, h: 30, color: '#e8c89b', label: 'Counter' },
          { id: 'kitchen-table', x1: 9.0, y1: 3.2, x2: 11.2, y2: 4.8, h: 26, color: '#d9a46c', label: 'Table' },
        ],
      };

      const makeIsoBox = (item) => {
        const pTop = gridToScreen(item.x1, item.y1);
        const pRight = gridToScreen(item.x2, item.y1);
        const pBottom = gridToScreen(item.x2, item.y2);
        const pLeft = gridToScreen(item.x1, item.y2);
        const h = item.h;

        const topFace = `${pTop.x},${pTop.y - h} ${pRight.x},${pRight.y - h} ${pBottom.x},${pBottom.y - h} ${pLeft.x},${pLeft.y - h}`;
        const leftFace = `${pLeft.x},${pLeft.y - h} ${pBottom.x},${pBottom.y - h} ${pBottom.x},${pBottom.y} ${pLeft.x},${pLeft.y}`;
        const rightFace = `${pBottom.x},${pBottom.y - h} ${pRight.x},${pRight.y - h} ${pRight.x},${pRight.y} ${pBottom.x},${pBottom.y}`;
        const center = gridToScreen((item.x1 + item.x2) / 2, (item.y1 + item.y2) / 2);

        const bulbMarkup = item.bulb
          ? `<circle class="bulb" cx="${center.x}" cy="${center.y - h - 6}" r="7" fill="#ffe680" stroke="#2A2547" stroke-width="1.5"/>`
          : '';

        return `<g id="${item.id}">
          <polygon points="${leftFace}" fill="${item.color}" filter="brightness(0.88)" stroke="#2A2547" stroke-width="1.5"/>
          <polygon points="${rightFace}" fill="${item.color}" filter="brightness(0.76)" stroke="#2A2547" stroke-width="1.5"/>
          <polygon points="${topFace}" fill="${item.color}" stroke="#2A2547" stroke-width="1.5"/>
          ${bulbMarkup}
          <text x="${center.x}" y="${center.y - h + 4}" text-anchor="middle" font-family="sans-serif" font-size="10" font-weight="700" fill="#2A2547">${item.label} (${shortName})</text>
        </g>`;
      };

      const items = groupsByFile[key] || [];
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1300 1040">${items.map(makeIsoBox).join('')}</svg>`;
    }

    if (key === 'grandmaSleeping') {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 100">
        <rect x="6" y="34" width="168" height="58" rx="14" fill="#c7b8ff" stroke="#2A2547" stroke-width="3"/>
        <circle cx="38" cy="58" r="16" fill="#ffd9c2" stroke="#2A2547" stroke-width="2.5"/>
        <circle cx="24" cy="48" r="9" fill="#eef1f6" stroke="#2A2547" stroke-width="2"/>
        <text x="108" y="60" text-anchor="middle" font-family="monospace" font-size="11" font-weight="700" fill="#2A2547">${shortName}</text>
        <text x="108" y="77" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="700" fill="#2A2547">SLEEPING</text>
        <g id="zzz">
          <text x="64" y="28" font-family="sans-serif" font-size="16" font-weight="900" fill="#ffffff" stroke="#2A2547" stroke-width="1">Z</text>
          <text x="80" y="18" font-family="sans-serif" font-size="13" font-weight="900" fill="#ffffff" stroke="#2A2547" stroke-width="1">z</text>
          <text x="93" y="11" font-family="sans-serif" font-size="10" font-weight="900" fill="#ffffff" stroke="#2A2547" stroke-width="0.8">z</text>
        </g>
      </svg>`;
    }

    if (key === 'grandmaFallen') {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 90">
        <rect x="6" y="14" width="128" height="68" rx="12" fill="#ffb8b8" stroke="#2A2547" stroke-width="3"/>
        <text x="70" y="45" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="#2A2547">${shortName}</text>
        <text x="70" y="64" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="800" fill="#2A2547">FALLEN</text>
      </svg>`;
    }

    if (key.startsWith('rug')) {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
        <polygon points="100,4 196,50 100,96 4,50" fill="#c98f7a" fill-opacity="0.75" stroke="#2A2547" stroke-width="2.5" stroke-dasharray="7 4"/>
        <text x="100" y="54" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="#2A2547">${shortName}</text>
      </svg>`;
    }

    if (key.startsWith('icon')) {
      const abbr = ICON_PLACEHOLDER_INFO[key] || '?';
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r="28" fill="#e7ecff" stroke="#2A2547" stroke-width="3"/>
        <text x="32" y="38" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="800" fill="#2A2547">${abbr}</text>
      </svg>`;
    }

    if (PROP_PLACEHOLDER_INFO[key]) {
      const info = PROP_PLACEHOLDER_INFO[key];
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 70">
        <rect x="4" y="6" width="92" height="60" rx="10" fill="${info.color}" stroke="#2A2547" stroke-width="3"/>
        <text x="50" y="33" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="800" fill="#2A2547">${info.tag}</text>
        <text x="50" y="50" text-anchor="middle" font-family="monospace" font-size="6.5" font-weight="700" fill="#2A2547">${shortName}</text>
      </svg>`;
    }

    const poseInfo = POSE_PLACEHOLDER_INFO[key] || { color: '#ffe29a', tag: 'POSE' };
    const leftFootY = key === 'grandmaWalk1' ? 124 : key === 'grandmaWalk2' ? 132 : 130;
    const rightFootY = key === 'grandmaWalk1' ? 132 : key === 'grandmaWalk2' ? 124 : 130;

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140">
      <ellipse cx="50" cy="133" rx="22" ry="6" fill="rgba(42,37,71,0.22)"/>
      <rect x="10" y="42" width="80" height="78" rx="14" fill="${poseInfo.color}" stroke="#2A2547" stroke-width="3"/>
      <circle cx="50" cy="24" r="15" fill="#ffd9c2" stroke="#2A2547" stroke-width="3"/>
      <circle cx="42" cy="11" r="8" fill="#eef1f6" stroke="#2A2547" stroke-width="2.5"/>
      <circle cx="55" cy="23" r="2.2" fill="#2A2547"/>
      <polygon points="56,26 63,24 56,29" fill="#ff9f87"/>
      <rect x="28" y="118" width="12" height="${leftFootY - 114}" rx="4" fill="#2A2547"/>
      <rect x="60" y="118" width="12" height="${rightFootY - 114}" rx="4" fill="#2A2547"/>
      <text x="50" y="74" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="800" fill="#2A2547">${poseInfo.tag}</text>
      <text x="50" y="92" text-anchor="middle" font-family="monospace" font-size="6" font-weight="700" fill="#2A2547">${shortName}</text>
    </svg>`;
  }

  // ========================================================================
  // 6. SVG LOADER, ID DISCOVERY & SAFE IMPORT
  // ========================================================================

  function getSvgViewBox(svgEl, fallbackW = 100, fallbackH = 140) {
    const vb = svgEl.getAttribute('viewBox');
    if (vb) {
      const parts = vb.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
        return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
      }
    }
    const w = parseFloat(svgEl.getAttribute('width')) || fallbackW;
    const h = parseFloat(svgEl.getAttribute('height')) || fallbackH;
    return { x: 0, y: 0, w, h };
  }

  function discoverElementIds(svgEl) {
    return Array.from(svgEl.querySelectorAll('[id]')).map((el) => ({
      tag: el.tagName.toLowerCase(),
      id: el.id,
    }));
  }

  function scopeSvgInternals(svgRoot, prefix) {
    const reservedIds = new Set(['front-walls', 'balcony-railing', 'balcony-pergola-arch', 'zzz']);
    const idMap = new Map();

    svgRoot.querySelectorAll('defs [id], linearGradient[id], radialGradient[id], clipPath[id], mask[id], pattern[id], filter[id]').forEach((el) => {
      if (!reservedIds.has(el.id)) {
        const nextId = `${prefix}__${el.id}`;
        idMap.set(el.id, nextId);
        el.id = nextId;
      }
    });

    if (idMap.size > 0) {
      const urlAttrs = ['fill', 'stroke', 'clip-path', 'mask', 'filter', 'style'];
      const allEls = svgRoot.querySelectorAll('*');
      allEls.forEach((el) => {
        for (const attr of urlAttrs) {
          const val = el.getAttribute(attr);
          if (val && val.includes('url(#')) {
            const updated = val.replace(/url\(#([^)]+)\)/g, (m, id) =>
              idMap.has(id) ? `url(#${idMap.get(id)})` : m
            );
            el.setAttribute(attr, updated);
          }
        }
        for (const hrefAttr of ['href', 'xlink:href']) {
          const href = el.getAttribute(hrefAttr);
          if (href && href.startsWith('#')) {
            const target = href.slice(1);
            if (idMap.has(target)) el.setAttribute(hrefAttr, `#${idMap.get(target)}`);
          }
        }
      });
    }

    const classMap = new Map();
    svgRoot.querySelectorAll('style').forEach((styleEl) => {
      let css = styleEl.textContent || '';
      css = css.replace(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g, (match, cls) => {
        if (cls === 'bulb') return match;
        const scoped = `${prefix}__${cls}`;
        classMap.set(cls, scoped);
        return `.${scoped}`;
      });
      styleEl.textContent = css;
    });

    if (classMap.size > 0) {
      svgRoot.querySelectorAll('[class]').forEach((el) => {
        const clsAttr = el.getAttribute('class');
        if (!clsAttr) return;
        const next = clsAttr
          .split(/\s+/)
          .map((c) => (classMap.has(c) ? classMap.get(c) : c))
          .join(' ');
        el.setAttribute('class', next);
      });
    }
  }

  // optional = true → returns null on failure instead of a placeholder
  async function loadSingleSvg(key, filename, optional = false) {
    let svgText = null;
    let isPlaceholder = false;

    try {
      const response = await fetch(filename, { cache: 'no-cache' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      svgText = await response.text();
      const testDoc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
      if (testDoc.querySelector('parsererror') || !testDoc.documentElement || testDoc.documentElement.tagName.toLowerCase() !== 'svg') {
        throw new Error('Invalid SVG markup');
      }
    } catch (err) {
      if (optional) {
        console.info(`[Assets] Optional "${filename}" not loaded (${err.message}); using its fallback.`);
        return null;
      }
      console.warn(`[Assets] Failed to load "${filename}" (${err.message}); using placeholder.`);
      isPlaceholder = true;
      svgText = buildPlaceholderSvgText(key, filename);
    }

    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const svgRoot = doc.documentElement;
    const discoveredIds = discoverElementIds(svgRoot);
    scopeSvgInternals(svgRoot, key);
    const viewBox = getSvgViewBox(svgRoot);

    return {
      key,
      filename,
      isPlaceholder,
      svgRoot,
      viewBox,
      fullScene: isFullSceneViewBox(viewBox),
      discoveredIds,
    };
  }

  async function loadAllAssets(onProgress) {
    const entries = [
      ...Object.entries(ASSET_FILES).map(([key, file]) => ({ key, file, optional: false })),
      ...Object.entries(OPTIONAL_ASSET_FILES)
        .filter(([, file]) => Boolean(file))
        .map(([key, file]) => ({ key, file, optional: true })),
    ];
    const total = entries.length;
    let completed = 0;

    const results = await Promise.all(
      entries.map(async ({ key, file, optional }) => {
        const asset = await loadSingleSvg(key, file, optional);
        completed += 1;
        onProgress(completed, total, asset);
        return [key, asset];
      })
    );

    const assets = Object.fromEntries(results);
    for (const key of Object.keys(OPTIONAL_ASSET_FILES)) {
      if (!(key in assets)) assets[key] = null;
    }

    const idSummary = {};
    const modeSummary = {};
    for (const asset of Object.values(assets)) {
      if (!asset) continue;
      idSummary[asset.filename] = asset.discoveredIds.map((item) => `${item.tag}#${item.id}`);
      modeSummary[asset.filename] = `${asset.viewBox.w}x${asset.viewBox.h} → ${asset.fullScene ? 'full scene' : 'sprite'}`;
    }
    console.log('[Assets] Discovered element IDs via querySelectorAll("[id]"):', idSummary);
    console.log('[Assets] viewBox check (full scene = drawn in place, sprite = placed at grid coordinates):', modeSummary);

    return assets;
  }

  // ========================================================================
  // 7. MASTER SVG ASSEMBLY & DEPTH SORTING
  // ========================================================================

  const CARPET_ID_REGEX = /^(?:.*[-_])?(?:rug|mat|carpet|doormat)(?:[-_].*)?$/i;

  function isCarpetElement(el) {
    return Boolean(el && el.id && CARPET_ID_REGEX.test(el.id));
  }

  function isBedroomPlantElement(el, sourceKey) {
    if (!el) return false;
    const id = el.id || '';
    if (/bedroom.*plant|plant.*bedroom/i.test(id)) return true;
    if (sourceKey === 'furniture1') {
      if (/plant/i.test(id) && !/balcony/i.test(id)) return true;
      if (el.classList && el.classList.contains('potted-plant') && id !== 'balcony-plants') {
        return true;
      }
    }
    return false;
  }

  // masterDefs = null skips <defs>/<style> (used for the second copy of the same asset)
  function importVisualChildren(svgRoot, masterDefs, targetParent) {
    for (const child of Array.from(svgRoot.children)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'defs' || tag === 'style' || tag === 'title' || tag === 'desc' || tag === 'metadata') {
        if (masterDefs && (tag === 'defs' || tag === 'style')) {
          masterDefs.appendChild(document.importNode(child, true));
        }
        continue;
      }
      targetParent.appendChild(document.importNode(child, true));
    }
  }

  // Wraps an asset in one <g id>. Full-scene SVGs are imported as drawn (house coordinates).
  // Sprites are scaled to opts.width and anchored on the grid point opts.at.
  function buildAssetGroup(asset, masterDefs, opts) {
    const g = createSvgEl('g', { id: opts.id });
    if (opts.className) g.setAttribute('class', opts.className);
    const inner = createSvgEl('g', { class: 'asset-inner' });
    importVisualChildren(asset.svgRoot, masterDefs, inner);
    g.appendChild(inner);

    if (asset.fullScene) {
      return { g, inner, mode: 'scene' };
    }

    const vb = asset.viewBox;
    const scale = opts.width / vb.w;
    const screen = gridToScreen(opts.at.x, opts.at.y);
    const ax = vb.x + vb.w / 2;
    const ay = opts.anchor === 'center' ? vb.y + vb.h / 2 : vb.y + vb.h;
    inner.setAttribute(
      'transform',
      `translate(${screen.x.toFixed(2)} ${(screen.y + (opts.offsetY || 0)).toFixed(2)}) scale(${scale.toFixed(4)}) translate(${(-ax).toFixed(2)} ${(-ay).toFixed(2)})`
    );
    return { g, inner, mode: 'sprite' };
  }

  // Scales a group so its drawn content fits a size x size box centred on (cx, cy).
  // Uses the real bounding box, so it works for small icons and for full-scene SVGs alike.
  function fitGroupInto(el, cx, cy, size) {
    try {
      el.removeAttribute('transform');
      const b = el.getBBox();
      if (!b || b.width === 0 || b.height === 0) return;
      const s = size / Math.max(b.width, b.height);
      el.setAttribute(
        'transform',
        `translate(${cx} ${cy}) scale(${s.toFixed(4)}) translate(${(-(b.x + b.width / 2)).toFixed(2)} ${(-(b.y + b.height / 2)).toFixed(2)})`
      );
    } catch {
      /* element not rendered */
    }
  }

  function extractFurnitureGroups(svgRoot, masterDefs, depthLayer, carpetsLayer, sourceKey) {
    const visualChildren = [];
    for (const child of Array.from(svgRoot.children)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'defs' || tag === 'style') {
        masterDefs.appendChild(document.importNode(child, true));
        continue;
      }
      if (tag === 'title' || tag === 'desc' || tag === 'metadata') continue;
      visualChildren.push(child);
    }

    let itemsToMove = visualChildren;
    if (
      visualChildren.length === 1 &&
      visualChildren[0].tagName.toLowerCase() === 'g' &&
      Array.from(visualChildren[0].children).some((c) => c.tagName.toLowerCase() === 'g' && (c.id || c.classList.length > 0))
    ) {
      itemsToMove = Array.from(visualChildren[0].children);
    }

    for (const item of itemsToMove) {
      if (isBedroomPlantElement(item, sourceKey)) {
        continue;
      }
      const imported = document.importNode(item, true);

      imported.querySelectorAll('[id*="bedroom"][id*="plant"], [id*="plant"][id*="bedroom"], #bedroom-plant').forEach((n) => n.remove());
      if (sourceKey === 'furniture1') {
        imported.querySelectorAll('.potted-plant').forEach((n) => {
          if (!n.closest('#balcony-plants')) n.remove();
        });
      }

      if (isCarpetElement(imported)) {
        carpetsLayer.appendChild(imported);
      } else {
        depthLayer.appendChild(imported);
      }
    }
  }

  // Interior partition groups inside the structure SVG (or a separate partitions file)
  const PARTITION_SELECTOR = '#partition-walls, #interior-partitions, #interior-walls, #partitions, .partition-block';

  // Moves an element out of its parent while keeping the transforms of its ancestors
  // (up to, not including, stopAt) so nothing shifts visually.
  function detachWithAncestorTransforms(el, stopAt) {
    const transforms = [];
    let p = el.parentElement;
    while (p && p !== stopAt) {
      const t = p.getAttribute('transform');
      if (t) transforms.unshift(t);
      p = p.parentElement;
    }
    if (transforms.length === 0) return el;
    const wrap = createSvgEl('g', { class: 'partition-piece-wrap', transform: transforms.join(' ') });
    wrap.appendChild(el);
    return wrap;
  }

  // Split interior partitions into backPartitionsLayer (bedroom partitions only,
  // rendered BELOW character/furniture) and frontPartitionsLayer (bathroom, hallway,
  // living, kitchen & all other partitions, rendered ABOVE bathtub, furniture and character).
  // Nested wall groups are flattened when they mix bedroom and non-bedroom walls, and
  // their parent transforms are preserved so nothing shifts visually.
  const BEDROOM_PARTITION_MIN_SCREEN_Y = 578; // Lowest floor point of a wall at/after this Y => bedroom wall

  function classifyPartitionById(el) {
    const label = `${el.id || ''} ${el.getAttribute('class') || ''}`;
    if (/bedroom/i.test(label)) return 'back';
    if (/bath|hall|living|kitchen|toilet|wc/i.test(label)) return 'front';
    return null;
  }

  function getBoxInLayer(el, layer) {
    try {
      const bbox = el.getBBox();
      if (!bbox || (bbox.width === 0 && bbox.height === 0)) return null;
      const elCtm = el.getCTM();
      const layerCtm = layer.getCTM();
      if (elCtm && layerCtm) {
        const rel = layerCtm.inverse().multiply(elCtm);
        const pts = [
          new DOMPoint(bbox.x, bbox.y).matrixTransform(rel),
          new DOMPoint(bbox.x + bbox.width, bbox.y).matrixTransform(rel),
          new DOMPoint(bbox.x, bbox.y + bbox.height).matrixTransform(rel),
          new DOMPoint(bbox.x + bbox.width, bbox.y + bbox.height).matrixTransform(rel),
        ];
        return {
          minX: Math.min(...pts.map((p) => p.x)),
          maxX: Math.max(...pts.map((p) => p.x)),
          minY: Math.min(...pts.map((p) => p.y)),
          maxY: Math.max(...pts.map((p) => p.y)),
        };
      }
      return { minX: bbox.x, maxX: bbox.x + bbox.width, minY: bbox.y, maxY: bbox.y + bbox.height };
    } catch {
      return null;
    }
  }

  function classifyPartition(el, houseLayer) {
    const byId = classifyPartitionById(el);
    if (byId) return byId;
    const box = getBoxInLayer(el, houseLayer);
    if (!box) return 'front';
    return box.maxY >= BEDROOM_PARTITION_MIN_SCREEN_Y ? 'back' : 'front';
  }

  function hasGroupEffects(el) {
    if (el.hasAttribute('clip-path') || el.hasAttribute('mask') || el.hasAttribute('filter')) return true;
    const op = el.getAttribute('opacity');
    if (op !== null && parseFloat(op) < 1) return true;
    const style = el.getAttribute('style') || '';
    return /clip-path|mask|filter|opacity/i.test(style);
  }

  function splitPartitionsIntoBackAndFront(sourceLayer, backPartitionsLayer, frontPartitionsLayer, houseLayer) {
    const SKIP_TAGS = new Set(['defs', 'style', 'title', 'desc', 'metadata']);
    const pieces = []; // { el, cls, parent }

    const collect = (el, depth) => {
      const tag = el.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag)) return;

      const ownCls = classifyPartition(el, houseLayer);
      const canFlatten =
        tag === 'g' &&
        depth < 6 &&
        el.children.length > 0 &&
        !hasGroupEffects(el) &&
        !classifyPartitionById(el);

      if (canFlatten) {
        const kids = Array.from(el.children).filter((c) => !SKIP_TAGS.has(c.tagName.toLowerCase()));
        const kidClasses = kids.map((k) => classifyPartition(k, houseLayer));
        const mixed = kidClasses.some((c) => c !== kidClasses[0]);
        const isContainer =
          /^(interior-partitions|partition-walls|partitions?|walls?|interior-walls)$/i.test(el.id || '') ||
          el.classList.contains('partition-piece-wrap');
        if (mixed || (isContainer && kids.length > 0)) {
          kids.forEach((k) => collect(k, depth + 1));
          return;
        }
      }
      pieces.push({ el, cls: ownCls, parent: el.parentNode });
    };

    Array.from(sourceLayer.children).forEach((c) => collect(c, 0));

    // Pre-compute parent transforms (relative to sourceLayer) while still in the DOM
    const sourceCtm = sourceLayer.getCTM();
    for (const p of pieces) {
      p.matrix = null;
      if (p.parent !== sourceLayer && p.parent && p.parent.getCTM && sourceCtm) {
        try {
          const parentCtm = p.parent.getCTM();
          if (parentCtm) p.matrix = sourceCtm.inverse().multiply(parentCtm);
        } catch {
          p.matrix = null;
        }
      }
    }

    for (const p of pieces) {
      const target = p.cls === 'back' ? backPartitionsLayer : frontPartitionsLayer;
      if (p.matrix) {
        const m = p.matrix;
        const isIdentity = Math.abs(m.a - 1) < 1e-6 && Math.abs(m.b) < 1e-6 && Math.abs(m.c) < 1e-6 &&
          Math.abs(m.d - 1) < 1e-6 && Math.abs(m.e) < 1e-6 && Math.abs(m.f) < 1e-6;
        if (!isIdentity) {
          const wrap = createSvgEl('g', {
            class: 'partition-piece-wrap',
            transform: `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`,
          });
          wrap.appendChild(p.el);
          target.appendChild(wrap);
          continue;
        }
      }
      target.appendChild(p.el);
    }

    sourceLayer.innerHTML = '';
  }

  function buildNightGlowLayer(masterDefs) {
    const glowGrad = createSvgEl('radialGradient', { id: 'warm-lamp-glow', cx: '50%', cy: '50%', r: '50%' });
    glowGrad.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#ffe794', 'stop-opacity': '0.92' }));
    glowGrad.appendChild(createSvgEl('stop', { offset: '42%', 'stop-color': '#ffb04f', 'stop-opacity': '0.45' }));
    glowGrad.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#ff8a2b', 'stop-opacity': '0' }));
    masterDefs.appendChild(glowGrad);

    const glowLayer = createSvgEl('g', { id: 'night-glow-layer' });

    const addGlow = (loc) => {
      const p = gridToScreen(loc.x, loc.y);
      glowLayer.appendChild(
        createSvgEl('circle', {
          cx: p.x,
          cy: p.y + (loc.offsetY || 0),
          r: loc.radius,
          fill: 'url(#warm-lamp-glow)',
        })
      );
    };

    addGlow(NIGHT_GLOW_LOCATIONS.bedsideLamp);
    addGlow(NIGHT_GLOW_LOCATIONS.floorLamp);
    for (const pt of NIGHT_GLOW_LOCATIONS.balconyLights) {
      addGlow(pt);
    }

    return glowLayer;
  }

  // Light cue: one soft, blurred floor glow per room (all start invisible).
  function buildRoomGlowLayer(masterDefs) {
    const blur = createSvgEl('filter', { id: 'room-glow-blur', x: '-10%', y: '-10%', width: '120%', height: '120%' });
    blur.appendChild(createSvgEl('feGaussianBlur', { stdDeviation: 7 }));
    masterDefs.appendChild(blur);

    const layer = createSvgEl('g', { id: 'room-glow-layer', 'pointer-events': 'none' });
    const groups = {};
    for (const r of ROOM_RECTS) {
      if (!groups[r.room]) {
        groups[r.room] = createSvgEl('g', {
          class: 'room-glow',
          'data-room': r.room,
          fill: LIGHT_CUE_COLORS.LOW,
          opacity: 0,
          filter: 'url(#room-glow-blur)',
        });
        layer.appendChild(groups[r.room]);
      }
      groups[r.room].appendChild(createSvgEl('polygon', { points: isoPolyPoints(r.x1, r.y1, r.x2, r.y2) }));
    }
    return { layer, groups };
  }

  function computeElementSortY(el, depthLayer) {
    try {
      const bbox = el.getBBox();
      if (!bbox || (bbox.width === 0 && bbox.height === 0)) return 0;

      const elCtm = el.getCTM();
      const layerCtm = depthLayer.getCTM();
      if (elCtm && layerCtm) {
        const rel = layerCtm.inverse().multiply(elCtm);
        const corners = [
          new DOMPoint(bbox.x, bbox.y).matrixTransform(rel),
          new DOMPoint(bbox.x + bbox.width, bbox.y).matrixTransform(rel),
          new DOMPoint(bbox.x, bbox.y + bbox.height).matrixTransform(rel),
          new DOMPoint(bbox.x + bbox.width, bbox.y + bbox.height).matrixTransform(rel),
        ];
        return Math.max(...corners.map((p) => p.y));
      }
      return bbox.y + bbox.height;
    } catch {
      return 0;
    }
  }

  // Links each furniture group in #depth-layer to a collision footprint (by id/class name,
  // otherwise by on-screen position), so depth can be decided with real isometric geometry.
  function matchFootprintForElement(el, box) {
    const label = `${el.id || ''} ${el.getAttribute('class') || ''}`;
    for (const m of FOOTPRINT_MATCHERS) {
      if (m.re.test(label) && !(m.not && m.not.test(label))) {
        return findFootprint(m.id);
      }
    }
    if (!box) return null;

    let best = null;
    let bestDist = Infinity;
    const cx = (box.minX + box.maxX) / 2;
    const width = box.maxX - box.minX;
    for (const f of COLLISION.footprints) {
      if (f.blocker) continue;
      const bottom = gridToScreen(f.x2, f.y2);
      const left = gridToScreen(f.x1, f.y2).x;
      const right = gridToScreen(f.x2, f.y1).x;
      const fcx = (left + right) / 2;
      if (width > (right - left) * 1.8 + 30) continue;
      const d = Math.hypot(cx - fcx, box.maxY - bottom.y);
      if (d < bestDist && d < 48) {
        bestDist = d;
        best = f;
      }
    }
    return best;
  }

  // Isometric depth: screen depth grows with x AND y. A is behind B when A ends before B
  // starts on x OR on y. If the boxes overlap (e.g. grandma standing inside a door frame),
  // decide on the axis with the smaller overlap (for a thin frame that is its thin axis).
  function isBehindBox(A, B) {
    const aB = A.x2 <= B.x1 + 1e-6 || A.y2 <= B.y1 + 1e-6;
    const bA = B.x2 <= A.x1 + 1e-6 || B.y2 <= A.y1 + 1e-6;
    if (aB !== bA) return aB;
    const ox = Math.min(A.x2, B.x2) - Math.max(A.x1, B.x1);
    const oy = Math.min(A.y2, B.y2) - Math.max(A.y1, B.y1);
    if (ox > 0 && oy > 0) return ox < oy ? A.x1 + A.x2 < B.x1 + B.x2 : A.y1 + A.y2 < B.y1 + B.y2;
    return A.x1 + A.x2 + A.y1 + A.y2 < B.x1 + B.x2 + B.y1 + B.y2;
  }

  // Returns +1 when the character (feet circle at px, py) is in front of the box, -1 when behind.
  function relationToFootprint(px, py, f) {
    const r = COLLISION.charRadius;
    const c = { x1: px - r, y1: py - r, x2: px + r, y2: py + r };
    const parts = [f, ...(f.depthParts || [])];
    return parts.some((p) => isBehindBox(c, p)) ? -1 : 1;
  }

  // Back-to-front order for furniture. Only pairs that overlap on screen constrain each other.
  // Items without a footprint fall back to their screen bottom (sortY).
  function topoSortItems(items) {
    const n = items.length;
    const out = items.map(() => []);
    const indeg = new Array(n).fill(0);
    const overlap = (a, b) => a && b && a.maxX > b.minX && b.maxX > a.minX && a.maxY > b.minY && b.maxY > a.minY;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const A = items[i], B = items[j];
        if (!overlap(A.box, B.box)) continue;
        const iFirst = A.footprint && B.footprint ? isBehindBox(A.footprint, B.footprint) : A.sortY <= B.sortY;
        if (iFirst) { out[i].push(j); indeg[j]++; } else { out[j].push(i); indeg[i]++; }
      }
    }
    const ready = [];
    for (let i = 0; i < n; i++) if (!indeg[i]) ready.push(i);
    const order = [];
    while (ready.length) {
      ready.sort((a, b) => items[b].sortY - items[a].sortY); // tie-break: lowest sortY first
      const i = ready.pop();
      order.push(items[i]);
      for (const j of out[i]) if (!--indeg[j]) ready.push(j);
    }
    if (order.length < n) return items.slice().sort((a, b) => a.sortY - b.sortY); // cycle fallback
    return order;
  }

  // ========================================================================
  // 8. COLLISION MATH (Circle vs Segments & Footprints with Wall Sliding)
  // ========================================================================

  function closestPointOnSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return { x: x1, y: y1 };
    const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
    return { x: x1 + t * dx, y: y1 + t * dy };
  }

  function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) =>
      (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
    return (
      ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
      ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
    );
  }

  function doesSegmentCrossPartition(x1, y1, x2, y2) {
    for (const w of COLLISION.partitionWalls) {
      if (segmentsIntersect(x1, y1, x2, y2, w.x1, w.y1, w.x2, w.y2)) {
        return true;
      }
    }
    return false;
  }

  function resolveCircleCollisions(cx, cy) {
    const r = COLLISION.charRadius;
    const halfWall = COLLISION.wallThickness / 2;
    let x = cx;
    let y = cy;

    for (let iter = 0; iter < 6; iter++) {
      x = clamp(x, r, 12 - r);
      y = clamp(y, r, 15 - r);
      if (y > 12 && x > 6) {
        if (x - 6 < y - 12) x = 6 - r;
        else y = 12 - r;
      }

      for (const seg of COLLISION.outerWalls) {
        const pt = closestPointOnSegment(x, y, seg.x1, seg.y1, seg.x2, seg.y2);
        const dx = x - pt.x;
        const dy = y - pt.y;
        const dist = Math.hypot(dx, dy);
        if (dist < r) {
          if (dist > 1e-6) {
            const push = r - dist;
            x += (dx / dist) * push;
            y += (dy / dist) * push;
          } else {
            x += r;
          }
        }
      }

      const wallMinDist = r + halfWall;
      for (const wall of COLLISION.partitionWalls) {
        const pt = closestPointOnSegment(x, y, wall.x1, wall.y1, wall.x2, wall.y2);
        const dx = x - pt.x;
        const dy = y - pt.y;
        const dist = Math.hypot(dx, dy);
        if (dist < wallMinDist) {
          if (dist > 1e-6) {
            const push = wallMinDist - dist;
            x += (dx / dist) * push;
            y += (dy / dist) * push;
          } else {
            if (Math.abs(wall.x2 - wall.x1) >= Math.abs(wall.y2 - wall.y1)) {
              y += wallMinDist;
            } else {
              x += wallMinDist;
            }
          }
        }
      }

      for (const box of COLLISION.footprints) {
        const px = clamp(x, box.x1, box.x2);
        const py = clamp(y, box.y1, box.y2);
        const dx = x - px;
        const dy = y - py;
        const dist = Math.hypot(dx, dy);
        if (dist < r) {
          if (dist > 1e-6) {
            const push = r - dist;
            x += (dx / dist) * push;
            y += (dy / dist) * push;
          } else {
            const dl = Math.abs(x - box.x1);
            const dr = Math.abs(box.x2 - x);
            const dt = Math.abs(y - box.y1);
            const db = Math.abs(box.y2 - y);
            const m = Math.min(dl, dr, dt, db);
            if (m === dl) x = box.x1 - r;
            else if (m === dr) x = box.x2 + r;
            else if (m === dt) y = box.y1 - r;
            else y = box.y2 + r;
          }
        }
      }
    }

    return { x, y };
  }

  // Door assist (or null). Picks the nearest doorway she is moving toward, then:
  //  - beside the gap: slide her sideways into it while she keeps pushing toward the door;
  //  - lined up with the gap: keep her sideways movement inside the gap until she is through
  //    (so a diagonal push can't wedge her against a post).
  function doorAssistNudge(x, y, dx, dy) {
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return null;
    let best = null;
    for (const d of DOORWAYS) {
      const pN = d.axis === 'y' ? y : x; // position across the door line
      const pL = d.axis === 'y' ? x : y; // position along the door line
      const vN = d.axis === 'y' ? dy : dx;
      const toLine = d.at - pN;
      if (Math.abs(vN) < 0.3 * len) continue;
      const ahead = toLine * Math.sign(vN); // > 0: door still ahead; < 0: already past the line
      if (ahead > DOOR_ASSIST_RANGE || ahead < -(d.pad + 0.05)) continue; // stays on until clear of the posts
      if (pL < d.from - DOOR_ASSIST_REACH || pL > d.to + DOOR_ASSIST_REACH) continue;
      // Only help when she is really heading for this door: where her push meets the door line must be
      // near the gap, and beside the gap her sideways push must not point away from it (otherwise
      // walking along a wall past a door would drag her toward the door)
      const vL0 = d.axis === 'y' ? dx : dy;
      const hitL = pL + vL0 * (toLine / vN);
      if (hitL < d.from - DOOR_ASSIST_REACH || hitL > d.to + DOOR_ASSIST_REACH) continue;
      const lo0 = d.from + d.pad;
      const hi0 = d.to - d.pad;
      if (pL < lo0 && vL0 < -0.15 * len) continue;
      if (pL > hi0 && vL0 > 0.15 * len) continue;
      // Lined up with the gap: only steer while she is actually between the posts
      if (pL >= lo0 && pL <= hi0 && Math.abs(toLine) > d.pad + 0.15) continue;
      // only doors she can walk straight through from here (not one behind a post / another wall)
      const mid = (d.from + d.to) / 2;
      const pass = d.at + Math.sign(vN) * 0.4;
      if (d.axis === 'y' ? doesSegmentCrossPartition(x, y, mid, pass) : doesSegmentCrossPartition(x, y, pass, mid)) continue;
      if (!best || Math.abs(toLine) < Math.abs(best.toLine)) best = { d, pL, toLine };
    }
    if (!best) return null;
    const { d, pL } = best;
    const lo = d.from + d.pad;
    const hi = d.to - d.pad;
    const vL = d.axis === 'y' ? dx : dy;
    let lat;
    if (pL < lo || pL > hi) {
      const target = pL < lo ? lo + 0.02 : hi - 0.02;
      lat = Math.sign(target - pL) * Math.min(Math.abs(target - pL), len);
    } else {
      lat = clamp(pL + vL, lo, hi) - pL; // channel: stay within the gap
    }
    return d.axis === 'y' ? [[lat, dy], [lat, 0]] : [[dx, lat], [0, lat]];
  }

  // Sub-stepped movement so the character glides smoothly along walls and can never cross a partition
  function moveWithSubsteps(startX, startY, dx, dy) {
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-7) return { x: startX, y: startY };

    const steps = Math.max(1, Math.ceil(dist / MAX_COLLISION_SUBSTEP));
    const stepDx = dx / steps;
    const stepDy = dy / steps;

    let x = startX;
    let y = startY;
    for (let i = 0; i < steps; i++) {
      // Try the full step, then each axis alone, so the character slides along walls
      // instead of stopping dead — but never crosses a partition.
      const attempts = [
        [stepDx, stepDy],
        [stepDx, 0],
        [0, stepDy],
      ];
      // Near a doorway but beside the gap: try the guided step first
      const nudge = doorAssistNudge(x, y, stepDx, stepDy);
      if (nudge) attempts.unshift(...nudge);
      let moved = false;
      const guided = new Set(nudge || []); // door-assist steps may slide sideways first
      for (const attempt of attempts) {
        const [ax, ay] = attempt;
        if (Math.abs(ax) < 1e-9 && Math.abs(ay) < 1e-9) continue;
        const next = resolveCircleCollisions(x + ax, y + ay);
        if (doesSegmentCrossPartition(x, y, next.x, next.y)) continue;
        if (Math.hypot(next.x - x, next.y - y) < 1e-7) continue;
        // Only accept a step that actually moves her the way the player is pushing.
        // (A push-back from a corner counts as "moved" but leaves her jittering in place.)
        if (!guided.has(attempt) && (next.x - x) * stepDx + (next.y - y) * stepDy < 0.05 * (stepDx * stepDx + stepDy * stepDy)) continue;
        x = next.x;
        y = next.y;
        moved = true;
        break;
      }
      if (!moved) break;
    }
    return { x, y };
  }

  function isPositionFree(x, y) {
    const resolved = resolveCircleCollisions(x, y);
    return Math.hypot(resolved.x - x, resolved.y - y) < 0.015;
  }

  function findNearestFreeSpotOutside(footprintId, refX, refY) {
    const box = COLLISION.footprints.find((f) => f.id === footprintId);
    if (!box) return { x: refX, y: refY };

    const margin = COLLISION.charRadius + 0.14;
    const candidates = [];
    const step = 0.25;

    for (let gx = box.x1 - margin; gx <= box.x2 + margin + 1e-4; gx += step) {
      candidates.push({ x: gx, y: box.y1 - margin });
      candidates.push({ x: gx, y: box.y2 + margin });
    }
    for (let gy = box.y1; gy <= box.y2 + 1e-4; gy += step) {
      candidates.push({ x: box.x1 - margin, y: gy });
      candidates.push({ x: box.x2 + margin, y: gy });
    }

    candidates.sort((a, b) => Math.hypot(a.x - refX, a.y - refY) - Math.hypot(b.x - refX, b.y - refY));

    for (const c of candidates) {
      if (isPositionFree(c.x, c.y) && !doesSegmentCrossPartition(refX, refY, c.x, c.y)) {
        return c;
      }
    }

    return resolveCircleCollisions(refX, refY);
  }

  // Nearest interaction point within its radius (and not behind a partition wall)
  function interactionAt(x, y) {
    let best = null;
    let bestDist = Infinity;
    for (const p of INTERACTION_POINTS) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d <= p.radius && d < bestDist && !doesSegmentCrossPartition(x, y, p.x, p.y)) {
        best = p;
        bestDist = d;
      }
    }
    return best;
  }

  // Which rug (if any) is under the grid point — used for the I3 fall trigger
  function rugAt(x, y) {
    for (const [key, r] of Object.entries(RUG_AREAS)) {
      if (x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2) return key;
    }
    return null;
  }

  // ========================================================================
  // 9. DEBUG OVERLAY BUILDER (Toggled with D key)
  // ========================================================================

  function debugLabel(x, y, text, fill = '#ffffff') {
    return createSvgEl(
      'text',
      {
        x,
        y,
        'text-anchor': 'middle',
        'font-family': 'monospace',
        'font-size': 10,
        'font-weight': 700,
        fill,
        stroke: '#18162b',
        'stroke-width': 2.5,
        'paint-order': 'stroke',
      },
      text
    );
  }

  function buildDebugLayer() {
    const layer = createSvgEl('g', { id: 'debug-layer', class: 'hidden' });

    for (let i = 0; i <= 12; i++) {
      const a = gridToScreen(i, 0);
      const b = gridToScreen(i, i <= 6 ? 15 : 12);
      layer.appendChild(createSvgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: 'rgba(255,255,255,0.16)', 'stroke-width': 1 }));
      const c = gridToScreen(0, i);
      const d = gridToScreen(12, i);
      layer.appendChild(createSvgEl('line', { x1: c.x, y1: c.y, x2: d.x, y2: d.y, stroke: 'rgba(255,255,255,0.16)', 'stroke-width': 1 }));
    }
    for (let y = 13; y <= 15; y++) {
      const c = gridToScreen(0, y);
      const d = gridToScreen(6, y);
      layer.appendChild(createSvgEl('line', { x1: c.x, y1: c.y, x2: d.x, y2: d.y, stroke: 'rgba(255,255,255,0.16)', 'stroke-width': 1 }));
    }

    // Rug areas (I3 fall trigger zones)
    for (const r of Object.values(RUG_AREAS)) {
      layer.appendChild(
        createSvgEl('polygon', {
          points: isoPolyPoints(r.x1, r.y1, r.x2, r.y2),
          fill: 'rgba(255, 170, 60, 0.16)',
          stroke: '#ffaa3c',
          'stroke-width': 2,
          'stroke-dasharray': '3 3',
        })
      );
      const c = gridToScreen((r.x1 + r.x2) / 2, (r.y1 + r.y2) / 2);
      layer.appendChild(debugLabel(c.x, c.y + 14, r.id, '#ffd28a'));
    }

    for (const seg of COLLISION.outerWalls) {
      const a = gridToScreen(seg.x1, seg.y1);
      const b = gridToScreen(seg.x2, seg.y2);
      layer.appendChild(createSvgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#3fe0ff', 'stroke-width': 3, 'stroke-dasharray': '6 4' }));
    }

    const hw = COLLISION.wallThickness / 2;
    for (const w of COLLISION.partitionWalls) {
      const isHoriz = Math.abs(w.y2 - w.y1) < Math.abs(w.x2 - w.x1);
      const x1 = isHoriz ? w.x1 : w.x1 - hw;
      const x2 = isHoriz ? w.x2 : w.x2 + hw;
      const y1 = isHoriz ? w.y1 - hw : w.y1;
      const y2 = isHoriz ? w.y2 + hw : w.y2;
      layer.appendChild(
        createSvgEl('polygon', {
          points: isoPolyPoints(x1, y1, x2, y2),
          fill: 'rgba(255, 110, 64, 0.38)',
          stroke: '#ff6e40',
          'stroke-width': 2,
        })
      );
    }

    for (const f of COLLISION.footprints) {
      if (f.interactive) {
        layer.appendChild(
          createSvgEl('polygon', {
            points: isoPolyPoints(
              f.x1 - INTERACTION_EXPAND,
              f.y1 - INTERACTION_EXPAND,
              f.x2 + INTERACTION_EXPAND,
              f.y2 + INTERACTION_EXPAND
            ),
            fill: 'rgba(89, 240, 194, 0.14)',
            stroke: '#59f0c2',
            'stroke-width': 2,
            'stroke-dasharray': '7 5',
          })
        );
      }

      layer.appendChild(
        createSvgEl('polygon', {
          points: isoPolyPoints(f.x1, f.y1, f.x2, f.y2),
          fill: f.blocker ? 'rgba(170, 120, 255, 0.22)' : 'rgba(255, 68, 138, 0.25)',
          stroke: f.blocker ? '#aa78ff' : '#ff448a',
          'stroke-width': 2,
          'stroke-dasharray': f.blocker ? '4 3' : 'none',
        })
      );

      for (const p of f.depthParts || []) {
        layer.appendChild(createSvgEl('polygon', { points: isoPolyPoints(p.x1, p.y1, p.x2, p.y2), fill: 'none', stroke: '#ff448a', 'stroke-width': 2 }));
      }
      const center = gridToScreen((f.x1 + f.x2) / 2, (f.y1 + f.y2) / 2);
      layer.appendChild(debugLabel(center.x, center.y + 4, f.id));
    }

    // Depth-only footprints (low walls, door frames, pergola)
    for (const f of DEPTH_FOOTPRINTS) {
      layer.appendChild(
        createSvgEl('polygon', {
          points: isoPolyPoints(f.x1, f.y1, f.x2, f.y2),
          fill: 'rgba(255, 200, 60, 0.35)',
          stroke: '#ffc83c',
          'stroke-width': 1.5,
        })
      );
    }

    // Interaction points (where grandma stands to use something)
    for (const p of INTERACTION_POINTS) {
      layer.appendChild(
        createSvgEl('polygon', {
          points: isoCirclePoints(p.x, p.y, p.radius),
          fill: 'rgba(120, 200, 255, 0.12)',
          stroke: '#78c8ff',
          'stroke-width': 1.6,
          'stroke-dasharray': '5 3',
        })
      );
      const c = gridToScreen(p.x, p.y);
      layer.appendChild(createSvgEl('circle', { cx: c.x, cy: c.y, r: 3.2, fill: '#78c8ff', stroke: '#18162b', 'stroke-width': 1 }));
      layer.appendChild(debugLabel(c.x, c.y - 7, `E:${p.id}`, '#bfe6ff'));
    }

    // Pose spots and prop anchors
    for (const [name, s] of Object.entries(POSE_SPOTS)) {
      const c = gridToScreen(s.x, s.y);
      layer.appendChild(createSvgEl('rect', { x: c.x - 3, y: c.y - 3, width: 6, height: 6, fill: '#ffe85c', stroke: '#18162b', 'stroke-width': 1 }));
      layer.appendChild(debugLabel(c.x, c.y + 15, `pose:${name}`, '#fff3a6'));
    }
    for (const def of PROP_DEFS) {
      const c = gridToScreen(def.at.x, def.at.y);
      layer.appendChild(createSvgEl('path', { d: `M${c.x - 5},${c.y} h10 M${c.x},${c.y - 5} v10`, stroke: '#9bff7a', 'stroke-width': 2 }));
    }

    const charCircle = createSvgEl('polygon', {
      id: 'debug-char-circle',
      fill: 'rgba(255, 232, 92, 0.28)',
      stroke: '#ffe85c',
      'stroke-width': 2.2,
    });
    const charDot = createSvgEl('circle', {
      id: 'debug-char-dot',
      r: 3.5,
      fill: '#ffe85c',
      stroke: '#18162b',
      'stroke-width': 1.2,
    });

    layer.appendChild(charCircle);
    layer.appendChild(charDot);
    return layer;
  }

  function updateDebugCharacter(x, y) {
    const poly = document.getElementById('debug-char-circle');
    const dot = document.getElementById('debug-char-dot');
    const coordsLabel = document.getElementById('debug-coords');
    if (!poly || !dot) return;

    poly.setAttribute('points', isoCirclePoints(x, y, COLLISION.charRadius));

    const feet = gridToScreen(x, y);
    dot.setAttribute('cx', feet.x.toFixed(1));
    dot.setAttribute('cy', feet.y.toFixed(1));

    if (coordsLabel) {
      const near = interactionAt(x, y);
      const rug = rugAt(x, y);
      coordsLabel.textContent =
        `x: ${x.toFixed(2)}, y: ${y.toFixed(2)}` +
        (near ? ` · E: ${near.id}` : '') +
        (rug ? ` · rug: ${rug}` : '');
    }
  }

  // ========================================================================
  // 10. MAIN GAME CONTROLLER
  // ========================================================================

  const SKY_PHASES = [
    { id: 'day', label: 'Daytime', icon: '☀️', className: 'time-day', durationMs: PHASE_DURATIONS_MS.day },
    { id: 'sunset', label: 'Sunset', icon: '🌇', className: 'time-sunset', durationMs: PHASE_DURATIONS_MS.sunset },
    { id: 'night', label: 'Night', icon: '🌙', className: 'time-night', durationMs: PHASE_DURATIONS_MS.night },
  ];

  function phaseStartMs(index) {
    let acc = 0;
    for (let i = 0; i < index; i++) acc += SKY_PHASES[i].durationMs;
    return acc;
  }

  function skyIndexAt(dayMs) {
    let acc = 0;
    for (let i = 0; i < SKY_PHASES.length; i++) {
      acc += SKY_PHASES[i].durationMs;
      if (dayMs < acc) return i;
    }
    return SKY_PHASES.length - 1;
  }

  // ========================================================================
  // 10b. SESSION STORAGE HELPERS (localStorage, fail-safe)
  // ========================================================================

  function loadSessions() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function saveSessions(arr) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(arr.slice(-MAX_STORED_SESSIONS)));
      return true;
    } catch (err) {
      console.warn('[Session] Could not save to localStorage:', err);
      return false;
    }
  }

  function readLastPlayer() {
    try {
      return localStorage.getItem(LAST_PLAYER_KEY) || '';
    } catch {
      return '';
    }
  }

  function writeLastPlayer(name) {
    try {
      localStorage.setItem(LAST_PLAYER_KEY, name);
    } catch {
      /* ignore */
    }
  }

  function formatDuration(ms) {
    const totalSec = Math.round((ms || 0) / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
  }

  function formatClock(ms) {
    const totalSec = Math.floor((ms || 0) / 1000);
    return `${String(Math.floor(totalSec / 60)).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
  }

  // Room lookup in grid space (matches the apartment layout used by the collision map)
  function roomAt(x, y) {
    if (y >= 12) return 'Balcony';
    if (y < 4.5 && x < 6) return 'Bathroom';
    if (y >= 4.5 && y < 6.5 && x < 7) return 'Hallway';
    if (x >= 6 && y < 6.5) return 'Kitchen';
    if (x >= 6 && x < 7.25 && y < 8.7) return 'Hallway';
    if (x < 6.5) return 'Living Room';
    return 'Bedroom';
  }

  const SLEEP_ROOM = { sofa: 'Living Room', bed: 'Bedroom' };

  // Devices: turns any config object into the full, validated shape
  function normalizeDevices(cfg) {
    const out = {};
    for (const t of DEVICE_TYPES) {
      if (t.alwaysOn) {
        out[t.id] = true;
        continue;
      }
      const v = cfg ? cfg[t.id] : undefined;
      if (t.perRoom) {
        const allowed = DEVICE_ROOMS[t.id];
        out[t.id] = Array.isArray(v) ? allowed.filter((r) => v.includes(r)) : [];
      } else {
        out[t.id] = Boolean(v);
      }
    }
    return out;
  }

  function isDeviceTypeOn(devices, typeId) {
    const v = devices[typeId];
    return Array.isArray(v) ? v.length > 0 : Boolean(v);
  }

  // The L-shaped counter in 05-bathroom-kitchen.svg is one group with one top polygon.
  // An L can't be depth-sorted as one box, so split it into the back arm and the right arm.
  function splitKitchenCounter(depthLayer) {
    const counter = depthLayer.querySelector('#kitchen-counter');
    if (!counter || depthLayer.querySelector('#kitchen-counter-right')) return;
    const kids = Array.from(counter.children);
    const top = kids.find((c) => c.tagName.toLowerCase() === 'polygon' && (c.getAttribute('points') || '').trim().split(/\s+/).length === 6);
    if (kids.length !== 8 || !top || kids.indexOf(top) !== 3) {
      console.warn('[Depth] kitchen-counter has an unexpected shape; not split.');
      return;
    }
    const fill = top.getAttribute('fill') || '#f7f6fb';
    const stroke = top.getAttribute('stroke') || '#2A2547';
    const fillOnly = (pts) => createSvgEl('polygon', { points: pts, fill, stroke: 'none' });
    const outline = (pts) => createSvgEl('polyline', { points: pts, fill: 'none', stroke, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    const right = createSvgEl('g', { id: 'kitchen-counter-right', 'data-footprint': 'kitchen-counter-right' });
    // right-arm faces, right-arm top (no stroke on the edge shared with the back arm), seam, sink, tap
    right.append(kids[1], kids[2], fillOnly('1098,483 1130,499 930,599 898,583 1066,499'),
      outline('1066,499 898,583 930,599 1130,499 1098,483'), kids[4], kids[5], kids[6], kids[7]);
    top.remove();
    counter.append(fillOnly('978,423 1098,483 1066,499 946,439'), outline('1098,483 978,423 946,439 1066,499'));
    counter.setAttribute('data-footprint', 'kitchen-counter');
    counter.after(right);
  }

  // #bistro-set holds the table (4 elements) and the stool (6 polygons): give the stool its own group
  function splitBistroSet(depthLayer) {
    const set = depthLayer.querySelector('#bistro-set');
    if (!set || set.children.length < 5) return;
    const stool = createSvgEl('g', { id: 'bistro-stool', 'data-footprint': 'balcony-stool' });
    Array.from(set.children).slice(4).forEach((c) => stool.appendChild(c));
    set.setAttribute('data-footprint', 'balcony-table');
    set.after(stool);
  }

  async function initGame() {
    const loadingScreen = document.getElementById('loading-screen');
    const loadingBarFill = document.getElementById('loading-bar-fill');
    const loadingStatus = document.getElementById('loading-status');
    const loadingErrors = document.getElementById('loading-errors');
    const loadingErrorList = document.getElementById('loading-error-list');
    const continueBtn = document.getElementById('continue-placeholder-btn');
    const placeholderToast = document.getElementById('placeholder-toast');
    const dismissToastBtn = document.getElementById('dismiss-toast-btn');

    const masterSvg = document.getElementById('master-svg');
    const floatingPrompt = document.getElementById('floating-prompt');
    const skyHudIcon = document.getElementById('sky-hud-icon');
    const skyHudLabel = document.getElementById('sky-hud-label');
    const skyProgressFill = document.getElementById('sky-progress-fill');
    const skyHudDay = document.getElementById('sky-hud-day');
    const debugHud = document.getElementById('debug-hud');
    const touchActionBtn = document.getElementById('touch-action-btn');

    // Small stylesheet for the v4 UI (ticked tasks, HUD clock, extra touch buttons)
    if (!document.getElementById('grandma-v5-styles')) {
      const style = document.createElement('style');
      style.id = 'grandma-v5-styles';
      style.textContent = `
        /* ---------- Right panel (Alerts + Tasks): body text at least 18 px ---------- */
        /* The panel sits in its own column to the right of the house (never over it); see style.css */
        #side-panel { position: fixed !important; top: var(--qc-gap) !important; right: var(--qc-side) !important; bottom: var(--qc-gap) !important;
          width: var(--qc-panel-w) !important; min-width: 0 !important; max-width: none !important;
          max-height: calc(100vh - 28px) !important; overflow-y: auto !important; overflow-x: hidden !important; box-sizing: border-box !important; }
        #side-panel, #side-panel * { text-overflow: clip !important; word-break: normal; overflow-wrap: break-word; }
        #side-panel ul, #side-panel ol, #tasks-list, #alerts-list { max-height: none !important; overflow: visible !important; height: auto !important; }
        #tasks-list, #alerts-list { padding-left: 0 !important; margin-left: 0 !important; list-style: none !important; }
        #side-panel .panel-item { overflow: visible !important; height: auto !important; max-height: none !important; font-size: 18px !important; line-height: 1.3 !important; }
        #side-panel .panel-section-title { font-size: 20px !important; }
        #side-panel .panel-count { font-size: 16px !important; min-width: 28px; height: auto !important; padding: 2px 8px !important; }
        #side-panel .panel-empty { font-size: 18px !important; color: #4a4560 !important; }
        #side-panel .task-label { flex: 1 1 auto; min-width: 0; }
        #side-panel .panel-alerts { flex: 0 0 auto !important; max-height: 32%; overflow-y: auto; }
        #side-panel .panel-tasks { flex: 1 1 auto !important; overflow-y: auto; }
        #side-panel .panel-alerts .panel-item { padding: 4px 8px !important; }
        /* ---------- Tasks ---------- */
        .panel-item.task-item { display: flex !important; gap: 6px !important; align-items: center; font: 700 18px/1.2 system-ui, sans-serif !important;
          padding: 3px 8px !important; margin: 2px 0 !important; border-radius: 10px !important; background: #fffbe6 !important;
          color: #1d1a33 !important; border: 2px solid #e8d98f !important; box-shadow: 0 1px 4px rgba(0,0,0,.10);
          transition: background .3s, opacity .3s; }
        .panel-item.task-item .task-check { width: 1em; flex: none; text-align: center; font-weight: 900; color: #6a4a00; }
        .panel-item.task-item .task-time { flex: none; white-space: nowrap !important; font-variant-numeric: tabular-nums; font-weight: 800; color: #4a3f10; }
        .panel-item.task-item .task-label { font-weight: 700; }
        .panel-item.task-item .task-late { display: none; flex: none; white-space: nowrap; font: 800 16px/1 system-ui, sans-serif; color: #fff;
          background: #b3261e; border-radius: 999px; padding: 3px 7px; }
        .panel-item.task-item.late .task-late, .panel-item.task-item.overdue:not(.done):not(.missed) .task-late { display: inline-block; }
        .panel-item.task-item .task-missed { display: none; flex: none; margin-left: auto; white-space: nowrap; font: 800 16px/1 system-ui, sans-serif; color: #fff;
          background: #5d5875; border-radius: 999px; padding: 3px 7px; }
        .panel-item.task-item.missed { background: #ecebf1 !important; border-color: #8e89a6 !important; color: #4a4560 !important; }
        .panel-item.task-item.missed .task-label { text-decoration: line-through; }
        .panel-item.task-item.missed .task-check { color: #5d5875; }
        .panel-item.task-item.missed .task-missed { display: inline-block; }
        .panel-item.task-item.next { background: #ffe033 !important; border-color: #b85c00 !important; }
        .panel-item.task-item.in-progress { background: #ffc46b !important; border-color: #b85c00 !important; }
        .panel-item.task-item.done { background: #ddf5e5 !important; border-color: #2f9a5b !important; }
        .panel-item.task-item.done .task-label { text-decoration: line-through; }
        .panel-item.task-item.done .task-check { color: #1b6b3a; }
        #qc-next-task { margin: 4px 0 8px; padding: 6px 10px; border-radius: 10px; background: #fff176;
          color: #1d1a33; font: 800 18px/1.25 system-ui, sans-serif; border: 2px solid #b85c00; }
        #qc-next-task small { display: block; font-size: 16px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #5a3a00; }
        #qc-next-task .qc-next-line { display: flex; gap: 8px; justify-content: space-between; align-items: baseline; }
        #qc-next-task .qc-next-time { white-space: nowrap; font-variant-numeric: tabular-nums; }
        #touch-extra-btns { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; margin-top: 6px; }
        body:not(.is-touch) #touch-extra-btns { display: none; }
        .touch-key-btn { min-width: 44px; min-height: 44px; border-radius: 10px; border: 2px solid #2A2547;
          background: #fff; color: #2A2547; font: 800 18px sans-serif; touch-action: manipulation; }
        .touch-key-btn:active { transform: scale(.94); }
        .touch-key-btn.touch-key-p { background: #ffdddd; }

        /* ---------- House UI: subtitles, prompts (gentle), alarm (loud), cards ---------- */
        .qc-hidden { display: none !important; }
        #qc-alert-stack { position: fixed; left: var(--qc-house-cx); bottom: 74px; transform: translateX(-50%); z-index: 9000; display: flex;
          flex-direction: column; gap: 8px; align-items: center; pointer-events: none; width: max-content; max-width: min(60vw, 760px); }
        .qc-alert { pointer-events: auto; background: #fff; color: #1d1a33; border-radius: 14px; padding: 10px 16px;
          font: 700 24px/1.3 system-ui, sans-serif; box-shadow: 0 6px 20px rgba(0,0,0,.28); border-left: 10px solid #3d8fd6;
          display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; animation: qc-pop .35s ease-out; }
        .qc-alert.qc-sub { background: #1c1934; color: #fff; border-left-color: #b9b3e0; }
        .qc-alert.qc-sev-LOW { border-left-color: #3d8fd6; } .qc-alert.qc-sev-MEDIUM { border-left-color: #d28b00; }
        .qc-alert.qc-sev-HIGH { border-left-color: #c62828; } .qc-alert.qc-sev-INFO { border-left-color: #2f9a5b; }
        .qc-tag { font: 900 18px/1 system-ui, sans-serif; letter-spacing: .08em; padding: 6px 10px; border-radius: 999px; color: #1d1a33; border: 2px solid #1d1a33; }
        .qc-sev-LOW .qc-tag { background: #cfe8ff; } .qc-sev-MEDIUM .qc-tag { background: #ffe0a3; }
        .qc-sev-HIGH .qc-tag { background: #ffc2bb; } .qc-sev-INFO .qc-tag { background: #c9f2d8; }
        .qc-replies { display: flex; gap: 8px; flex-wrap: wrap; width: 100%; justify-content: center; }
        .qc-replies button { min-width: 44px; min-height: 48px; border: 2px solid #2A2547; background: #fff; color: #1d1a33; border-radius: 12px;
          padding: 6px 14px; font: 800 20px system-ui, sans-serif; cursor: pointer; display: inline-flex; gap: 8px; align-items: center; }
        .qc-replies button .qc-key { display: inline-grid; place-items: center; min-width: 32px; height: 32px; border-radius: 8px;
          background: #2A2547; color: #fff; font: 900 20px ui-monospace, monospace; }
        .qc-bump { animation: qc-pop .4s ease-out; }
        @keyframes qc-pop { 0% { transform: scale(.92); opacity: .4; } 100% { transform: scale(1); opacity: 1; } }
        /* Loud alarm: full-screen red pop-up over a semi-transparent overlay (she can still walk behind it).
           Flashing is 1 per 0.9 s — never faster than 3 flashes per second. */
        #qc-alarm { position: fixed; inset: 0; z-index: 9500; display: flex; flex-direction: column; gap: 12px; align-items: center;
          justify-content: center; pointer-events: none; animation: qc-flash .9s steps(2) infinite; }
        @keyframes qc-flash { 0% { background: rgba(215,0,0,.45); } 100% { background: rgba(120,0,0,.25); } }
        .qc-alarm-box { pointer-events: auto; background: #b71c1c; color: #fff; border: 6px solid #fff; border-radius: 18px;
          padding: 18px 28px; text-align: center; max-width: min(90vw, 680px); box-shadow: 0 0 60px rgba(255,0,0,.85); }
        .qc-alarm-head { font: 900 24px/1 system-ui, sans-serif; letter-spacing: .2em; }
        .qc-alarm-box h2 { font: 900 44px/1.1 system-ui, sans-serif; margin: 10px 0 12px; letter-spacing: .03em; }
        .qc-alarm-sub { font: 800 26px/1.25 system-ui, sans-serif; margin: -2px 0 14px; }
        .qc-alarm-box .qc-replies button { font-size: 22px; }
        #qc-help-counter { margin: 4px 0 8px; padding: 6px 10px; border-radius: 10px; background: #fdecec; color: #7a1010;
          border: 2px solid #d9a3a3; font: 800 18px system-ui, sans-serif; display: block; }
        #qc-card { position: fixed; left: var(--qc-house-cx); top: 45%; transform: translate(-50%, -50%); z-index: 9200; background: #2A2547; color: #fff;
          padding: 22px 30px; border-radius: 18px; font: 700 28px/1.35 system-ui, sans-serif; max-width: min(60vw, 640px);
          text-align: center; box-shadow: 0 10px 30px rgba(0,0,0,.45); border: 3px solid rgba(255,255,255,.35); pointer-events: none; }
        #qc-hint { position: fixed; left: var(--qc-house-cx); top: 9%; transform: translateX(-50%); z-index: 9300; background: #fff3cd; color: #4a3500;
          border: 2px solid #b07800; padding: 10px 18px; border-radius: 12px; font: 800 22px system-ui, sans-serif; pointer-events: none;
          box-shadow: 0 4px 14px rgba(0,0,0,.2); max-width: 60vw; text-align: center; }
        #qc-dim { position: fixed; inset: 0; z-index: 8500; background: rgba(20,18,40,.35); pointer-events: none; opacity: 0; transition: opacity 1.2s; }
        body.qc-collapsed-dim #qc-dim { opacity: 1; }
        #qc-download-logs { position: fixed; left: 12px; bottom: 76px; z-index: 10050; border: 2px solid #2A2547; background: #fff; color: #1d1a33;
          border-radius: 10px; padding: 6px 12px; font: 800 16px system-ui, sans-serif; cursor: pointer; opacity: .9; }
        body:not(.qc-playing) #qc-download-logs { bottom: 12px; }

        /* ---------- Full-screen study screens ---------- */
        #qc-screen { position: fixed; inset: 0; z-index: 10000; background: rgba(20,18,40,.92); display: flex; align-items: flex-start;
          justify-content: center; overflow: auto; padding: 28px 12px; }
        .qc-panel { background: #fff; color: #1d1a33; border-radius: 18px; padding: 24px 28px; max-width: 920px; width: 100%;
          font: 18px/1.45 system-ui, sans-serif; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
        .qc-panel h2 { margin: 0 0 8px; font-size: 30px; } .qc-panel h3 { margin: 18px 0 6px; font-size: 22px; border-bottom: 2px solid #eee; padding-bottom: 4px; }
        .qc-panel h4 { margin: 14px 0 6px; font-size: 20px; }
        .qc-note, .qc-small { font-size: 18px; color: #4a4560; }
        .qc-q { margin: 14px 0; } .qc-q-text { font-weight: 700; margin-bottom: 6px; }
        .qc-opts { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
        .qc-opts button { min-width: 48px; min-height: 48px; border: 2px solid #2A2547; background: #fff; color: #1d1a33; border-radius: 10px;
          font: 700 18px system-ui, sans-serif; cursor: pointer; padding: 4px 14px; }
        .qc-opts button.sel { background: #2A2547; color: #fff; }
        .qc-scale-label { font-size: 18px; color: #4a4560; margin: 0 4px; }
        .qc-btn { margin-top: 20px; background: #1b6b3a; color: #fff; border: none; border-radius: 12px; padding: 12px 26px; min-height: 48px;
          font: 800 20px system-ui, sans-serif; cursor: pointer; }
        .qc-btn:disabled { background: #8c8c8c; cursor: not-allowed; }
        .qc-btn-secondary { background: #2A2547; }
        .qc-content-note { background: #fff4e5; border: 2px solid #b06a00; border-radius: 12px; padding: 12px 16px; margin: 12px 0; }
        .qc-consent { display: flex; gap: 10px; align-items: center; margin: 10px 0; font-weight: 700; }
        .qc-consent input { width: 26px; height: 26px; }
        .qc-day-end { background: #2A2547; color: #fff; border-radius: 12px; padding: 12px 16px; margin: 0 0 12px; font-size: 22px; }
        .qc-day-end .qc-missed-names { margin-top: 6px; font-size: 18px; font-weight: 600; color: #f1edff; }
        /* ---------- Tutorial (before consent) ---------- */
        .qc-panel.qc-tut { max-width: 1040px; }
        .qc-tut-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
        .qc-tut-kicker { font: 800 16px/1 system-ui, sans-serif; letter-spacing: .08em; text-transform: uppercase; color: #5b4fa8;
          background: #efebff; border-radius: 999px; padding: 6px 12px; }
        .qc-tut-dots { display: flex; gap: 6px; }
        .qc-tut-dot { width: 12px; height: 12px; border-radius: 50%; background: #ddd8ef; border: 2px solid #2A2547; }
        .qc-tut-dot.seen { background: #a993e6; } .qc-tut-dot.on { background: #2A2547; transform: scale(1.2); }
        .qc-tut-lead { font-size: 20px; font-weight: 600; margin: 4px 0 12px; }
        .qc-tut-text { margin: 6px 0; }
        .qc-tut-note { background: #fff8db; border: 2px solid #e2c55a; border-radius: 12px; padding: 10px 14px; font-weight: 700; margin: 14px 0 0; }
        .qc-tut-section { margin-top: 16px; }
        .qc-tut-icon { display: inline-grid; place-items: center; flex: none; }
        .qc-tut-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 10px; }
        .qc-tut-grid.three { grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
        .qc-tut-card { display: flex; gap: 12px; align-items: flex-start; background: #f7f5fd; border: 2px solid #e1dcf3; border-radius: 14px; padding: 12px; }
        .qc-tut-card-title { font-weight: 800; font-size: 18px; }
        .qc-tut-card-text { font-size: 18px; color: #3f3a57; }
        .qc-tut-house { background: linear-gradient(#eaf5ff, #f7f3ea); border: 2px solid #e1dcf3; border-radius: 16px; padding: 10px; }
        .qc-tut-legend { display: flex; flex-wrap: wrap; gap: 6px 16px; justify-content: center; font-size: 17px; color: #3f3a57; }
        .qc-tut-legend b { display: inline-grid; place-items: center; min-width: 28px; height: 24px; border-radius: 999px; border: 2px solid #2A2547;
          background: #fff; font-size: 13px; }
        .qc-tut-flow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: center; }
        .qc-tut-flow-step { display: flex; flex-direction: column; align-items: center; gap: 4px; font-weight: 800; font-size: 17px; text-align: center;
          background: #fff; border: 2px solid #e1dcf3; border-radius: 14px; padding: 10px 12px; min-width: 120px; }
        .qc-tut-arrow { font: 900 24px system-ui, sans-serif; color: #8b80c4; }
        .qc-tut-tasks { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 8px; }
        .qc-tut-task { display: flex; gap: 10px; align-items: center; background: #fffbe6; border: 2px solid #e8d98f; border-radius: 12px; padding: 8px 10px; }
        .qc-tut-task-name { font-weight: 800; font-size: 18px; }
        .qc-tut-task-how { font-size: 17px; color: #4a4560; }
        .qc-tut-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; align-items: start; }
        .qc-tut-taskdemo { display: flex; flex-direction: column; gap: 4px; background: #f4f2fb; border-radius: 14px; padding: 10px; }
        .qc-tut-taskdemo .panel-item.task-item { list-style: none; }
        .qc-tut-badge { margin-left: auto; font: 800 16px/1 system-ui, sans-serif; color: #fff; border-radius: 999px; padding: 3px 7px; }
        .qc-tut-badge.late { background: #b3261e; } .qc-tut-badge.missed { background: #5d5875; }
        .qc-tut-list { margin: 0; padding-left: 22px; } .qc-tut-list li { margin: 4px 0; }
        .qc-tut-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; }
        .qc-tut-step { position: relative; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px;
          background: #f7f5fd; border: 2px solid #e1dcf3; border-radius: 14px; padding: 16px 12px 12px; }
        .qc-tut-step-n { position: absolute; top: -12px; left: 12px; width: 30px; height: 30px; border-radius: 50%; background: #2A2547; color: #fff;
          display: grid; place-items: center; font-weight: 900; }
        .qc-tut-bubble { display: inline-block; background: #fff; border: 2px solid #2A2547; border-radius: 999px; padding: 4px 12px; font-weight: 800; }
        .qc-tut-bubble.ok { background: #ddf5e5; border-color: #2f9a5b; }
        .qc-tut-example { display: flex; flex-direction: column; gap: 8px; }
        .qc-tut-ex-title { font-weight: 800; font-size: 18px; }
        .qc-tut-storycard { background: #2A2547; color: #fff; border-radius: 14px; padding: 18px; font-size: 22px; font-weight: 700; text-align: center; }
        .qc-tut-replies { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
        .qc-tut-reply { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px; background: #f7f5fd;
          border: 2px solid #e1dcf3; border-radius: 14px; padding: 12px; }
        .qc-tut-homes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 12px; }
        .qc-tut-homecard { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 4px; background: #fff4e0;
          border: 2px solid #e8d0a6; border-radius: 14px; padding: 12px; }
        .qc-tut-nav { display: flex; justify-content: space-between; gap: 12px; margin-top: 8px; }
        .qc-tut-nav .qc-btn:disabled { visibility: hidden; }
        .qc-instructions { background: #f3f0ff; border: 2px solid #c8bdf2; border-radius: 12px; padding: 14px 18px; margin: 10px 0; font-size: 20px; }
        .qc-keys-pic { display: flex; flex-wrap: wrap; gap: 14px 22px; align-items: flex-end; justify-content: center; margin: 16px 0 4px;
          padding: 16px; border-radius: 14px; background: #f4f2fb; }
        .qc-key-group { display: flex; flex-direction: column; align-items: center; gap: 6px; }
        .qc-key-caps { display: flex; gap: 4px; }
        .qc-key-caption { font-weight: 700; font-size: 18px; }
        .qc-arrows { display: grid; grid-template-columns: repeat(3, 44px); gap: 4px; }
        .qc-cap, .controls-strip kbd { display: inline-grid; place-items: center; min-width: 44px; height: 44px; padding: 0 8px; border-radius: 8px;
          border: 2px solid #2A2547; border-bottom-width: 5px; background: #fff; color: #1d1a33; font: 900 20px ui-monospace, monospace; }
        .qc-cap.wide { min-width: 150px; } .qc-cap.pendant { background: #ffdddd; }
        .qc-cap-gap { width: 44px; height: 44px; }
        .qc-dev-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0; }
        .qc-toggle { border: 2px solid #2A2547; border-radius: 10px; padding: 6px 10px; min-height: 44px; background: #fff; color: #1d1a33; cursor: pointer;
          font: 700 18px system-ui, sans-serif; display: inline-flex; gap: 8px; align-items: center; }
        .qc-toggle .qc-pts { font-size: 16px; font-weight: 800; color: #4a4560; }
        .qc-toggle.on { background: #1b6b3a; color: #fff; border-color: #1b6b3a; } .qc-toggle.on .qc-pts { color: #e5ffe9; }
        .qc-toggle:disabled { cursor: default; background: #e7e7e7; color: #3b3b3b; border-color: #9a9a9a; } .qc-toggle:disabled .qc-pts { color: #3b3b3b; }
        .qc-meter { height: 26px; background: #eee; border-radius: 12px; overflow: hidden; border: 2px solid #2A2547; margin-top: 6px; }
        .qc-meter-fill { height: 100%; width: 0; background: linear-gradient(90deg, #8fe3ad, #ffc35c, #ff7b6b); transition: width .3s; }
        .qc-meter-text { font: 800 22px system-ui, sans-serif; }
        .qc-meter-note { margin: 6px 0 0; font-weight: 700; }
        .qc-sticky { position: sticky; top: -24px; background: #fff; padding: 8px 0 10px; z-index: 1; border-bottom: 2px solid #eee; }
        .qc-style-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .qc-style-card { border: 3px solid #cfcbe0; border-radius: 14px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
        .qc-style-card.sel { border-color: #1b6b3a; box-shadow: 0 0 0 3px rgba(27,107,58,.25); }
        .qc-style-pick { text-align: left; background: none; border: none; padding: 4px; cursor: pointer; display: grid;
          grid-template-columns: 30px 1fr; gap: 2px 8px; font: 18px/1.35 system-ui, sans-serif; color: #1d1a33; }
        .qc-style-pick strong { font-size: 20px; }
        .qc-style-radio { grid-row: span 2; width: 24px; height: 24px; border-radius: 50%; border: 3px solid #2A2547; margin-top: 2px; }
        .qc-style-card.sel .qc-style-radio { background: radial-gradient(circle, #1b6b3a 0 45%, #fff 50%); }
        .qc-style-text { grid-column: 2; }
        .qc-try { align-self: flex-start; border: 2px solid #2A2547; background: #fff; color: #1d1a33; border-radius: 10px; padding: 6px 12px;
          min-height: 44px; font: 800 18px system-ui, sans-serif; cursor: pointer; }
        .qc-preview-loud { animation: qc-flash-mock .5s steps(2) 4; }
        @keyframes qc-flash-mock { 0% { filter: brightness(1.3); } 100% { filter: brightness(.8); } }
        .qc-preview-gentle { box-shadow: 0 0 0 6px rgba(124,196,255,.8), 0 0 30px 10px rgba(255,195,92,.6) !important; transition: box-shadow .4s; }
        .qc-plan { display: grid; grid-template-columns: 1.1fr 1fr 1.1fr; grid-template-rows: auto auto auto auto; gap: 6px; margin: 10px 0;
          background: #d9d2c4; padding: 6px; border-radius: 12px; }
        .qc-plan-room { background: #fffaf1; border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
        .qc-plan-name { font-weight: 900; font-size: 18px; }
        .qc-plan-btns { display: flex; flex-wrap: wrap; gap: 6px; }
        .qc-plan-note { font-size: 16px; color: #4a4560; align-self: center; }
        .r-bath { grid-column: 1; grid-row: 1; background: #e6f3f8; } .r-kit { grid-column: 2 / 4; grid-row: 1; background: #fbf0df; }
        /* Floor plan: bathroom + kitchen on top, the hall across the middle, living room + bedroom below (no cell overlaps
           another, so every toggle can be clicked) */
        .r-hall { grid-column: 1 / 4; grid-row: 2; background: #f1ebdf; } .r-liv { grid-column: 1; grid-row: 3; background: #f8e7d6; }
        .r-bed { grid-column: 2 / 4; grid-row: 3; background: #eee8f8; }
        .qc-plan-room { min-width: 0; }
        .qc-plan-balcony { grid-column: 1; grid-row: 4; background: repeating-linear-gradient(45deg,#cfe0bf 0 8px,#c3d6b1 8px 16px); border-radius: 8px;
          padding: 6px 8px; font-size: 16px; color: #2f4a1f; font-weight: 700; }
        .qc-whole { display: flex; flex-wrap: wrap; gap: 8px; }
        .qc-homes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 12px 0; }
        .qc-home { border: 2px solid #ddd; border-radius: 12px; padding: 10px; text-align: center; }
        .qc-home-title { font-weight: 800; margin-bottom: 8px; font-size: 20px; }
        .qc-mock { min-height: 110px; border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center;
          gap: 6px; padding: 10px; font-weight: 700; font-size: 18px; }
        .qc-mock.alarm { background: #b71c1c; color: #fff; border: 4px solid #fff; box-shadow: 0 0 0 2px #b71c1c; }
        .qc-mock.alarm b { font-size: 22px; }
        .qc-mock-head { font-weight: 900; letter-spacing: .15em; }
        .qc-mock-keys { font-size: 16px; font-weight: 700; }
        .qc-mock.calm { background: #f2f8ff; border-left: 8px solid #3d8fd6; color: #1d1a33; }
        .qc-mock.calm.sev-MEDIUM { border-left-color: #d28b00; } .qc-mock.calm.sev-HIGH { border-left-color: #c62828; }
        .qc-mock .qc-tag { background: #cfe8ff; font-size: 16px; }
        .qc-mock.calm.sev-MEDIUM .qc-tag { background: #ffe0a3; } .qc-mock.calm.sev-HIGH .qc-tag { background: #ffc2bb; }
        /* Death: the screen fades to grey, then "This day has ended." (calm, respectful) */
        #qc-screen.qc-death { display: flex; align-items: center; justify-content: center; background: #6b6b6b; animation: qc-grey 2s ease-out; }
        @keyframes qc-grey { 0% { background: rgba(107,107,107,0); } 100% { background: rgba(107,107,107,1); } }
        .qc-death-text { color: #fff; font: 700 30px/1.4 system-ui, sans-serif; text-align: center; max-width: 640px; padding: 20px; }
      `;
      document.head.appendChild(style);
    }

    if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
      document.body.classList.add('is-touch');
    }
    window.addEventListener(
      'touchstart',
      () => document.body.classList.add('is-touch'),
      { once: true, passive: true }
    );

    const assets = await loadAllAssets((done, total) => {
      loadingBarFill.style.width = `${Math.round((done / total) * 100)}%`;
      loadingStatus.textContent = `Loaded SVG layers (${done} / ${total})`;
    });

    const loadedAssets = Object.values(assets).filter(Boolean);
    const failedAssets = loadedAssets.filter((a) => a.isPlaceholder);

    const masterDefs = createSvgEl('defs');
    masterSvg.appendChild(masterDefs);

    const skyLayer = createSvgEl('g', { id: 'sky-layer' });
    const skyDayGroup = createSvgEl('g', { id: 'sky-day', class: 'sky-variant' });
    const skySunsetGroup = createSvgEl('g', { id: 'sky-sunset', class: 'sky-variant' });
    const skyNightGroup = createSvgEl('g', { id: 'sky-night', class: 'sky-variant' });
    importVisualChildren(assets.skyDay.svgRoot, masterDefs, skyDayGroup);
    importVisualChildren(assets.skySunset.svgRoot, masterDefs, skySunsetGroup);
    importVisualChildren(assets.skyNight.svgRoot, masterDefs, skyNightGroup);
    skyLayer.append(skyDayGroup, skySunsetGroup, skyNightGroup);
    masterSvg.appendChild(skyLayer);

    // Layer order inside #house-layer:
    // structure (+ wall overlays) -> carpets -> room glow (light cue) -> back-partitions (bedroom only, BELOW grandma)
    // -> depth-layer (furniture + props + grandma) -> front-partitions (ALWAYS ABOVE grandma & bathtub) -> front-layer
    const houseLayer = createSvgEl('g', { id: 'house-layer' });
    const structureLayer = createSvgEl('g', { id: 'structure-layer' });
    const wallOverlayLayer = createSvgEl('g', { id: 'wall-overlay-layer' });
    const carpetsLayer = createSvgEl('g', { id: 'carpets-layer' });
    const rawPartitionsLayer = createSvgEl('g', { id: 'partitions-raw-layer' });
    const backPartitionsLayer = createSvgEl('g', { id: 'back-partitions-layer' });
    const depthLayer = createSvgEl('g', { id: 'depth-layer' });
    const frontPartitionsLayer = createSvgEl('g', { id: 'front-partitions-layer' });
    const frontLayer = createSvgEl('g', { id: 'front-layer' });
    const roomGlow = buildRoomGlowLayer(masterDefs);

    importVisualChildren(assets.structure.svgRoot, masterDefs, structureLayer);
    if (assets.partitions) {
      importVisualChildren(assets.partitions.svgRoot, masterDefs, rawPartitionsLayer);
    }

    // The structure SVG has no floor between the living-room floor (x 6) and the living/bedroom
    // wall (x 7) for y 8–12, which shows as a white gap. Fill it with living-room planks.
    const floorsGroup = structureLayer.querySelector('#floors');
    if (floorsGroup && !floorsGroup.querySelector('.living-floor-fill')) {
      const fill = createSvgEl('g', { class: 'living-floor-fill' });
      fill.appendChild(createSvgEl('polygon', { points: isoPolyPoints(6, 8, 7, 12), fill: '#D9A066', stroke: '#2A2547', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
      for (let y = 8.5; y < 12; y += 0.5) {
        const a = gridToScreen(6, y), b = gridToScreen(6.925, y);
        fill.appendChild(createSvgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#C68A52', 'stroke-width': 1.2, 'stroke-linecap': 'round' }));
      }
      floorsGroup.appendChild(fill);
    }

    // Delete white room title bubbles (#room-labels / .room-pill)
    structureLayer.querySelectorAll('#room-labels, .room-pill').forEach((el) => el.remove());

    // Low walls, wide door frames, pergola and the little corner blocks are depth-sorted
    // like furniture (grandma can be behind or in front of each one).
    const structureDepthPieces = [];
    const roomDivisions = structureLayer.querySelector('#room-divisions');
    if (roomDivisions) {
      Array.from(roomDivisions.children).forEach((g, i) => {
        if (ROOM_DIVISION_IDS[i]) {
          g.id = ROOM_DIVISION_IDS[i];
          g.setAttribute('data-footprint', ROOM_DIVISION_IDS[i]);
        }
        structureDepthPieces.push(g);
      });
      roomDivisions.remove();
    }
    Array.from(structureLayer.querySelectorAll(':scope > .low-division')).forEach((g) => {
      g.id = 'div-living-bedroom'; // the living/bedroom wall sits outside #room-divisions
      g.setAttribute('data-footprint', 'div-living-bedroom');
      structureDepthPieces.push(g);
    });
    const pergolaEl = structureLayer.querySelector('#balcony-pergola-arch');
    if (pergolaEl) {
      pergolaEl.setAttribute('data-footprint', 'pergola');
      structureDepthPieces.push(pergolaEl);
    }
    Array.from(structureLayer.querySelectorAll('.perimeter-block')).forEach((g, i) => {
      g.id = `corner-block-${i + 1}`;
      g.setAttribute('data-footprint', `corner-block-${i + 1}`);
      structureDepthPieces.push(g);
    });

    // Interior partitions: from a separate partitions file if one is configured,
    // otherwise taken out of the structure SVG (outermost matching groups only).
    const hasPartitionsInLayer = Boolean(rawPartitionsLayer.querySelector(PARTITION_SELECTOR));
    const structurePartitions = Array.from(structureLayer.querySelectorAll(PARTITION_SELECTOR)).filter(
      (el) => !(el.parentElement && el.parentElement !== structureLayer && el.parentElement.closest(PARTITION_SELECTOR))
    );
    for (const block of structurePartitions) {
      if (hasPartitionsInLayer) {
        block.remove();
      } else {
        rawPartitionsLayer.appendChild(detachWithAncestorTransforms(block, structureLayer));
      }
    }
    if (!hasPartitionsInLayer && structurePartitions.length === 0 && structureDepthPieces.length === 0) {
      if (USE_PLACEHOLDER_PARTITIONS) {
        const doc = new DOMParser().parseFromString(buildPlaceholderSvgText('partitions', 'placeholder-partitions.svg'), 'image/svg+xml');
        importVisualChildren(doc.documentElement, masterDefs, rawPartitionsLayer);
        console.warn('[Assets] No interior partition walls found; using placeholder partitions.');
      } else {
        console.warn(
          '[Assets] No interior partition walls found in 04-structure-walls-floor.svg ' +
            `(looked for ${PARTITION_SELECTOR}) and no partitions file set. Walls stay in the structure layer, ` +
            'so grandma is drawn in front of them. Give the wall group an id like "interior-partitions", ' +
            'or set OPTIONAL_ASSET_FILES.partitions.'
        );
      }
    }

    // Move front-walls and balcony-railing to frontLayer (the pergola is depth-sorted instead)
    for (const id of ['front-walls', 'balcony-railing']) {
      const fromPartitions = rawPartitionsLayer.querySelector(`#${id}`);
      const fromStructure = structureLayer.querySelector(`#${id}`);
      const found = fromPartitions || fromStructure;
      if (found) {
        frontLayer.appendChild(found);
      }
    }

    // The LEFT balcony railing (x = 0 side) is behind grandma; only front + right stay on top
    const railing = frontLayer.querySelector('#balcony-railing');
    if (railing) {
      const railingBack = createSvgEl('g', { id: 'balcony-railing-left' });
      for (const el of Array.from(railing.children)) {
        if (el.tagName.toLowerCase() !== 'line') continue;
        const x1 = +el.getAttribute('x1'), y1 = +el.getAttribute('y1');
        const x2 = +el.getAttribute('x2'), y2 = +el.getAttribute('y2');
        // floor point of the post / rail (top rails are 40px above the floor)
        const fx = x1 === x2 ? x1 : (x1 + x2) / 2;
        const fy = x1 === x2 ? Math.max(y1, y2) : (y1 + y2) / 2 + 40;
        const g = screenToGrid(fx, fy);
        if (Math.abs(g.x) < 0.1 && g.y < 14.95) railingBack.appendChild(el);
      }
      structureLayer.appendChild(railingBack);
    }

    extractFurnitureGroups(assets.furniture1.svgRoot, masterDefs, depthLayer, carpetsLayer, 'furniture1');
    extractFurnitureGroups(assets.furniture2.svgRoot, masterDefs, depthLayer, carpetsLayer, 'furniture2');
    extractFurnitureGroups(assets.furniture3.svgRoot, masterDefs, depthLayer, carpetsLayer, 'furniture3');
    for (const piece of structureDepthPieces) depthLayer.appendChild(piece);
    splitKitchenCounter(depthLayer);
    splitBistroSet(depthLayer);

    // ----------------------------------------------------------------------
    // Rugs (carpets layer). The rug SVGs show the FOLDED rug (trip hazard). Some are whole-scene
    // drawings that also contain furniture (e.g. a bed): that would draw duplicate furniture, so
    // only the rug parts are kept. Rugs stay hidden until she trips on one (I3).
    // ----------------------------------------------------------------------
    const RUG_PART_RE = /rug|carpet|(^|[-_\s])(door)?mat($|[-_\s])/i;
    const labelOf = (el) => `${el.id || ''} ${(el.getAttribute('class') || '').replace(/\b\w+__/g, '')}`;
    function stripNonRugParts(group, key) {
      const inner = group.querySelector('.asset-inner') || group;
      const all = Array.from(inner.querySelectorAll('*'));
      // 1. anything named like furniture (bed, wardrobe, sofa, table …) is never part of a rug
      let removed = 0;
      for (const el of all) {
        if (!el.isConnected || !el.id && !el.getAttribute('class')) continue;
        const label = labelOf(el);
        if (RUG_PART_RE.test(label)) continue;
        if (FOOTPRINT_MATCHERS.some((m) => m.re.test(label) && !(m.not && m.not.test(label))) || /furniture|pillow|headboard|mattress/i.test(label)) {
          el.remove();
          removed++;
        }
      }
      // 2. if the drawing names its rug parts, keep only those (and their ancestors)
      const rugParts = Array.from(inner.querySelectorAll('*')).filter((el) => RUG_PART_RE.test(labelOf(el)));
      if (rugParts.length) {
        const keepAncestors = new Set();
        for (const r of rugParts) for (let n = r.parentElement; n && n !== inner; n = n.parentElement) keepAncestors.add(n);
        const prune = (node) => {
          for (const c of Array.from(node.children)) {
            const tag = c.tagName.toLowerCase();
            if (tag === 'defs' || tag === 'style' || rugParts.includes(c)) continue;
            if (keepAncestors.has(c)) prune(c);
            else {
              c.remove();
              removed++;
            }
          }
        };
        prune(inner);
      }
      if (removed) console.info(`[Rugs] ${key}: removed ${removed} non-rug element(s) from the rug art`);
    }
    const rugNodes = {}; // key -> { g, mode, area }
    const importedOnce = new Set();
    for (const [key, area] of Object.entries(RUG_AREAS)) {
      const asset = assets[area.asset];
      if (!asset) continue;
      const center = { x: (area.x1 + area.x2) / 2, y: (area.y1 + area.y2) / 2 };
      const { g, mode } = buildAssetGroup(asset, importedOnce.has(area.asset) ? null : masterDefs, {
        id: area.id,
        className: 'rug',
        at: center,
        width: isoRectScreenWidth(area.x1, area.y1, area.x2, area.y2),
        anchor: 'center',
        offsetY: 0,
      });
      importedOnce.add(area.asset);
      stripNonRugParts(g, key); // hidden right after the rugs are measured (hideAllRugs below)
      carpetsLayer.appendChild(g);
      rugNodes[key] = { g, mode, area };
    }

    // ----------------------------------------------------------------------
    // Props and state overlays
    // ----------------------------------------------------------------------
    const overlayNodes = {}; // name -> { el, def, mode }
    const propDefByEl = new Map();
    for (const def of PROP_DEFS) {
      const asset = assets[def.key];
      if (!asset) continue;
      const { g, mode } = buildAssetGroup(asset, importedOnce.has(def.key) ? null : masterDefs, {
        id: `prop-${def.name}`,
        className: 'state-overlay',
        at: def.at,
        width: def.width,
        anchor: def.anchor,
        offsetY: def.offsetY,
      });
      importedOnce.add(def.key);
      g.setAttribute('data-overlay', def.name);
      if (def.layer === 'wall') {
        wallOverlayLayer.appendChild(g);
      } else {
        depthLayer.appendChild(g);
        propDefByEl.set(g, def);
      }
      overlayNodes[def.name] = { el: g, def, mode };
    }
    console.log(
      '[Overlays] Placement mode:',
      Object.fromEntries(Object.entries(overlayNodes).map(([n, o]) => [n, o.mode]))
    );

    // Pre-load every character pose SVG inside #grandma-character (zero flicker)
    const characterGroup = createSvgEl('g', { id: 'grandma-character' });
    const characterPoseWrap = createSvgEl('g', { id: 'grandma-pose-wrap' });
    const characterBreatheWrap = createSvgEl('g', { id: 'grandma-breathe-wrap', class: 'breathe-target' });
    characterPoseWrap.appendChild(characterBreatheWrap);
    characterGroup.appendChild(characterPoseWrap);
    depthLayer.appendChild(characterGroup);

    if (!assets.grandmaSittingHurt) {
      console.info('[Assets] grandma-sitting-hurt not found; the "sitting-hurt" pose uses 11-grandma-dizzy-floor.svg.');
    }

    const poseMap = {
      standing: assets.grandmaStanding,
      'walk-1': assets.grandmaWalk1,
      'walk-2': assets.grandmaWalk2,
      sleeping: assets.grandmaSleeping,
      fallen: assets.grandmaFallen,
      'sitting-sofa': assets.grandmaSittingSofa,
      'table-kitchen': assets.grandmaTableKitchen,
      'dizzy-floor': assets.grandmaDizzyFloor,
      phone: assets.grandmaPhone,
      'sitting-hurt': assets.grandmaSittingHurt || assets.grandmaDizzyFloor,
      collapsed: assets.grandmaCollapsed || assets.grandmaFallen,
    };

    const poseNodes = {};
    for (const [poseName, asset] of Object.entries(poseMap)) {
      const g = createSvgEl('g', {
        class: 'pose-group',
        'data-pose': poseName,
        style: 'display: none',
      });
      importVisualChildren(asset.svgRoot, masterDefs, g);

      if (poseName === 'sleeping') {
        const zzzEl = g.querySelector('#zzz');
        if (zzzEl && zzzEl.parentNode) {
          const zzzWrap = createSvgEl('g', {
            class: 'zzz-float-wrap',
            style: `--zzz-rise: ${(-0.26 * asset.viewBox.h).toFixed(1)}px`,
          });
          zzzEl.parentNode.insertBefore(zzzWrap, zzzEl);
          zzzWrap.appendChild(zzzEl);
        }
      }

      characterBreatheWrap.appendChild(g);
      poseNodes[poseName] = { node: g, viewBox: asset.viewBox };
    }

    structureLayer.appendChild(wallOverlayLayer);
    houseLayer.append(
      structureLayer,
      carpetsLayer,
      roomGlow.layer,
      rawPartitionsLayer,
      backPartitionsLayer,
      depthLayer,
      frontPartitionsLayer,
      frontLayer
    );
    // Scaled wrapper for everything that belongs to the house (house, night glows, debug overlay)
    const sceneWrap = createSvgEl('g', {
      id: 'scene-wrap',
      transform: `translate(${HOUSE_OFFSET.x.toFixed(2)}, ${HOUSE_OFFSET.y.toFixed(2)}) scale(${HOUSE_SCALE})`,
    });
    masterSvg.appendChild(sceneWrap);
    sceneWrap.appendChild(houseLayer);

    // Now that #house-layer is in the DOM, split partitions accurately via getBBox()
    splitPartitionsIntoBackAndFront(rawPartitionsLayer, backPartitionsLayer, frontPartitionsLayer, houseLayer);
    rawPartitionsLayer.remove();

    // Full-scene rugs: either move them onto their area (recenter) or move the area onto the drawing
    for (const [key, node] of Object.entries(rugNodes)) {
      if (node.mode !== 'scene') continue;
      const box = getBoxInLayer(node.g, carpetsLayer);
      if (!box) continue;
      const drawnCenter = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
      const area = node.area;
      if (area.recenter) {
        const target = gridToScreen((area.x1 + area.x2) / 2, (area.y1 + area.y2) / 2);
        node.g.setAttribute('transform', `translate(${(target.x - drawnCenter.x).toFixed(2)} ${(target.y - drawnCenter.y).toFixed(2)})`);
      } else {
        const c = screenToGrid(drawnCenter.x, drawnCenter.y);
        const hw = (area.x2 - area.x1) / 2;
        const hh = (area.y2 - area.y1) / 2;
        area.x1 = +(c.x - hw).toFixed(2);
        area.x2 = +(c.x + hw).toFixed(2);
        area.y1 = +(c.y - hh).toFixed(2);
        area.y2 = +(c.y + hh).toFixed(2);
      }
      console.log(`[Rugs] ${key}: full-scene art, area`, { x1: area.x1, y1: area.y1, x2: area.x2, y2: area.y2 });
    }
    const hideAllRugs = () => {
      for (const node of Object.values(rugNodes)) node.g.style.display = 'none';
    };
    // Rugs are the I3 trip zones: shown every day (all of them, so the planned room is not given away)
    const showAllRugs = () => {
      for (const node of Object.values(rugNodes)) node.g.style.display = '';
    };
    hideAllRugs();
    sceneWrap.appendChild(buildNightGlowLayer(masterDefs));

    const debugLayer = buildDebugLayer();
    sceneWrap.appendChild(debugLayer);

    // Prop overlays drawn as whole-scene art (e.g. 14-pilldespenser-alarm.svg) can also contain
    // cabinets / counter parts. Shown on top of the depth order they would cover grandma as if she
    // walked under the furniture. Clip every oversized prop to the small area around its own anchor
    // and use that area for depth sorting.
    const propClipBoxes = new Map(); // el -> box in house coordinates
    for (const o of Object.values(overlayNodes)) {
      if (o.def.layer !== 'depth') continue;
      const box = getBoxInLayer(o.el, depthLayer);
      if (!box) continue;
      const def = o.def;
      const p = gridToScreen(def.at.x, def.at.y);
      const half = Math.max(def.width * 1.2, 50);
      const bottom = p.y + (def.offsetY || 0) + 12;
      const top = bottom - Math.max(def.width * 2.6, 110);
      const tooBig = box.maxX - box.minX > half * 2.4 || box.maxY - box.minY > (bottom - top) * 1.6;
      if (!tooBig) continue;
      const clip = { minX: p.x - half, maxX: p.x + half, minY: top, maxY: bottom };
      const cp = createSvgEl('clipPath', { id: `clip-prop-${def.name}`, clipPathUnits: 'userSpaceOnUse' });
      cp.appendChild(createSvgEl('rect', { x: clip.minX, y: clip.minY, width: clip.maxX - clip.minX, height: clip.maxY - clip.minY }));
      masterDefs.appendChild(cp);
      o.el.setAttribute('clip-path', `url(#clip-prop-${def.name})`);
      propClipBoxes.set(o.el, clip);
      console.info(`[Overlays] ${def.name}: art is larger than the prop (whole-scene drawing) → clipped to its own spot`);
    }

    // Cache furniture depth data once after loading: screen box, sort Y and matched footprint.
    // Furniture is put into a fixed back-to-front order; only the character moves within it.
    // Props/overlays are still visible here so their boxes can be measured; they are hidden after.
    const furnitureItems = [];
    for (const child of Array.from(depthLayer.children)) {
      if (child === characterGroup) continue;
      const box = propClipBoxes.get(child) || getBoxInLayer(child, depthLayer);
      const item = {
        el: child,
        box,
        sortY: box ? box.maxY : computeElementSortY(child, depthLayer),
        footprint: child.getAttribute('data-footprint')
          ? findFootprint(child.getAttribute('data-footprint'))
          : matchFootprintForElement(child, box),
        isProp: false,
      };
      const def = propDefByEl.get(child);
      if (def) {
        item.isProp = true;
        const fpId = def.footprint || def.host || null;
        item.footprint = fpId ? findFootprint(fpId) : null;
      }
      furnitureItems.push(item);
    }
    // Back-to-front order from the footprints (not screen Y: long walls / counters need geometry).
    // Items that sit ON something (props with a host, the pill dispenser) are drawn right after it
    // and take its footprint for grandma's in-front/behind decision.
    {
      const hostIdOf = (item) => {
        const def = propDefByEl.get(item.el);
        if (def && def.host) return def.host;
        return item.footprint ? FOOTPRINT_HOSTS[item.footprint.id] || null : null;
      };
      const hosted = furnitureItems.filter((i) => hostIdOf(i));
      const ordered = topoSortItems(furnitureItems.filter((i) => !hostIdOf(i)));
      let pending = hosted;
      for (let pass = 0; pass < 4 && pending.length; pass++) {
        const later = [];
        for (const item of pending) {
          const hostId = hostIdOf(item);
          let idx = -1;
          ordered.forEach((o, k) => {
            if ((o.footprint && o.footprint.id === hostId) || o.hostedOn === hostId) idx = k;
          });
          if (idx < 0) { later.push(item); continue; }
          const host = ordered[idx];
          item.hostedOn = item.footprint ? item.footprint.id : hostId;
          item.sortY = host.sortY;
          item.relationFootprint = host.relationFootprint || host.footprint;
          ordered.splice(idx + 1, 0, item);
        }
        pending = later;
      }
      for (const item of pending) { // host not found: place by screen Y
        let k = 0;
        while (k < ordered.length && ordered[k].sortY <= item.sortY) k++;
        ordered.splice(k, 0, item);
      }
      furnitureItems.length = 0;
      furnitureItems.push(...ordered);
    }

    for (const item of furnitureItems) depthLayer.appendChild(item.el);
    depthLayer.appendChild(characterGroup);
    console.log(
      '[Depth] Furniture ↔ footprint links:',
      furnitureItems.map((i) => `${i.el.id || '(no id)'} → ${i.footprint ? i.footprint.id : 'screen-Y'}`)
    );

    // Last item drawn for a footprint (so grandma lands in front of every part of it)
    const findHostItem = (footprintId) => {
      let found = null;
      for (const i of furnitureItems) {
        if (i.footprint && i.footprint.id === footprintId) found = i;
      }
      return found;
    };

    // Character on-screen size (for overlap tests during depth sorting)
    const standingVb = assets.grandmaStanding.viewBox;
    const CHAR_HEIGHT_PX = CHAR_WIDTH_PX * (standingVb.h / standingVb.w);

    const state = {
      x: START_POS.x,
      y: START_POS.y,
      vx: 0,
      vy: 0,
      facingLeft: false,
      pose: 'standing',
      walkFrameIndex: 0,
      walkTimerMs: 0,
      walkGraceMs: 0,
      sleepingTarget: null, // null | 'sofa' | 'bed'
      preSleepPos: { x: START_POS.x, y: START_POS.y },
      heldPose: null, // null | { name, spot, lockUntilMs, lockMs, prePos, unlockLogged }
      playClockMs: 0, // ms spent in 'playing' (pauses with the game) — used for movement locks
      activeZone: null, // null | 'sofa' | 'bed'
      nearInteraction: null, // nearest INTERACTION_POINTS entry or null
      debug: false,
      skyIndex: 0,
      skyElapsedMs: 0,
      dayIndex: 0, // 0-based day of the current session
      paused: false,
      phase: 'loading', // 'loading' | 'start' | 'playing' | 'results'
      currentRoom: null,
      condition: 'B', // 'A' | 'B' | 'C'
      devices: normalizeDevices(ALL_DEVICES_ON),
      lightCue: null, // null | { color, severity, room }
      dayElapsedMs: 0, // ms into the current day (0 = 07:00). Every timestamp_s comes from this.
      activeTask: null, // id of the task in progress (only one at a time)
      doorLocked: false,
      oven: { on: false, autoOffAtS: null, task: null },
      bedEnteredMs: null, // dayElapsedMs when she last got into bed (night skip)
      i7: { built: true, done: false, fired: false }, // night incident I7
      alertStyle: 'gentle', // 'gentle' | 'loud' (A = loud, B = gentle, C = her choice)
      needsHelp: null, // { inc, speed } during the needs-help state
      weak: false, // a skipped meal: 75 % speed for the rest of the day (Section 6)
      collapsed: false, // I5-H after the collapse: every key is disabled
      dead: false,
      endDayPending: null, // { reason, atMs }
    };

    // Hooks for the incident engine (all optional)
    const hooks = { onInteract: null, onReply: null, onPendant: null, onDayStart: null, onDayEnd: null };

    const keysDown = new Set();
    const touchDirs = { up: false, down: false, left: false, right: false };

    // ======================================================================
    // POSE & CHARACTER RENDERING
    // ======================================================================

    function applyPoseTransform(poseName) {
      const entry = poseNodes[poseName];
      if (!entry) return;
      const vb = entry.viewBox;

      if (poseName === 'sleeping') {
        const target = state.sleepingTarget || 'sofa';
        const targetWidth = SLEEP_SIZES[target] || 150;
        const scale = targetWidth / vb.w;
        const cx = vb.x + vb.w / 2;
        const cy = vb.y + vb.h / 2;
        characterPoseWrap.setAttribute(
          'transform',
          `scale(${scale.toFixed(4)}, ${scale.toFixed(4)}) translate(${(-cx).toFixed(2)}, ${(-cy).toFixed(2)})`
        );
        return;
      }

      const cfg = POSE_CONFIG[poseName] || POSE_CONFIG.standing;
      const scale = cfg.width / vb.w;
      const flipX = cfg.flip ? (state.facingLeft ? -1 : 1) : cfg.mirror ? -1 : 1;
      const ax = vb.x + vb.w / 2;
      const ay = cfg.anchor === 'center' ? vb.y + vb.h / 2 : vb.y + vb.h;
      characterPoseWrap.setAttribute(
        'transform',
        `translate(0, ${(cfg.offsetY || 0).toFixed(2)}) scale(${(flipX * scale).toFixed(4)}, ${scale.toFixed(4)}) translate(${(-ax).toFixed(2)}, ${(-ay).toFixed(2)})`
      );
    }

    function setPose(poseName) {
      const normalized = poseMap[poseName] ? poseName : 'standing';
      state.pose = normalized;
      for (const [name, entry] of Object.entries(poseNodes)) {
        entry.node.style.display = name === normalized ? '' : 'none';
      }
      characterGroup.classList.toggle('is-sleeping', normalized === 'sleeping');
      applyPoseTransform(normalized);
    }

    // Where grandma is drawn right now (sleeping / held spot / her own position)
    function getDrawSpot() {
      if (state.sleepingTarget) {
        const s = SLEEP_SPOTS[state.sleepingTarget];
        return { x: s.x, y: s.y, host: state.sleepingTarget };
      }
      if (state.heldPose && state.heldPose.spot && POSE_SPOTS[state.heldPose.spot]) {
        const s = POSE_SPOTS[state.heldPose.spot];
        return { x: s.x, y: s.y, host: s.host };
      }
      return { x: state.x, y: state.y, host: null };
    }

    function currentRoomName() {
      if (state.sleepingTarget) return SLEEP_ROOM[state.sleepingTarget];
      const spot = getDrawSpot();
      return roomAt(spot.x, spot.y);
    }

    // ======================================================================
    // RIGHT SIDE PANEL (Alerts & Tasks) — empty for now, ready for entries
    // ======================================================================

    const sidePanel = document.getElementById('side-panel');
    const panelLists = {
      alerts: {
        list: document.getElementById('alerts-list'),
        count: document.getElementById('alerts-count'),
      },
      tasks: {
        list: document.getElementById('tasks-list'),
        count: document.getElementById('tasks-count'),
      },
    };

    function refreshPanelCount(section) {
      const entry = panelLists[section];
      if (!entry || !entry.count) return;
      // Tasks count only the ones still open (ticked tasks stay in the list with .done)
      const selector = section === 'tasks' ? '.panel-item:not(.is-leaving):not(.done)' : '.panel-item:not(.is-leaving)';
      const n = entry.list.querySelectorAll(selector).length;
      if (entry.count.textContent !== String(n)) {
        entry.count.textContent = String(n);
        entry.count.classList.remove('bump');
        void entry.count.offsetWidth; // restart bump animation
        entry.count.classList.add('bump');
      }
    }

    function addPanelItem(section, text) {
      const entry = panelLists[section];
      if (!entry || !entry.list) return null;
      const li = document.createElement('li');
      li.className = 'panel-item';
      li.textContent = text;
      if (section === 'alerts') entry.list.prepend(li); // newest at the top
      else entry.list.appendChild(li);
      refreshPanelCount(section);
      return li;
    }

    function removePanelItem(section, li) {
      if (!li || !li.parentNode) return;
      li.classList.add('is-leaving');
      refreshPanelCount(section);
      li.addEventListener('animationend', () => li.remove(), { once: true });
    }

    function clearPanelSection(section) {
      const entry = panelLists[section];
      if (!entry || !entry.list) return;
      entry.list.querySelectorAll('.panel-item').forEach((li) => removePanelItem(section, li));
    }

    function showSidePanel() {
      if (sidePanel) sidePanel.classList.add('is-visible');
    }

    const panelApi = {
      addAlert: (text) => addPanelItem('alerts', text),
      addTask: (text) => addPanelItem('tasks', text),
      removeAlert: (li) => removePanelItem('alerts', li),
      removeTask: (li) => removePanelItem('tasks', li),
      clearAlerts: () => clearPanelSection('alerts'),
      clearTasks: () => clearPanelSection('tasks'),
    };

    // ======================================================================
    // TASKS (rebuilt every day, ticked with .done — never removed)
    // A task cannot be done before its window opens; after that it can be done at any time.
    // A task starts at the first interaction with its object, not when its window opens.
    // Only one task is in progress (state.activeTask). One-press tasks start and finish at once.
    // ======================================================================

    const TASK_BY_ID = Object.fromEntries(TASKS.map((t) => [t.id, t]));
    const TASKS_IN_ORDER = TASKS.slice(); // the order of the list (1–12)
    let taskStates = {}; // id -> { li, check, late, rec }

    const nowS = () => state.dayElapsedMs / 1000;
    const round2 = (v) => Number(v.toFixed(2));

    function buildTaskList() {
      const entry = panelLists.tasks;
      const day = currentDayStats();
      taskStates = {};
      if (entry && entry.list) entry.list.replaceChildren();
      for (const t of TASKS_IN_ORDER) {
        const rec = { planned_s: t.planned_s, open_s: t.open_s, start_s: null, starts: 0, done_s: null, delay_s: null, late: false, missed: false, missed_s: null };
        let li = null;
        let check = null;
        let lateMark = null;
        if (entry && entry.list) {
          li = document.createElement('li');
          li.className = 'panel-item task-item';
          li.dataset.task = t.id;
          check = document.createElement('span');
          check.className = 'task-check';
          check.textContent = '○';
          const time = document.createElement('span');
          time.className = 'task-time';
          time.textContent = gameClock(t.planned_s);
          const label = document.createElement('span');
          label.className = 'task-label';
          label.textContent = t.label;
          lateMark = document.createElement('span');
          lateMark.className = 'task-late';
          lateMark.textContent = 'late';
          const missedMark = document.createElement('span');
          missedMark.className = 'task-missed';
          missedMark.textContent = 'missed';
          li.append(check, time, label, lateMark, missedMark);
          entry.list.appendChild(li);
        }
        taskStates[t.id] = { li, check, lateMark, rec };
        if (day) day.tasks[t.id] = rec;
      }
      if (panelLists.tasks.count) panelLists.tasks.count.textContent = String(TASKS.length); // header badge "12"
      refreshNextTask();
    }

    const taskWindowOpen = (id) => nowS() >= TASK_BY_ID[id].open_s;

    // "missed": a skipped meal or missed pills (Section 6) can no longer be done; at the end of the day every
    // task that is not ticked counts as missed
    function isTaskMissed(id) {
      const ts = taskStates[id];
      return Boolean(ts && ts.rec.missed);
    }
    function markTaskMissed(id, reason = '') {
      const ts = taskStates[id];
      if (!ts || ts.rec.done_s !== null || ts.rec.missed) return false;
      ts.rec.missed = true;
      ts.rec.missed_s = round2(nowS());
      if (state.activeTask === id) cancelActiveTask(`missed=${id}`);
      if (ts.li) {
        ts.li.classList.remove('in-progress', 'overdue', 'next');
        ts.li.classList.add('missed');
        if (ts.check) ts.check.textContent = '✕';
      }
      refreshNextTask();
      return true;
    }

    // NEXT TASK = the open task with the earliest planned time (ties: list order)
    function nextTaskId() {
      let best = null;
      for (const t of TASKS_IN_ORDER) {
        if (isTaskDone(t.id) || isTaskMissed(t.id)) continue;
        if (!best || t.planned_s < best.planned_s) best = t;
      }
      return best ? best.id : null;
    }

    // 'ok' | 'done' | 'blocked'. Too early → "Not yet – [task] is at [time]."; eating needs the cooking first.
    function taskGate(id) {
      if (isTaskDone(id)) return 'done';
      const t = TASK_BY_ID[id];
      if (isTaskMissed(id)) {
        // Meals and pills cannot be done once they count as skipped
        showHint(`Too late – ${t.label} was missed today.`);
        logEvent('blocked_task', `task=${id};reason=missed`);
        return 'blocked';
      }
      if (!taskWindowOpen(id)) {
        showHint(`Not yet – ${t.label} is at ${gameClock(t.open_s)}.`);
        logEvent('blocked_task', `task=${id};reason=too_early`);
        return 'blocked';
      }
      if (t.after && !isTaskDone(t.after)) {
        showHint(`First: ${TASK_BY_ID[t.after].label}.`);
        logEvent('blocked_task', `task=${id};reason=needs_${t.after}`);
        return 'blocked';
      }
      return 'ok';
    }

    let nextTaskBox = null;
    function refreshNextTask() {
      const next = nextTaskId();
      for (const [id, ts] of Object.entries(taskStates)) {
        if (!ts.li) continue;
        const done = ts.rec.done_s !== null || ts.rec.missed;
        const current = !done && (state.activeTask ? id === state.activeTask : id === next);
        ts.li.classList.toggle('next', current);
        if (ts.check && !done) ts.check.textContent = current ? '▶' : '○';
      }
      const list = panelLists.tasks && panelLists.tasks.list;
      if (!nextTaskBox && list && list.parentNode) {
        nextTaskBox = document.createElement('div');
        nextTaskBox.id = 'qc-next-task';
        list.parentNode.insertBefore(nextTaskBox, list);
      }
      if (nextTaskBox) {
        const small = document.createElement('small');
        small.textContent = next ? 'Next task' : 'All tasks done';
        const line = document.createElement('span');
        line.className = 'qc-next-line';
        if (next) {
          const name = document.createElement('span');
          name.textContent = TASK_BY_ID[next].label;
          const time = document.createElement('span');
          time.className = 'qc-next-time';
          time.textContent = gameClock(TASK_BY_ID[next].planned_s);
          line.append(name, time);
        } else {
          line.textContent = 'Time to rest';
        }
        nextTaskBox.replaceChildren(small, line);
      }
    }

    function isTaskDone(id) {
      const ts = taskStates[id];
      return Boolean(ts && ts.rec.done_s !== null);
    }

    function setTaskClass(id, cls, on) {
      const ts = taskStates[id];
      if (ts && ts.li) ts.li.classList.toggle(cls, on);
    }

    // Logs task_start and makes this the task in progress. Returns false for done / unknown tasks.
    function startTask(id, via = '') {
      const ts = taskStates[id];
      if (!ts || ts.rec.done_s !== null) return false;
      if (state.activeTask === id) return true;
      if (state.activeTask) cancelActiveTask(`started=${id}`);
      state.activeTask = id;
      ts.rec.start_s = round2(nowS());
      ts.rec.starts += 1;
      setTaskClass(id, 'in-progress', true);
      logEvent('task_start', `task=${id}${via ? `;via=${via}` : ''}`, { task: id });
      refreshNextTask();
      return true;
    }

    // A task in progress that is not finished (she walked away, or a lock / incident stopped it).
    // It stays unticked and must be started again.
    function cancelActiveTask(reason) {
      const id = state.activeTask;
      if (!id) return;
      state.activeTask = null;
      setTaskClass(id, 'in-progress', false);
      logEvent('task_cancel', `task=${id};${reason}`, { task: id });
      refreshNextTask();
    }

    function completeTask(id, by = '') {
      const ts = taskStates[id];
      if (!ts || ts.rec.done_s !== null) return false;
      const t = nowS();
      const rec = ts.rec;
      rec.done_s = round2(t);
      rec.delay_s = round2(t - rec.planned_s);
      rec.late = t - rec.planned_s > TASK_LATE_AFTER_S;
      if (state.activeTask === id) state.activeTask = null;
      logEvent('task_done', `task=${id}${by ? `;by=${by}` : ''}${rec.late ? `;late_by_s=${Math.round(rec.delay_s)}` : ''}`, {
        task: id,
        late: rec.late,
        delay_s: rec.delay_s,
      });
      if (ts.li) {
        ts.li.classList.remove('in-progress', 'overdue');
        ts.li.classList.add('done');
        ts.li.classList.toggle('late', rec.late);
        if (ts.check) ts.check.textContent = '✓';
      }
      refreshNextTask();
      broadcastCarer({ type: 'tasks', done: Object.values(taskStates).filter((x) => x.rec.done_s !== null).length });
      return true;
    }

    // Pills, toilet, door, get up, go to bed, cooking: task_start and task_done at the same moment
    function doOneShotTask(id, via) {
      if (startTask(id, via)) completeTask(id);
    }

    // For the incident engine: a cue while a task is in progress counts as an interruption.
    // cueTaskId = the task the cue is about (a reminder never counts as interrupting its own task).
    function interruptActiveTask(source, cueTaskId = null) {
      if (!state.activeTask) return false;
      if (cueTaskId && cueTaskId === state.activeTask) return false;
      const day = currentDayStats();
      if (day) day.interruptions += 1;
      logEvent('task_interrupted', `task=${state.activeTask};by=${source}`, {
        task: state.activeTask,
        source,
      });
      return true;
    }

    // "late" mark: open tasks more than 15 s past their planned time, and tasks ticked late
    function updateOverdueTasks() {
      const t = nowS();
      for (const [id, ts] of Object.entries(taskStates)) {
        if (!ts.li || ts.rec.done_s !== null || ts.rec.missed) continue;
        const overdue = t > TASK_BY_ID[id].planned_s + TASK_LATE_AFTER_S;
        if (ts.li.classList.contains('overdue') !== overdue) ts.li.classList.toggle('overdue', overdue);
      }
    }

    // ======================================================================
    // SESSION LOGGING (participant, per-day stats, event log → localStorage)
    // ======================================================================

    let session = null;
    let autosaveTimerMs = 0;
    let dayRealStartMs = performance.now(); // real-time origin for rating timestamps

    function newDayStats(dayNumber) {
      return {
        day: dayNumber,
        distanceTiles: 0,
        roomMs: {},
        tasks: {}, // id -> { planned_s, open_s, start_s, starts, done_s, delay_s, late }
        interruptions: 0,
        pendantPresses: 0,
        replies: { fine: 0, carer: 0, emergency: 0 },
        day_length_s: null,
        end_reason: null, // 'bed' | 'timeout' | 'death'
        alertMs: 0, // any prompt, alarm or reminder on screen
        alarmsTotal: 0, // all alarms, prompts and reminders shown
        followups: 0, // follow-up prompts shown because the problem was still seen
        replyCount: 0, // counted replies (1 / 2 / 3 on a prompt, P on an incident)
        fineReplies: 0, // of which "I'm fine"
      };
    }

    function currentDayStats() {
      return session ? session.days[session.days.length - 1] : null;
    }

    // File 1 row. timestamp_s = seconds into the current day (0.1 s), t = ms since the session started.
    // extra.incident fills the incident column; other extra keys are kept in the JSON backup only.
    let clockOverride = null; // '07:00' once the night is skipped (day ended in bed)
    function logEvent(type, detail, extra = null) {
      if (!session) return;
      const ev = {
        participant_id: session.player,
        day: state.dayIndex + 1,
        condition: state.condition,
        variant: state.dayIndex + 1,
        timestamp_s: round1(state.dayElapsedMs / 1000),
        game_clock: clockOverride || gameClock(state.dayElapsedMs / 1000),
        wall_clock: wallClock(),
        event_type: type,
        incident: '',
        detail: detail == null ? '' : String(detail),
        room: ROOM_SLUG[currentRoomName()] || '',
        active_task: state.activeTask || '',
        // kept for the JSON backup
        t: Math.round(session.elapsedMs),
      };
      if (extra) Object.assign(ev, extra);
      session.events.push(ev);
    }

    function persistSession() {
      if (!session) return false;
      const all = loadSessions();
      const i = all.findIndex((s) => s.id === session.id);
      if (i >= 0) all[i] = session;
      else all.push(session);
      return saveSessions(all);
    }

    function startSession(player, order) {
      session = {
        id: `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        player, // = participant ID (e.g. P03)
        order, // condition order, e.g. 'BAC'
        incidents: [], // File 2
        ratings: [], // File 3
        daySummaries: [], // File 4
        daySamples: [], // first alert of each day (final comparison screen)
        alertStyles: {}, // day -> 'gentle' | 'loud' (C day only)
        startedAt: new Date().toISOString(),
        startedPerf: performance.now(),
        endedAt: null,
        completed: false,
        uploadStatus: 'waiting', // 'waiting' until the upload is confirmed, then 'sent'
        config: CFG,
        elapsedMs: 0,
        days: [newDayStats(1)],
        events: [],
      };
      state.currentRoom = currentRoomName();
      logEvent('session_start', `participant=${player};order=${order}`);
      persistSession();
      refreshDownloadLogsBtn();
    }

    function trackSessionFrame(dtMs) {
      const day = currentDayStats();
      if (!day) return;
      session.elapsedMs += dtMs;
      if (alertOnScreen()) day.alertMs += dtMs;
      const room = currentRoomName();
      day.roomMs[room] = (day.roomMs[room] || 0) + dtMs;
      state.currentRoom = room;

      autosaveTimerMs += dtMs;
      if (autosaveTimerMs >= AUTOSAVE_INTERVAL_MS) {
        autosaveTimerMs = 0;
        persistSession();
      }
    }

    window.addEventListener('beforeunload', () => {
      if (session && !session.completed) persistSession();
    });


    function renderCharacterPosition() {
      const spot = getDrawSpot();
      const screen = gridToScreen(spot.x, spot.y);
      characterGroup.setAttribute(
        'transform',
        `translate(${screen.x.toFixed(2)}, ${screen.y.toFixed(2)})`
      );
      updateDebugCharacter(state.x, state.y);
      return screen;
    }

    // In front (+1) / behind (-1) of one furniture item, from the footprints.
    function relationForItem(item, px, py, charScreenY) {
      const f = item.relationFootprint || item.footprint;
      if (!f) {
        return charScreenY >= item.sortY ? 1 : -1;
      }
      return relationToFootprint(px, py, f);
    }

    let lastCharIndex = -1;

    function placeCharacterAt(index) {
      if (index === lastCharIndex && characterGroup.parentNode === depthLayer) return;
      const before = furnitureItems[index] ? furnitureItems[index].el : null;
      if (characterGroup.nextSibling !== before || characterGroup.parentNode !== depthLayer) {
        depthLayer.insertBefore(characterGroup, before);
      }
      lastCharIndex = index;
    }

    function sortDepthLayer(charScreenY) {
      const n = furnitureItems.length;
      const spot = getDrawSpot();

      if (spot.host) {
        const hostItem = findHostItem(spot.host);
        placeCharacterAt(hostItem ? furnitureItems.indexOf(hostItem) + 1 : n);
        return;
      }

      const px = spot.x;
      const py = spot.y;
      const feet = gridToScreen(px, py);
      const cMinX = feet.x - CHAR_WIDTH_PX * 0.42;
      const cMaxX = feet.x + CHAR_WIDTH_PX * 0.42;
      const cMinY = feet.y - CHAR_HEIGHT_PX;
      const cMaxY = feet.y + 4;

      // Only furniture that visually overlaps the character constrains her slot:
      // lo = after every overlapping item she's in front of, hi = before every one she's behind.
      let lo = 0;
      let hi = n;
      for (let i = 0; i < n; i++) {
        const item = furnitureItems[i];
        const b = item.box;
        if (!b || item.el.style.display === 'none') continue; // hidden overlays don't count
        const overlaps = b.maxX > cMinX && b.minX < cMaxX && b.maxY > cMinY && b.minY < cMaxY;
        if (!overlaps) continue;
        if (relationForItem(item, px, py, charScreenY) > 0) {
          lo = Math.max(lo, i + 1);
        } else {
          hi = Math.min(hi, i);
        }
      }

      // Default slot from plain screen depth, clamped into the allowed range
      let k = 0;
      while (k < n && furnitureItems[k].sortY <= charScreenY) k++;
      if (lo > hi) {
        k = lo; // Being in front of nearby furniture wins (prevents "walking over" it)
      } else {
        k = clamp(k, lo, hi);
      }
      placeCharacterAt(k);
    }

    function refreshCharacter() {
      const screen = renderCharacterPosition();
      sortDepthLayer(screen.y);
    }

    // ======================================================================
    // HELD POSES & MOVEMENT LOCK
    // holdPose('sitting-sofa', { lockMs: 5000 })  → sits on the sofa, cannot walk for 5 s
    // holdPose('phone', { lockMs: 5000 })         → phone pose where she stands
    // After the lock, the first movement input releases the pose (or call releasePose()).
    // ======================================================================

    function isMovementLocked() {
      return Boolean(state.heldPose && state.playClockMs < state.heldPose.lockUntilMs);
    }

    function holdPose(poseName, opts = {}) {
      if (!poseMap[poseName]) {
        console.warn(`[Pose] Unknown pose "${poseName}". Known poses:`, Object.keys(poseMap));
        return false;
      }
      if (poseName === 'sleeping') {
        console.warn('[Pose] Use the bed / sofa (Space) for sleeping.');
        return false;
      }
      if (state.sleepingTarget) wakeUp();

      const spot = 'spot' in opts ? opts.spot : POSE_DEFAULT_SPOT[poseName] || null;
      if (spot && !POSE_SPOTS[spot]) {
        console.warn(`[Pose] Unknown spot "${spot}". Known spots:`, Object.keys(POSE_SPOTS));
        return false;
      }
      const requested = Math.max(0, Number(opts.lockMs) || 0);
      if (requested > MAX_LOCK_MS) {
        console.warn(`[Pose] Lock of ${requested} ms capped at ${MAX_LOCK_MS} ms (script v3: no lock over 5 s).`);
      }
      const lockMs = Math.min(requested, MAX_LOCK_MS);

      const previous = state.heldPose;
      if (previous && previous.task && state.activeTask === previous.task) cancelActiveTask('interrupted');
      if (previous && previous.name === 'sitting-sofa' && poseName !== 'sitting-sofa') sofaLeft();
      state.vx = 0;
      state.vy = 0;
      state.heldPose = {
        name: poseName,
        spot,
        lockMs,
        lockUntilMs: state.playClockMs + lockMs,
        prePos: previous ? previous.prePos : { x: state.x, y: state.y },
        unlockLogged: lockMs === 0,
        reason: opts.reason || '',
        task: opts.task || null, // task in progress during this pose (cancelled if the pose ends early)
        onUnlock: typeof opts.onUnlock === 'function' ? opts.onUnlock : null, // runs once when the lock ends
      };
      setPose(poseName);
      refreshCharacter();
      updatePromptUI();
      return true;
    }

    function releasePose() {
      const held = state.heldPose;
      if (!held) return;
      state.heldPose = null;
      // Walking away from (or being pulled out of) an unfinished task cancels it
      if (held.task && state.activeTask === held.task) cancelActiveTask('walked_away');
      if (held.name === 'sitting-sofa') sofaLeft();

      if (held.spot) {
        const s = POSE_SPOTS[held.spot];
        if (s.host) {
          const free = findNearestFreeSpotOutside(s.host, held.prePos.x, held.prePos.y);
          state.x = free.x;
          state.y = free.y;
        } else if (isPositionFree(s.x, s.y)) {
          state.x = s.x;
          state.y = s.y;
        }
      }
      state.vx = 0;
      state.vy = 0;
      setPose('standing');
      state.activeZone = detectInteractionZone(state.x, state.y);
      state.nearInteraction = interactionAt(state.x, state.y);
      refreshCharacter();
      updatePromptUI();
    }

    // ======================================================================
    // BED (Space · Get up / Go to bed) — every other object is E, see interact()
    // ======================================================================

    const interactiveFootprints = COLLISION.footprints.filter((f) => f.interactive);

    // The bed can only be used from its two sides or the front (foot end) — inside the bedroom,
    // never from behind the headboard (the kitchen side of the wall).
    const BED_HEAD_CLEARANCE = 0.5; // she must be at least this far past the headboard line
    function detectInteractionZone(x, y) {
      for (const f of interactiveFootprints) {
        if (
          x >= f.x1 - INTERACTION_EXPAND &&
          x <= f.x2 + INTERACTION_EXPAND &&
          y >= f.y1 - INTERACTION_EXPAND &&
          y <= f.y2 + INTERACTION_EXPAND
        ) {
          if (f.interactive === 'bed' && (roomAt(x, y) !== 'Bedroom' || y < f.y1 + BED_HEAD_CLEARANCE)) continue;
          return f.interactive;
        }
      }
      return null;
    }

    // Text after "E · " for an interaction point (some depend on the current state)
    function interactionLabel(p) {
      switch (p.id) {
        case 'oven':
          return state.oven.on ? 'Turn the oven off' : 'Oven';
        case 'front-door':
          if (overlayApi.isVisible('parcel')) return 'Take the parcel';
          return state.doorLocked ? 'Door is locked' : 'Lock the door';
        case 'toilet':
          return 'Toilet';
        case 'sink':
          return 'Wash up';
        default:
          return p.label;
      }
    }

    // Interaction hint bubble above the nearest interactive object in range ("E · Oven", "Space · Get up").
    // Only touches the DOM when the prompt actually changes.
    let lastPromptKey = null;

    function updatePromptUI() {
      let text = null;
      let at = null;
      let lift = 0;
      let bedPrompt = false;

      if (state.phase === 'playing' && !state.heldPose && !state.collapsed) {
        const bedOpen = nowS() >= BEDTIME_TASK_FROM_S || (state.i7.fired && !state.i7.done);
        if (state.sleepingTarget === 'bed' || (!state.sleepingTarget && state.activeZone === 'bed' && bedOpen)) {
          bedPrompt = true;
          text = state.sleepingTarget ? 'Space · Get up' : 'Space · Go to bed';
          at = SLEEP_SPOTS.bed;
          lift = 34;
        } else if (!state.sleepingTarget && state.nearInteraction && state.nearInteraction.id !== 'bed') {
          text = `E · ${interactionLabel(state.nearInteraction)}`;
          at = state.nearInteraction;
          lift = 30;
        }
      }

      const key = text ? `${text}|${at.x}|${at.y}` : 'none';
      if (key === lastPromptKey) return;
      lastPromptKey = key;

      touchActionBtn.disabled = !bedPrompt;
      touchActionBtn.textContent = state.sleepingTarget ? 'Get up' : 'Bed';

      if (!text) {
        floatingPrompt.classList.add('hidden');
        return;
      }
      const screen = houseToStage(gridToScreen(at.x, at.y));
      floatingPrompt.style.left = `${(screen.x / SCENE_WIDTH) * 100}%`;
      floatingPrompt.style.top = `${((screen.y - lift * HOUSE_SCALE) / SCENE_HEIGHT) * 100}%`;
      floatingPrompt.textContent = text;
      floatingPrompt.classList.remove('hidden');
    }

    // opts.morning = the day starts with her asleep (not counted as going to bed)
    // opts.fromOtherSide = safety: if she was not in the bedroom, she gets out on the bedroom side later
    function startSleeping(target, opts = {}) {
      state.preSleepPos = opts.fromOtherSide ? { x: BED_SIDE_POS.x, y: BED_SIDE_POS.y } : { x: state.x, y: state.y };
      state.vx = 0;
      state.vy = 0;
      state.sleepingTarget = target;
      state.bedEnteredMs = target === 'bed' && !opts.morning ? state.dayElapsedMs : null;
      if (!opts.morning) logEvent('interact', `bed;in${opts.fromOtherSide ? ';from_kitchen_side' : ''}`, { object: 'bed' });
      // I7: back in bed after the night toilet trip → the day ends
      if (!opts.morning && target === 'bed' && state.i7.fired && !state.i7.done) {
        state.i7.done = true;
        i7BackInBed();
      }
      setPose('sleeping');
      refreshCharacter();
      updatePromptUI();
    }

    function wakeUp() {
      if (!state.sleepingTarget) return;
      const target = state.sleepingTarget;
      const freeSpot = findNearestFreeSpotOutside(target, state.preSleepPos.x, state.preSleepPos.y);
      state.x = freeSpot.x;
      state.y = freeSpot.y;
      state.vx = 0;
      state.vy = 0;
      state.sleepingTarget = null;
      state.bedEnteredMs = null;
      setPose('standing');
      state.activeZone = detectInteractionZone(state.x, state.y);
      state.nearInteraction = interactionAt(state.x, state.y);
      refreshCharacter();
      updatePromptUI();
    }

    // She can get into bed only from its sides or the front (never from the kitchen / behind the headboard)
    function canReachBed() {
      if (detectInteractionZone(state.x, state.y) === 'bed') return true;
      const p = interactionAt(state.x, state.y);
      return Boolean(p && p.id === 'bed' && roomAt(state.x, state.y) === 'Bedroom');
    }

    // Space at the bed: get up (ticks "Get up" the first time; speaker "Good morning.") or go to bed
    // (from the "Go to bed" window on; ticks "Go to bed").
    function triggerSleepOrWake(via = 'Space') {
      if (state.phase !== 'playing' || state.collapsed) return;
      if (state.heldPose) {
        if (!isMovementLocked()) releasePose();
        return;
      }
      if (state.sleepingTarget) {
        if (state.needsHelp && state.needsHelp.inc.id === 'I5-W') {
          blockedByNeedsHelp('bed');
          return;
        }
        const firstGetUp = !isTaskDone('get_up');
        wakeUp();
        logEvent('interact', 'bed;out', { object: 'bed' });
        if (firstGetUp) {
          doOneShotTask('get_up', `${via} in bed`);
          speakerSay('Good morning.');
        }
        return;
      }
      if (!canReachBed()) return;
      if (state.needsHelp) {
        blockedByNeedsHelp('bed');
        return;
      }
      if (nowS() < BEDTIME_TASK_FROM_S && !(state.i7.fired && !state.i7.done)) {
        taskGate('go_to_bed'); // "Not yet – Go to bed is at 21:20."
        return;
      }
      if (state.activeTask) cancelActiveTask('went_to_bed');
      const fromOtherSide = roomAt(state.x, state.y) !== 'Bedroom';
      startSleeping('bed', { fromOtherSide });
      if (!isTaskDone('go_to_bed')) doOneShotTask('go_to_bed', `${via} at the bed`);
      checkDoorAtBedtime('bed'); // in bed for the night: is the front door still unlocked?
    }

    // ======================================================================
    // E · INTERACT, 1/2/3 · REPLY, P · PENDANT (replies work during a lock and in bed)
    // ======================================================================

    // The earliest open task of a pair (breakfast / dinner, morning / evening) whose window has opened
    function pickTask(ids, extraOk = () => true) {
      const open = ids.filter((id) => !isTaskDone(id) && !isTaskMissed(id));
      if (!open.length) {
        const missed = ids.find((id) => isTaskMissed(id));
        return missed ? { id: missed, gate: taskGate(missed) } : { id: null, gate: 'done' }; // "Too late – … was missed today."
      }
      const ready = open.find((id) => taskWindowOpen(id) && extraOk(id));
      if (ready) return { id: ready, gate: 'ok' };
      return { id: open[0], gate: taskGate(open.find((id) => taskWindowOpen(id)) || open[0]) };
    }

    function interact() {
      if (state.phase !== 'playing' || state.collapsed) return;
      if (state.sleepingTarget) {
        if (state.sleepingTarget === 'bed') triggerSleepOrWake('E');
        return;
      }
      if (state.heldPose) {
        if (isMovementLocked()) {
          logEvent('interact', `busy;${state.heldPose.name}`);
        } else {
          releasePose(); // E after the lock = stand up
        }
        return;
      }

      const p = interactionAt(state.x, state.y);
      if (!p || p.id === 'bed') {
        if (canReachBed()) {
          triggerSleepOrWake('E');
          updatePromptUI();
          return;
        }
        if (!p) return;
      }
      logEvent('interact', p.id, { object: p.id });
      if (state.needsHelp) {
        // Needs-help state (I3 fall, I5 health events): she cannot do tasks until help arrives
        blockedByNeedsHelp(p.id);
        return;
      }

      switch (p.id) {
        case 'sink': {
          const g = taskGate('wash_up');
          if (g === 'done') showHint('You have already washed up today.');
          if (g !== 'ok') break;
          startTask('wash_up', 'sink E');
          holdPose('standing', {
            lockMs: WASH_LOCK_MS,
            reason: 'washing up',
            task: 'wash_up',
            onUnlock: () => {
              completeTask('wash_up');
              releasePose();
            },
          });
          break;
        }

        // One press cooks: oven on + task ticks. Normal meals switch the oven off by themselves ~3 s later.
        case 'oven': {
          if (state.oven.on) {
            switchOvenOff('oven_off');
            break;
          }
          const pick = pickTask(['cook_breakfast', 'cook_dinner']);
          if (pick.gate === 'done') showHint('Both meals are cooked today.');
          if (pick.gate !== 'ok') break;
          switchOvenOnForCooking(pick.id);
          break;
        }

        case 'table': {
          const pick = pickTask(['eat_breakfast', 'eat_dinner'], (id) => isTaskDone(TASK_BY_ID[id].after));
          if (pick.gate === 'done') showHint('You have eaten both meals today.');
          if (pick.gate !== 'ok') break;
          startTask(pick.id, 'table E');
          holdPose('table-kitchen', { lockMs: EAT_LOCK_MS, reason: 'eating', task: pick.id, onUnlock: () => completeTask(pick.id) });
          break;
        }

        case 'sofa': {
          if (isTaskDone('rest_sofa')) {
            holdPose('sitting-sofa', { lockMs: 0, reason: 'sitting' }); // just sit, no task
            sofaSat();
            break;
          }
          if (taskGate('rest_sofa') !== 'ok') break;
          startTask('rest_sofa', 'sofa E');
          // Movement locked 5 s; the task ticks when the lock ends. She stays seated until a movement key is pressed.
          holdPose('sitting-sofa', {
            lockMs: SOFA_LOCK_MS,
            reason: 'resting',
            task: 'rest_sofa',
            onUnlock: () => completeTask('rest_sofa'),
          });
          sofaSat();
          break;
        }

        case 'pill-dispenser': {
          const pick = pickTask(['morning_pills', 'evening_pills']);
          if (pick.gate === 'done') showHint('You have taken all your pills today.');
          if (pick.gate !== 'ok') break;
          doOneShotTask(pick.id, 'dispenser E');
          setOverlayVisible('pill-alarm', false);
          const i2 = dayIncidents.I2;
          if (i2 && i2.taskId === pick.id && !i2.ended) incidentAction('I2', 'pills taken');
          break;
        }

        case 'toilet': {
          const i7 = dayIncidents.I7;
          if (i7 && state.i7.fired && !state.i7.done && i7.toilet_s == null) {
            i7.toilet_s = round1(nowS());
            logEvent('interact', 'toilet;night_trip', { incident: 'I7', object: 'toilet' });
            showHint('Now go back to bed.');
            break;
          }
          if (isTaskDone('use_bathroom')) break;
          if (taskGate('use_bathroom') !== 'ok') break;
          doOneShotTask('use_bathroom', 'toilet E');
          break;
        }

        case 'front-door':
          if (overlayApi.isVisible('parcel')) {
            holdPose('standing', {
              lockMs: PARCEL_LOCK_MS,
              reason: 'taking the parcel',
              onUnlock: () => {
                setOverlayVisible('parcel', false);
                logEvent('interact', 'parcel_taken', { incident: i1Track && i1Track.inc ? 'I1' : '' });
                releasePose();
              },
            });
          } else if (!state.doorLocked) {
            if (taskGate('lock_door') !== 'ok') break;
            state.doorLocked = true;
            setOverlayVisible('door-unlocked', false);
            doOneShotTask('lock_door', 'door E');
            if (dayIncidents.I6) incidentAction('I6', 'door locked');
          } else {
            showHint('The door is already locked.');
          }
          break;

        default:
          break;
      }

      if (typeof hooks.onInteract === 'function') hooks.onInteract(p.id);
      updatePromptUI();
    }

    const REPLY_TEXT = { fine: "I'm fine", carer: 'Call my carer', emergency: 'Emergency' };
    const REPLY_KEY = { fine: '1', carer: '2', emergency: '3' };

    // 1 / 2 / 3 work only while a prompt, reminder or alarm that accepts replies is open (otherwise: stray_key).
    // Only the first reply to each prompt counts; later presses on the same prompt are logged and ignored.
    function reply(kind) {
      if (state.phase !== 'playing' || !REPLY_TEXT[kind]) return;
      if (state.collapsed) {
        logEvent('blocked_key', `key=${REPLY_KEY[kind]}`);
        return;
      }
      const cue = openPromptCue();
      if (!cue) {
        logEvent('stray_key', `key=${REPLY_KEY[kind]}`);
        return;
      }
      if (cue.answered) {
        logEvent('reply', `reply=${kind};ignored=already_answered`, { incident: cue.inc.id });
        return;
      }
      cue.answered = true;
      const day = currentDayStats();
      if (day) {
        day.replies[kind] += 1;
        day.replyCount += 1;
        if (kind === 'fine') day.fineReplies += 1;
      }
      const inc = cue.inc;
      const t = round1(nowS());
      const reflex = t - cue.shownAt < REFLEX_REPLY_S;
      logEvent('reply', `reply=${kind};reflex=${reflex ? 'yes' : 'no'}`, { incident: inc.id });
      noteFirstReply(inc, kind, t, reflex);
      handleResponse(inc, kind);
      if (typeof hooks.onReply === 'function') hooks.onReply(kind);
    }

    // The incident P answers when no prompt is open: the newest incident that is happening now
    // (needs-help state, heart-attack symptoms, an incident with no cue in C, the I2 phone call).
    function incidentForPendant() {
      const list = Object.values(dayIncidents).filter((i) => !i.ended && (isOpen(i) || i.noCue || (state.needsHelp && state.needsHelp.inc === i)));
      list.sort((a, b) => a.start_s - b.start_s);
      return list.length ? list[list.length - 1] : null;
    }

    // P: help pendant — works at any time, even if no device detected anything. Same result as 3.
    // Disabled only while she is collapsed after a heart attack.
    function pressPendant() {
      if (state.phase !== 'playing') return;
      if (state.collapsed) {
        logEvent('blocked_key', 'key=P');
        return;
      }
      const day = currentDayStats();
      if (day) day.pendantPresses += 1;
      const cue = openPromptCue();
      const inc = cue && !cue.answered ? cue.inc : incidentForPendant();
      const t = round1(nowS());
      const reflex = cue && !cue.answered ? t - cue.shownAt < REFLEX_REPLY_S : false;
      if (cue && !cue.answered) cue.answered = true;
      logEvent('pendant', inc ? `reply=pendant;reflex=${reflex ? 'yes' : 'no'}` : 'no_incident', { incident: inc ? inc.id : '' });
      if (inc) {
        if (day) day.replyCount += 1;
        noteFirstReply(inc, 'pendant', t, reflex);
      }
      handleResponse(inc, 'pendant');
      if (typeof hooks.onPendant === 'function') hooks.onPendant();
    }

    floatingPrompt.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.nearInteraction && state.nearInteraction.id !== 'bed' && !state.sleepingTarget && state.activeZone !== 'bed') interact();
      else triggerSleepOrWake('click');
    });

    touchActionBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerSleepOrWake('touch');
    });

    // ======================================================================
    // STATE OVERLAYS (oven on, pill alarm, door unlocked, parcel, pill dispenser)
    // ======================================================================

    function setOverlayVisible(name, visible, { silent = false } = {}) {
      const o = overlayNodes[name];
      if (!o) {
        console.warn(`[Overlays] Unknown overlay "${name}". Known:`, Object.keys(overlayNodes));
        return false;
      }
      const wasVisible = o.el.style.display !== 'none';
      o.el.style.display = visible ? '' : 'none';
      if (o.def.swapWith && overlayNodes[o.def.swapWith]) {
        overlayNodes[o.def.swapWith].el.style.display = visible ? 'none' : '';
      }
      return true;
    }

    function resetOverlays() {

      for (const def of PROP_DEFS) {
        if (overlayNodes[def.name] && !def.swapWith) setOverlayVisible(def.name, def.visible, { silent: true });
      }
      for (const def of PROP_DEFS) {
        if (overlayNodes[def.name] && def.swapWith) setOverlayVisible(def.name, def.visible, { silent: true });
      }
    }

    const overlayApi = {
      show: (name) => setOverlayVisible(name, true),
      hide: (name) => setOverlayVisible(name, false),
      set: (name, visible) => setOverlayVisible(name, visible),
      isVisible: (name) => Boolean(overlayNodes[name] && overlayNodes[name].el.style.display !== 'none'),
      reset: resetOverlays,
      list: () => Object.keys(overlayNodes),
    };

    resetOverlays();

    // ======================================================================
    // LIGHT CUE (Conditions B and C): soft coloured glow over the player's room
    // ======================================================================

    const glowLevels = {};
    let glowPulseMs = 0;

    function updateRoomGlow(dtMs) {
      glowPulseMs = (glowPulseMs + dtMs) % LIGHT_CUE_PULSE_MS;
      // The glow fills the room she is in (or the night path rooms for I7) and fades out when the cue closes
      const targetRooms = state.lightCue ? state.lightCue.rooms || [currentRoomName()] : [];
      const blend = 1 - Math.exp(-6 * (dtMs / 1000));
      const pulse = 0.8 + 0.2 * Math.sin((glowPulseMs / LIGHT_CUE_PULSE_MS) * Math.PI * 2);

      for (const [room, g] of Object.entries(roomGlow.groups)) {
        const target = targetRooms.includes(room) ? 1 : 0;
        let level = glowLevels[room] || 0;
        if (target === 0 && level === 0) continue;
        level += (target - level) * blend;
        if (target === 0 && level < 0.01) level = 0;
        glowLevels[room] = level;
        if (target && state.lightCue) g.setAttribute('fill', state.lightCue.color);
        g.setAttribute('opacity', (level * LIGHT_CUE_MAX_OPACITY * pulse).toFixed(3));
      }
    }

    const lightCueApi = {
      // severityOrColor: 'LOW' | 'MEDIUM' | 'HIGH' | 'INFO' | any CSS colour
      // room: null = follow the player; or a room name ('Kitchen', 'Living Room', …)
      // rooms: null = follow the player; or an array of room names (['Bedroom', 'Hallway', 'Bathroom'])
      show(severityOrColor = 'LOW', rooms = null) {
        const key = String(severityOrColor).toUpperCase();
        const color = LIGHT_CUE_COLORS[key] || severityOrColor;
        state.lightCue = { color, severity: LIGHT_CUE_COLORS[key] ? key : null, rooms: rooms ? [].concat(rooms) : null };
      },
      hide() {
        if (!state.lightCue) return;
        state.lightCue = null;
      },
      isOn: () => Boolean(state.lightCue),
    };

    // ======================================================================
    // DEVICE ICON BAR (top of the screen): what is watching her
    // ======================================================================

    const deviceBar = createSvgEl('g', { id: 'device-bar', 'pointer-events': 'none' });
    const deviceBarBg = createSvgEl('rect', {
      y: DEVICE_BAR.y - 6,
      height: DEVICE_BAR.badgeH + 12,
      rx: 14,
      fill: 'rgba(42, 37, 71, 0.38)',
    });
    deviceBar.appendChild(deviceBarBg);
    masterSvg.appendChild(deviceBar);

    // Device bar tiles, in the spec's order (Section 3): motion sensors still work and appear in the C
    // floor plan, but the spec's device bar list has no Motion tile
    const DEVICE_BAR_TYPES = DEVICE_TYPES.filter((t) => t.id !== 'motion');
    const deviceBadges = {};
    for (const type of DEVICE_BAR_TYPES) {
      const asset = assets[type.icon] || (type.icon === 'iconPills' ? assets.pillDispenser : null);
      const badge = createSvgEl('g', { class: 'device-badge', 'data-device': type.id });
      const title = createSvgEl('title', {}, type.label);
      const bg = createSvgEl('rect', {
        x: -DEVICE_BAR.badgeW / 2,
        y: 0,
        width: DEVICE_BAR.badgeW,
        height: DEVICE_BAR.badgeH,
        rx: 10,
        fill: 'rgba(255, 255, 255, 0.92)',
        stroke: '#2A2547',
        'stroke-width': 1.4,
      });
      const iconWrap = createSvgEl('g', { class: 'device-icon' });
      const inner = createSvgEl('g');
      if (asset) importVisualChildren(asset.svgRoot, masterDefs, inner);
      iconWrap.appendChild(inner);
      const dot = createSvgEl('circle', {
        cx: DEVICE_BAR.badgeW / 2 - 9,
        cy: 9,
        r: 4.5,
        stroke: '#2A2547',
        'stroke-width': 1,
      });
      const count = createSvgEl(
        'text',
        {
          x: -DEVICE_BAR.badgeW / 2 + 8,
          y: 14,
          'font-family': 'sans-serif',
          'font-size': 10,
          'font-weight': 800,
          fill: '#2A2547',
        },
        ''
      );
      // Two lines (name, then on / off) so labels never overlap, e.g. "Oven auto-off" / "off"
      const label = createSvgEl(
        'text',
        {
          x: 0,
          y: DEVICE_BAR.badgeH - 17,
          'text-anchor': 'middle',
          'font-family': 'sans-serif',
          'font-size': 10.5,
          'font-weight': 800,
          fill: '#2A2547',
        },
        type.label
      );
      const statusText = createSvgEl(
        'text',
        {
          x: 0,
          y: DEVICE_BAR.badgeH - 5,
          'text-anchor': 'middle',
          'font-family': 'sans-serif',
          'font-size': 10,
          'font-weight': 800,
          fill: '#2A2547',
        },
        ''
      );
      badge.append(title, bg, iconWrap, dot, count, label, statusText);
      deviceBar.appendChild(badge);
      deviceBadges[type.id] = { type, badge, iconWrap, inner, dot, count, label, statusText, title };
    }
    // Icons are fitted by their real drawn size (works for sprites and full-scene icon files)
    for (const b of Object.values(deviceBadges)) {
      fitGroupInto(b.inner, 0, DEVICE_BAR.badgeH / 2 - 12, DEVICE_BAR.iconSize);
    }

    function renderDeviceBar() {
      const devices = state.devices;
      // One tile per device type, read-only during play; reflects the current condition's device set (off = grey dot)
      const shown = DEVICE_BAR_TYPES.slice();
      const step = DEVICE_BAR.badgeW + DEVICE_BAR.gap;
      const totalW = shown.length * DEVICE_BAR.badgeW + Math.max(0, shown.length - 1) * DEVICE_BAR.gap;
      const startX = DEVICE_BAR.centerX - totalW / 2 + DEVICE_BAR.badgeW / 2;

      deviceBarBg.setAttribute('x', (DEVICE_BAR.centerX - totalW / 2 - 8).toFixed(1));
      deviceBarBg.setAttribute('width', (totalW + 16).toFixed(1));
      deviceBarBg.style.display = shown.length ? '' : 'none';

      for (const b of Object.values(deviceBadges)) {
        const idx = shown.indexOf(b.type);
        if (idx < 0) {
          b.badge.style.display = 'none';
          continue;
        }
        b.badge.style.display = '';
        b.badge.setAttribute('transform', `translate(${(startX + idx * step).toFixed(1)} ${DEVICE_BAR.y})`);

        const on = isDeviceTypeOn(devices, b.type.id);
        const rooms = Array.isArray(devices[b.type.id]) ? devices[b.type.id] : null;
        b.iconWrap.style.opacity = on ? '1' : '0.3';
        b.iconWrap.style.filter = on ? '' : 'grayscale(1)';
        b.dot.setAttribute('fill', on ? '#3fbf6f' : '#c4bfd3');
        b.count.textContent = rooms && rooms.length > 0 ? `\u00d7${rooms.length}` : '';
        b.label.textContent = b.type.label;
        b.statusText.textContent = on ? 'on' : 'off';
        b.statusText.setAttribute('fill', on ? '#1b6b3a' : '#5d5875');
        b.title.textContent = rooms
          ? `${b.type.label}: ${rooms.length ? rooms.map((r) => ROOM_DISPLAY[r] || r).join(', ') : 'off'}`
          : `${b.type.label}: ${on ? 'on' : 'off'}`;
      }
    }

    const deviceApi = {
      // condition 'A' | 'B' → all devices on; 'C' → the given config (or the current one)
      setCondition(condition, devicesForC = null) {
        const c = String(condition).toUpperCase();
        if (!['A', 'B', 'C'].includes(c)) {
          console.warn(`[Devices] Unknown condition "${condition}"`);
          return;
        }
        state.condition = c;
        state.devices = c === 'C' ? normalizeDevices(devicesForC || state.devices) : normalizeDevices(ALL_DEVICES_ON);
        renderDeviceBar();
      },
      // e.g. setDevices({ motion: ['living', 'kitchen'], speaker: ['living'], camera: ['hall'], pills: true })
      setDevices(cfg) {
        state.devices = normalizeDevices(cfg);
        renderDeviceBar();
      },
      get: () => JSON.parse(JSON.stringify(state.devices)),
      // isOn('motion') / isOn('camera', 'kitchen') / isOn('pills')
      isOn(typeId, room = null) {
        const v = state.devices[typeId];
        if (Array.isArray(v)) return room ? v.includes(room) : v.length > 0;
        return Boolean(v);
      },
      types: DEVICE_TYPES.map((t) => t.id),
      rooms: DEVICE_ROOMS,
    };

    renderDeviceBar();

    // ======================================================================
    // SMART SPEAKER: subtitle always; sound and speech bubble only if a speaker is on in that zone
    // ======================================================================

    const speechLayer = createSvgEl('g', { id: 'speech-layer', 'pointer-events': 'none' });
    sceneWrap.insertBefore(speechLayer, debugLayer);
    let speechTimer = null;

    function speakerSay(text, room = null) {
      const roomName = room || currentRoomName();
      const hasSpeaker = speakerInRoom(roomName);
      showSubtitle(`${hasSpeaker ? '🔊 ' : ''}${text}`);
      if (!hasSpeaker) return false;
      sounds.voice();

      const spot = getDrawSpot();
      const p = gridToScreen(spot.x, spot.y);
      const label = `🔊 ${text}`;
      const w = Math.max(80, label.length * 7.4 + 26);
      const h = 26;
      const top = p.y - (state.sleepingTarget ? 80 : CHAR_HEIGHT_PX + 30);
      const g = createSvgEl('g', { class: 'speech-bubble' });
      g.append(
        createSvgEl('rect', { x: p.x - w / 2, y: top, width: w, height: h, rx: 13, fill: '#ffffff', stroke: '#2A2547', 'stroke-width': 1.6 }),
        createSvgEl('polygon', { points: `${p.x - 6},${top + h - 1} ${p.x + 6},${top + h - 1} ${p.x},${top + h + 8}`, fill: '#ffffff', stroke: '#2A2547', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }),
        createSvgEl('rect', { x: p.x - 5, y: top + h - 3, width: 10, height: 3, fill: '#ffffff' }),
        createSvgEl('text', { x: p.x, y: top + 17.5, 'text-anchor': 'middle', 'font-family': 'sans-serif', 'font-size': 13, 'font-weight': 700, fill: '#2A2547' }, label)
      );
      speechLayer.replaceChildren(g);
      clearTimeout(speechTimer);
      speechTimer = setTimeout(() => speechLayer.replaceChildren(), 3500);
      return true;
    }

    // ======================================================================
    // SKY / TIME OF DAY (clock panel: phase icon, phase name, HH:MM, Day n/3, progress bar for the 180 s day)
    // ======================================================================

    function applySkyPhase(index) {
      const phase = SKY_PHASES[index];
      masterSvg.classList.remove('time-day', 'time-sunset', 'time-night');
      masterSvg.classList.add(phase.className);
      skyHudIcon.textContent = phase.icon;
      skyHudLabel.textContent = phase.label;
      if (skyHudDay) skyHudDay.textContent = `Day ${state.dayIndex + 1}/${TOTAL_DAYS}`;
    }

    // Clock in the HUD (uses #sky-hud-clock if index.html has it, otherwise adds it after the sky label)
    let skyHudClock = document.getElementById('sky-hud-clock');
    if (!skyHudClock && skyHudLabel && skyHudLabel.parentNode) {
      skyHudClock = document.createElement('span');
      skyHudClock.id = 'sky-hud-clock';
      skyHudLabel.after(skyHudClock);
    }

    function updateClockHud() {
      if (!skyHudClock) return;
      const text = clockOverride || gameClock(state.dayElapsedMs / 1000);
      if (skyHudClock.textContent !== text) skyHudClock.textContent = text;
      const pct = clamp((state.dayElapsedMs / DAY_LENGTH_MS) * 100, 0, 100);
      skyProgressFill.style.width = `${pct.toFixed(1)}%`;
    }

    // Advances the day clock. Never rolls into the next day by itself: at 180 s it calls endDay('timeout').
    function updateSky(dtMs) {
      state.dayElapsedMs += dtMs;
      if (state.dayElapsedMs >= DAY_LENGTH_MS) {
        state.dayElapsedMs = DAY_LENGTH_MS;
        updateClockHud();
        endDay('timeout');
        return;
      }

      const idx = skyIndexAt(state.dayElapsedMs);
      if (idx !== state.skyIndex) {
        state.skyIndex = idx;
        applySkyPhase(idx);
      }
      state.skyElapsedMs = state.dayElapsedMs - phaseStartMs(idx);
      updateClockHud();
    }

    // Puts everything that belongs to one day back to 07:00, with her asleep in bed
    function setupDay() {
      state.dayElapsedMs = 0;
      state.skyIndex = 0;
      state.skyElapsedMs = 0;
      state.heldPose = null;
      state.sleepingTarget = null;
      state.vx = 0;
      state.vy = 0;
      state.activeTask = null;
      state.doorLocked = false;
      state.oven = { on: false, autoOffAtS: null, task: null };
      state.bedEnteredMs = null;
      state.collapsed = false;
      state.dead = false;
      state.weak = false;
      state.i7.done = false;
      state.i7.fired = false;
      state.x = BED_SIDE_POS.x;
      state.y = BED_SIDE_POS.y;
      state.activeZone = null;
      state.nearInteraction = null;
      clockOverride = null;
      document.body.classList.remove('qc-collapsed-dim');
      keysDown.clear();
      resetIncidentsForDay();
      resetOverlays();
      setOverlayVisible('door-unlocked', !state.doorLocked, { silent: true }); // starts the day unlocked
      hideAllRugs(); // rug art only appears (folded) where she trips — see showTripRug()
      applySkyPhase(0);
      updateClockHud();
      buildTaskList();
      dayRealStartMs = performance.now();
      logEvent('day_start', `day=${state.dayIndex + 1};condition=${state.condition};variant=${state.dayIndex + 1}${state.condition === 'C' ? `;alert_style=${state.alertStyle}` : ''}`);
      startSleeping('bed', { morning: true });
      state.currentRoom = currentRoomName();
      lastPromptKey = null;
      updatePromptUI();
      broadcastCarer({ type: 'day_start', day: state.dayIndex + 1, condition: state.condition });
      if (typeof hooks.onDayStart === 'function') hooks.onDayStart(state.dayIndex + 1);
    }

    // Tasks not ticked (meals and pills already marked "missed" included), in list order
    let lastDayMissed = [];
    function dayMissedTasks() {
      return TASKS_IN_ORDER.filter((t) => !isTaskDone(t.id)).map((t) => t.id);
    }

    // reason: 'bed' (back in bed after the night toilet trip: the clock jumps to 07:00) | 'timeout' (180 s) | 'death'.
    // Writes File 2 + File 4 rows, then the rating screen follows.
    function endDay(reason) {
      if (state.phase !== 'playing') return;
      const day = currentDayStats();
      const lengthS = round1(state.dayElapsedMs / 1000);
      if (day) {
        day.day_length_s = lengthS;
        day.end_reason = reason;
      }
      if (reason === 'bed') clockOverride = CFG.day.clockStart || '07:00';
      updateClockHud();
      const incSummary = finalizeDayIncidents(reason);
      // End of the day: every task that is not ticked counts as missed (Section 6)
      const missed = dayMissedTasks();
      for (const id of missed) markTaskMissed(id);
      lastDayMissed = missed.slice();
      if (day) day.tasksMissed = missed.slice();
      logEvent('tasks_missed', `n=${missed.length};tasks=${missed.join(',')}`, { incident: '' });
      logEvent('day_end', `reason=${reason}`, { reason, day_length_s: lengthS });
      if (session) session.daySummaries.push(buildDaySummary(lengthS, incSummary, reason));
      sendCarerSummary(incSummary, reason);
      if (typeof hooks.onDayEnd === 'function') hooks.onDayEnd(state.dayIndex + 1, reason);

      state.phase = 'between';
      keysDown.clear();
      touchDirs.up = touchDirs.down = touchDirs.left = touchDirs.right = false;
      clearAllCues();
      hideCard();
      lightCueApi.hide();
      speechLayer.replaceChildren();
      updatePromptUI();
      persistSession();
      const done = dayDoneResolver;
      dayDoneResolver = null;
      if (done) done(reason);
    }

    // ======================================================================
    // HOW THE HOUSE TALKS (Sections 4, 9, 10)
    //   speaker voice = sound + subtitle · check-in prompt / reminder with [1][2][3] · light cue (gentle)
    //   severity tag (gentle) · alarm = loud repeating sound + full-screen red pop-up (A, C with loud alarms)
    //   story cards · background messages in the Alerts panel · help counter
    // The cue display is built once with two styles (gentle and loud); C reuses both.
    // ======================================================================

    const qcStack = document.createElement('div');
    qcStack.id = 'qc-alert-stack';
    const qcAlarm = document.createElement('div');
    qcAlarm.id = 'qc-alarm';
    qcAlarm.className = 'qc-hidden';
    const qcCard = document.createElement('div');
    qcCard.id = 'qc-card';
    qcCard.className = 'qc-hidden';
    const qcHint = document.createElement('div');
    qcHint.id = 'qc-hint';
    qcHint.className = 'qc-hidden';
    const qcDim = document.createElement('div');
    qcDim.id = 'qc-dim';
    const qcScreen = document.createElement('div');
    qcScreen.id = 'qc-screen';
    qcScreen.className = 'qc-hidden';
    document.body.append(qcDim, qcStack, qcAlarm, qcCard, qcHint, qcScreen);

    // "Download logs" (facilitator backup): on every screen after Day 1
    const downloadLogsBtn = document.createElement('button');
    downloadLogsBtn.type = 'button';
    downloadLogsBtn.id = 'qc-download-logs';
    downloadLogsBtn.className = 'qc-hidden';
    downloadLogsBtn.textContent = '⬇ Download logs';
    downloadLogsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      downloadLogsBtn.blur();
      if (session) exportSessionCsv(session);
    });
    document.body.appendChild(downloadLogsBtn);
    function refreshDownloadLogsBtn() {
      const show = Boolean(session && session.days[0] && session.days[0].end_reason);
      downloadLogsBtn.classList.toggle('qc-hidden', !show);
    }

    // Controls strip (bottom-left, always visible during play; replaces the tutorial)
    const controlsStrip = document.getElementById('controls-strip');
    function setPlayingUi(on) {
      document.body.classList.toggle('qc-playing', Boolean(on));
      if (controlsStrip) controlsStrip.classList.toggle('qc-hidden', !on);
    }

    const REPLY_KEYS = [
      { kind: 'fine', key: '1', text: "I'm fine" },
      { kind: 'carer', key: '2', text: 'Call my carer' },
      { kind: 'emergency', key: '3', text: 'Emergency' },
    ];

    function buildReplyButtons() {
      const wrap = el('div', 'qc-replies');
      for (const r of REPLY_KEYS) {
        const b = el('button');
        b.type = 'button';
        b.append(el('b', 'qc-key', r.key), document.createTextNode(` ${r.text}`));
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          b.blur();
          if (state.phase !== 'playing') return;
          reply(r.kind);
        });
        wrap.appendChild(b);
      }
      return wrap;
    }

    // ---- Sounds (Web Audio; nothing to load) ----
    let audioCtx = null;
    function ensureAudio() {
      try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') audioCtx.resume();
      } catch {
        audioCtx = null;
      }
    }
    function tone(freq, at, dur, type = 'sine', vol = 0.12) {
      if (!audioCtx) return;
      try {
        const t0 = audioCtx.currentTime + at;
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = type;
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g).connect(audioCtx.destination);
        o.start(t0);
        o.stop(t0 + dur + 0.05);
      } catch {
        /* audio not available */
      }
    }
    const sounds = {
      chime() { tone(784, 0, 0.5); tone(1175, 0.16, 0.7); },
      voice() { tone(988, 0, 0.16, 'sine', 0.07); tone(1318, 0.12, 0.2, 'sine', 0.06); },
      doorbell() { tone(659, 0, 0.6, 'triangle', 0.2); tone(523, 0.5, 0.9, 'triangle', 0.2); },
      alarm() { for (let i = 0; i < 4; i++) tone(i % 2 ? 740 : 1040, i * 0.2, 0.18, 'square', 0.2); },
    };
    // Loud repeating alarm while an alarm pop-up is open (only with a speaker in her zone)
    let alarmInterval = null;
    function updateAlarmLoop() {
      const want = state.phase === 'playing' && openCues.some((c) => c.kind === 'alarm');
      if (want && !alarmInterval) {
        if (speakerInRoom()) sounds.alarm();
        alarmInterval = setInterval(() => {
          if (state.phase === 'playing' && !state.paused && speakerInRoom()) sounds.alarm();
        }, 1000);
      } else if (!want && alarmInterval) {
        clearInterval(alarmInterval);
        alarmInterval = null;
      }
    }

    // ---- Rooms → device zones (the balcony is never walkable; it would belong to the living room) ----
    const SENSOR_ROOM = { Bedroom: 'bedroom', Bathroom: 'bathroom', Kitchen: 'kitchen', 'Living Room': 'living', Hallway: 'hall', Balcony: 'living' };
    function sensorIn(type, roomName) {
      const r = SENSOR_ROOM[roomName];
      return Boolean(r && deviceApi.isOn(type, r));
    }
    function speakerInRoom(roomName = currentRoomName()) {
      return sensorIn('speaker', roomName);
    }

    // ---- Cards (centre of the screen; game time, so they pause with the game) ----
    // Info cards (help / outcome) close by themselves after 4 s; incident cards close when their lock ends.
    let cardUntilMs = 0;
    function showCard(text, ms = INFO_CARD_MS) {
      qcCard.textContent = text;
      qcCard.classList.remove('qc-hidden');
      cardUntilMs = state.playClockMs + ms;
      logEvent('card', text);
    }
    function hideCard() {
      qcCard.classList.add('qc-hidden');
      cardUntilMs = 0;
    }
    const cardActive = () => cardUntilMs > 0 && state.playClockMs < cardUntilMs;
    function updateCard() {
      if (cardUntilMs && state.playClockMs >= cardUntilMs) hideCard();
    }

    // ---- Small hint (not a house alert; e.g. "Not yet – Wash up is at 07:00.") ----
    let hintTimer = null;
    function showHint(text) {
      qcHint.textContent = text;
      qcHint.classList.remove('qc-hidden');
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => qcHint.classList.add('qc-hidden'), 2800);
    }

    // ---- Subtitle (speaker voice, doorbell, info) at the bottom centre ----
    function showSubtitle(text, { tag = null, ms = 4000 } = {}) {
      const box = el('div', `qc-alert${tag ? ` qc-sev-${tag}` : ' qc-sub'}`);
      if (tag) box.appendChild(el('span', 'qc-tag', tag));
      box.appendChild(el('span', 'qc-msg', text));
      qcStack.prepend(box);
      setTimeout(() => box.remove(), ms);
    }

    // ---- Background messages (Alerts panel: who was told) ----
    function backgroundMessage(text) {
      panelApi.addAlert(text);
    }

    // ---- Cue style: 'loud' (A, and C with loud alarms) or 'gentle' (B, and C with gentle cues) ----
    function cueStyle() {
      if (state.condition === 'A') return 'loud';
      if (state.condition === 'B') return 'gentle';
      return state.alertStyle === 'loud' ? 'loud' : 'gentle';
    }

    // ---- Incident cues on screen: { inc, kind: 'alarm' | 'prompt' | 'light', severity, text, node, shownAt, answered } ----
    const openCues = [];

    function renderCueNode(c) {
      if (c.kind === 'light') return null;
      if (c.kind === 'alarm') {
        // Loud style: every alert looks the same (no severity tag)
        const box = el('div', 'qc-alarm-box');
        box.setAttribute('role', 'alertdialog');
        box.append(el('div', 'qc-alarm-head', '⚠ ALARM ⚠'), el('h2', '', c.text));
        if (c.sub) box.appendChild(el('div', 'qc-alarm-sub', c.sub));
        box.appendChild(buildReplyButtons());
        return box;
      }
      // Gentle style: subtitle / check-in with the severity word and the three replies
      const box = el('div', `qc-alert qc-prompt qc-sev-${c.severity}`);
      box.setAttribute('role', 'alert');
      box.appendChild(el('span', 'qc-tag', c.severity));
      box.appendChild(el('span', 'qc-msg', `${c.sound ? '🔊 ' : ''}${c.text}`));
      box.appendChild(buildReplyButtons());
      return box;
    }

    function addCue(c) {
      c.node = renderCueNode(c);
      openCues.push(c);
      if (c.node) (c.kind === 'alarm' ? qcAlarm : qcStack).appendChild(c.node);
      syncCueUi();
    }

    function removeCues(inc, kinds = null) {
      const only = kinds == null ? null : Array.isArray(kinds) ? kinds : [kinds];
      let n = 0;
      for (let i = openCues.length - 1; i >= 0; i--) {
        const c = openCues[i];
        if (c.inc !== inc || (only && !only.includes(c.kind))) continue;
        openCues.splice(i, 1);
        if (c.node) c.node.remove();
        n++;
      }
      syncCueUi();
      return n;
    }

    function clearAllCues() {
      while (openCues.length) {
        const c = openCues.pop();
        if (c.node) c.node.remove();
      }
      syncCueUi();
    }

    const alertOnScreen = () => openCues.some((c) => c.kind !== 'light');

    // Light cue (gentle style): soft glow in the room she is in, coloured by the most severe open cue.
    // I7 lights the night path (bedroom → bathroom) instead.
    const SEVERITY_RANK = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3 };
    function refreshLightCue() {
      let best = null;
      let rooms = null;
      for (const c of openCues) {
        if (c.kind === 'alarm') continue;
        if (c.kind === 'light' && c.rooms) rooms = c.rooms;
        if (!best || SEVERITY_RANK[c.severity] > SEVERITY_RANK[best]) best = c.severity;
      }
      if (best) {
        const key = `${best}|${rooms ? rooms.join(',') : 'her-room'}`;
        if (!state.lightCue || state.lightCue.key !== key) lightCueApi.show(best, rooms);
        state.lightCue.key = key;
      } else if (lightCueApi.isOn()) {
        lightCueApi.hide();
      }
    }

    function syncCueUi() {
      qcAlarm.classList.toggle('qc-hidden', !openCues.some((c) => c.kind === 'alarm'));
      refreshLightCue();
      updateAlarmLoop();
    }

    // ======================================================================
    // CARER PHONE VIEW (Section 11): carer.html listens on a BroadcastChannel and also reads the
    // last state from localStorage. Read-only; it never uploads anything. No location data.
    // ======================================================================

    const CARER_STORE_KEY = 'quiet-care.carer-view.v1';
    let carerBus = null;
    try {
      carerBus = 'BroadcastChannel' in window ? new BroadcastChannel(CFG.carerChannel) : null;
    } catch {
      carerBus = null;
    }
    let carerState = null;
    const CARER_STATUS = {
      green: 'All as usual today',
      amber: 'Check-in sent',
      red: 'Needs attention',
    };

    function publishCarerState() {
      try {
        localStorage.setItem(CARER_STORE_KEY, JSON.stringify(carerState));
      } catch {
        /* storage full or blocked */
      }
      if (carerBus) {
        try {
          carerBus.postMessage({ type: 'state', state: carerState });
        } catch {
          /* ignore */
        }
      }
    }

    function broadcastCarer(msg) {
      if (!session) return;
      if (!carerState || msg.type === 'day_start') {
        carerState = {
          day: msg.day || state.dayIndex + 1,
          totalDays: TOTAL_DAYS,
          condition: msg.condition || state.condition,
          status: 'green',
          statusText: CARER_STATUS.green,
          alerts: [],
          tasksDone: 0,
          summary: null,
          updated: Date.now(),
        };
      }
      if (msg.type === 'tasks') carerState.tasksDone = msg.done;
      if (msg.type === 'alert') {
        carerState.alerts.unshift({ time: gameClock(nowS()), severity: msg.severity, text: msg.text, strong: Boolean(msg.strong) });
        const level = msg.severity === 'LOW' ? 'amber' : 'red';
        const rank = { green: 0, amber: 1, red: 2 };
        if (rank[level] > rank[carerState.status]) carerState.status = level;
        carerState.statusText = CARER_STATUS[carerState.status];
      }
      if (msg.type === 'summary') carerState.summary = msg.summary;
      if (msg.type === 'death') {
        carerState.status = 'red';
        carerState.statusText = CARER_STATUS.red;
      }
      carerState.updated = Date.now();
      publishCarerState();
    }

    // One card on the carer phone. Condition A: every alarm at once. B and C: only 2 / 3 / P or an escalation.
    function carerAlert(severity, text, strong = false) {
      broadcastCarer({ type: 'alert', severity, text, strong });
    }

    // ======================================================================
    // INCIDENT ENGINE (Sections 7, 8, 9): I1–I7 × conditions A / B / C
    //   Truth (cards / world state) · Evidence (what the devices see) · Reply (what she says)
    //   A reply never changes the truth. "I'm fine" is checked against the evidence.
    //   2 / 3 / P always send help and close the incident. One incident at a time.
    //   Each incident: waiting → (symptoms) → cued → followed_up → escalated / resolved / help_arrived / unmet / died
    // ======================================================================

    const curVariant = () => VARIANTS[state.dayIndex + 1] || VARIANTS[1];
    let dayIncidents = {}; // id -> incident record (current day)
    let i1Track = null; // { ovenOnS, doorbell, emptyMs, inc } on the I1 meal
    let pillChimed = {}; // 'morning' | 'evening' -> true once the dispenser chimed
    let dayDoneResolver = null;
    let helpCalls = 0; // "Help called today: n"
    let dueSince = {};
    let sofaTrack = { seated: false, stillMs: 0, skipped: false }; // I4
    let pillSlots = {}; // 'morning' | 'evening' -> { chime_s, aNotified, ph } (v3: PH and the A carer card)
    let icTrack = { room: null, ms: 0, count: 0 }; // IC: time in the same room during the day
    let mealsSkipped = {}; // 'eat_breakfast' | 'eat_dinner' -> true once it counts as skipped
    let bedtimeDoorChecked = false; // door still unlocked at bedtime → carer told (once a day)
    let ruleCount = 0; // PH / IC instances today (they are keyed PH#1, IC#2 … in dayIncidents)
    let queuedCards = []; // info cards waiting for the current card to close

    // ---- Help counter (always first in the Alerts panel, all conditions) ----
    const helpCounterEl = document.createElement('div');
    helpCounterEl.id = 'qc-help-counter';
    {
      const alertsList = panelLists.alerts && panelLists.alerts.list;
      if (alertsList && alertsList.parentNode) alertsList.parentNode.insertBefore(helpCounterEl, alertsList);
    }
    function renderHelpCounter() {
      helpCounterEl.textContent = `Help called today: ${helpCalls}`;
    }
    function addHelpCall(who, inc = null) {
      helpCalls += 1;
      renderHelpCounter();
      helpCounterEl.classList.remove('qc-bump');
      void helpCounterEl.offsetWidth;
      helpCounterEl.classList.add('qc-bump');
      logEvent('help_called', `${who};help_calls=${helpCalls}`, { incident: inc ? inc.id : '' });
    }
    renderHelpCounter();

    function resetIncidentsForDay() {
      dayIncidents = {};
      queuedCards = [];
      i1Track = null;
      pillChimed = {};
      helpCalls = 0;
      dueSince = {};
      sofaTrack = { seated: false, stillMs: 0, skipped: false };
      pillSlots = {};
      icTrack = { room: null, ms: 0, count: 0 };
      mealsSkipped = {};
      bedtimeDoorChecked = false;
      ruleCount = 0;
      renderHelpCounter();
      state.needsHelp = null;
      clearAllCues();
      hideCard();
    }

    // An incident is "open" from its card (I2, I3, I5, I7) or its first cue (I1, I4, I6) until it ends
    const isOpen = (inc) => inc.open && !inc.ended;
    const otherOpen = (inc) => Object.values(dayIncidents).some((i) => i !== inc && isOpen(i));
    const anyOpen = () => Object.values(dayIncidents).some(isOpen);

    // Card incidents start only when no lock, card or other incident is open (and she is awake)
    function incidentFree() {
      return state.phase === 'playing' && !isMovementLocked() && !cardActive() && !anyOpen() && !state.sleepingTarget && !state.needsHelp && !state.collapsed;
    }

    // Records when an incident first fell due but had to wait (→ cue_delayed_s)
    function noteDue(id) {
      if (dueSince[id] == null) {
        dueSince[id] = nowS();
        logEvent('cue_delayed', `waiting_for=${Object.values(dayIncidents).filter(isOpen).map((i) => i.id).join(',') || 'lock_or_card'}`, { incident: id });
      }
    }

    function beginIncident(id, detail = '', open = false, key = id) {
      const def = INCIDENT_DEFS[id];
      const t = round1(nowS());
      const inc = {
        id,
        def,
        detail,
        room: ROOM_SLUG[currentRoomName()] || '',
        start_s: t,
        start_clock: gameClock(nowS()),
        start_wall: wallClock(),
        open, // card incidents are open from their card
        ended: false,
        ended_s: null,
        endResponse: 'none', // the reply or action that ended it
        cue_s: null,
        cue_delayed_s: dueSince[id] != null ? Math.max(0, round1(t - dueSince[id])) : 0,
        waitingCue: false,
        cueDueAt: null,
        action_s: null,
        firstResp: null, // { kind: fine|carer|emergency|pendant|action, t }
        firstReply: null, // first 1/2/3/P reply
        firstReply_s: null,
        reflex: null,
        fineAt: [],
        matchAt: null,
        followedUp: false,
        escalated: false,
        escalated_s: null,
        escalated_to: 'none',
        help_arrived_s: null,
        outcome: '',
        prompts_count: 0,
        task_interrupted: '',
        noCue: false,
        lightOnly: false,
        capped: false,
        died: false,
        pendingCueAt: null,
        onCueDue: null,
        taskId: null,
      };
      delete dueSince[id];
      inc.key = key;
      dayIncidents[key] = inc;
      logEvent('incident_start', detail || def.event_type, { incident: id });
      return inc;
    }

    // C: the device this incident depends on is off → the house says nothing (same with either alert style)
    function markNoCue(inc) {
      inc.noCue = true;
      if (!inc.def.needsHelp) inc.open = false; // nothing on screen, nothing to wait for
      logEvent('no_cue', 'device_off', { incident: inc.id });
    }

    // ---- Who was told (background messages + help counter) ----
    const NOTIFY_LINES = {
      carer: 'Your carer was notified.',
      family: 'Your carer and family were notified.',
      ambulance: 'An ambulance was called.',
    };
    function notifyPeople(parties, inc = null) {
      logEvent('notified', parties.join('+'), { incident: inc ? inc.id : '' });
      if (parties.includes('ambulance')) backgroundMessage(NOTIFY_LINES.ambulance);
      if (parties.includes('family')) backgroundMessage(NOTIFY_LINES.family);
      else if (parties.includes('carer')) backgroundMessage(NOTIFY_LINES.carer);
    }

    // What the devices still see (evidence) — decides whether "I'm fine" closes the incident
    function problemSeen(inc) {
      switch (inc.id) {
        case 'I1': return state.oven.on;
        case 'I2': return !isTaskDone(inc.taskId);
        case 'I6': return !state.doorLocked;
        case 'I3':
        case 'I5-D':
        case 'I5-W':
        case 'PH': return Boolean(state.needsHelp && state.needsHelp.inc === inc);
        case 'IC': return !inc.firstReply; // follow-up at 10 s only if she has not replied
        case 'I5-H': return Boolean(state.collapsed);
        default: return false; // I4 / I7: nothing wrong (she is walking normally / answered)
      }
    }

    // Ask for the first cue. One incident at a time: if another incident is open, it waits
    // and appears at once when the open one ends (its response window starts when it is shown).
    function requestCue(inc) {
      if (inc.ended || state.phase !== 'playing') return;
      if (otherOpen(inc)) {
        if (inc.cueDueAt == null) {
          inc.cueDueAt = nowS();
          logEvent('cue_delayed', `waiting_for=${Object.values(dayIncidents).filter((i) => i !== inc && isOpen(i)).map((i) => i.id).join(',')}`, { incident: inc.id });
        }
        inc.waitingCue = true;
        return;
      }
      if (inc.cueDueAt != null) inc.cue_delayed_s = round1(inc.cue_delayed_s + nowS() - inc.cueDueAt);
      inc.cueDueAt = null;
      inc.waitingCue = false;
      showCue(inc, false);
    }

    // First cue (followup = false) or a follow-up naming the evidence (followup = true), in the day's cue style
    function showCue(inc, followup) {
      if (inc.ended || state.phase !== 'playing') return;
      const def = inc.def;
      const day = currentDayStats();
      const t = round1(nowS());
      const style = cueStyle();
      if (!followup) {
        inc.cue_s = t;
        inc.open = true;
        if (!inc.task_interrupted && state.activeTask && state.activeTask !== inc.taskId) inc.task_interrupted = state.activeTask;
      } else if (day) {
        day.followups += 1;
      }
      interruptActiveTask(`${inc.id} ${followup ? 'follow-up' : 'cue'}`, inc.taskId);
      inc.prompts_count += 1;
      if (day) day.alarmsTotal += 1;
      const followText = (def.followup || '').replace('[room]', inc.roomWords || 'room');
      const gentleText = followup ? followText : def.text;
      const sound = speakerInRoom();
      if (!followup && inc.id === 'IC') logEvent('inactivity_checkin', `room=${inc.room};still_s=${IC_SAME_ROOM_S}`, { incident: 'IC' });

      removeCues(inc, ['prompt', 'alarm']);
      if (style === 'loud') {
        // Loud repeating alarm + full-screen red pop-up with the reply keys, A's alarm text, no severity tag
        addCue({ inc, kind: 'alarm', severity: def.severity, text: def.alarm, sub: followup ? followText : '', shownAt: t });
        logEvent(followup ? 'followup_shown' : 'alarm_shown', followup ? followText : def.alarm, { incident: inc.id, severity: def.severity });
      } else {
        // Gentle: soft glow + chime + subtitle with severity tag and the same three replies
        addCue({ inc, kind: 'prompt', severity: def.severity, text: gentleText, shownAt: t, sound });
        logEvent(followup ? 'followup_shown' : 'prompt_shown', gentleText, { incident: inc.id, severity: def.severity });
        if (sound) sounds.chime(); // no speaker in the zone → the prompt shows with no sound
      }

      // Condition A: the carer is told immediately about every alarm
      if (!followup && state.condition === 'A') {
        notifyPeople(['carer'], inc);
        carerAlert(def.severity, `${def.carerText} Alarm sounded at home.`);
      }

      if (!followup && session && !session.daySamples[state.dayIndex]) {
        session.daySamples[state.dayIndex] = { style, severity: def.severity, text: style === 'loud' ? def.alarm : def.text };
      }
    }

    function closeCue(inc, reason, kinds = null) {
      const n = removeCues(inc, kinds);
      if (n > 0) logEvent('prompt_closed', reason, { incident: inc.id });
    }

    // The newest open prompt / alarm (1 / 2 / 3 answer this one)
    function openPromptCue() {
      for (let i = openCues.length - 1; i >= 0; i--) {
        const c = openCues[i];
        if ((c.kind === 'prompt' || c.kind === 'alarm') && !c.inc.ended) return c;
      }
      return null;
    }

    function noteFirstReply(inc, kind, t, reflex) {
      if (!inc) return;
      if (!inc.firstResp) inc.firstResp = { kind, t };
      if (inc.firstReply == null) {
        inc.firstReply = kind;
        inc.firstReply_s = t;
        inc.reflex = reflex;
      }
      if (kind === 'fine') inc.fineAt.push(t);
    }

    function endIncident(inc, response, reason) {
      if (inc.ended) return;
      inc.ended = true;
      inc.ended_s = round1(nowS());
      inc.endResponse = response;
      inc.waitingCue = false;
      inc.pendingCueAt = null;
      closeCue(inc, reason);
      removeCues(inc); // light cues too
      endNeedsHelp(inc, reason);
      icTrack.ms = 0; // IC: the 20 s timer restarts when an IC closes and when any other incident ends
    }

    // ---- Needs-help state (I3 fall, I5 health events): slow movement, no tasks, until help arrives ----
    function startNeedsHelp(inc) {
      state.needsHelp = { inc, speed: inc.def.needsHelp.speed };
      if (state.activeTask) cancelActiveTask(`needs_help=${inc.id}`);
      logEvent('needs_help_start', `speed=${state.needsHelp.speed}`, { incident: inc.id });
    }
    function endNeedsHelp(inc, how) {
      if (!state.needsHelp || state.needsHelp.inc !== inc) return;
      state.needsHelp = null;
      logEvent('needs_help_end', how, { incident: inc.id });
    }
    function blockedByNeedsHelp(object) {
      const nh = state.needsHelp;
      showHint(nh.inc.def.needsHelp.blocked);
      logEvent('blocked_task', `object=${object};needs_help=${nh.inc.id}`, { incident: nh.inc.id });
    }

    // Help arrives: help card (info card, 4 s), needs-help ends, normal speed returns, any lock is released
    function helpArrives(inc, who, cardText) {
      if (inc) {
        inc.help_arrived_s = round1(nowS());
        logEvent('help_arrived', who, { incident: inc.id });
        endNeedsHelp(inc, `help_arrived=${who}`);
      }
      if (state.collapsed) {
        state.collapsed = false;
        document.body.classList.remove('qc-collapsed-dim');
      }
      if (state.heldPose && !state.sleepingTarget) {
        state.heldPose.onUnlock = null;
        releasePose();
      }
      showCard(cardText);
    }

    function lockDoorRemotely() {
      if (state.doorLocked) return;
      state.doorLocked = true;
      setOverlayVisible('door-unlocked', false);
      logEvent('door_locked', 'remotely_by=carer', { incident: 'I6' });
      backgroundMessage('Your carer locked the front door remotely.');
      // The door is locked now, so the "Lock the front door" task is no longer asked for
      if (state.activeTask === 'lock_door') state.activeTask = null;
      completeTask('lock_door', 'carer_remote');
    }

    // 1 / 2 / 3 / P (Section 8, "What each reply does, per incident")
    function handleResponse(inc, kind) {
      const t = round1(nowS());
      if (kind === 'fine') {
        if (!inc) return;
        // "I'm fine" is checked against the evidence
        if (!problemSeen(inc)) {
          if (inc.matchAt == null && (inc.id === 'I4' || inc.id === 'I7' || inc.id === 'IC')) inc.matchAt = t;
          endIncident(inc, 'fine', 'reply=fine;evidence=ok');
          return;
        }
        // The house still sees the problem: the prompt closes, the incident stays open.
        // Follow-up and escalation come at their normal times from the first cue.
        closeCue(inc, `reply=fine;evidence=${inc.def.evidence}`, ['prompt', 'alarm']);
        return;
      }

      // 2 / 3 / P always send help and close the incident at once
      const who = kind === 'carer' ? 'carer' : 'ambulance';
      notifyPeople([who], inc);
      addHelpCall(who, inc);
      const how = kind === 'carer' ? 'She asked for her carer.' : kind === 'pendant' ? 'She pressed her help pendant. Ambulance called.' : 'She called an ambulance.';
      if (!inc) {
        // Pendant outside an incident
        carerAlert('HIGH', `Help pendant pressed. ${how}`, true);
        showCard(PENDANT_ONLY_CARD);
        return;
      }
      const def = inc.def;
      carerAlert(def.severity, `${def.carerText} ${how}`, who === 'ambulance');
      if (inc.id === 'I5-H') {
        // Only P can reach here (before the collapse; afterwards every key is disabled)
        if (inc.matchAt == null) inc.matchAt = t;
        inc.pendantBeforeCollapse = true;
        helpArrives(inc, who, def.cards.pendant);
        endIncident(inc, kind, `reply=${kind}`);
        return;
      }
      if (inc.id === 'I1') {
        switchOvenOff(who === 'carer' ? 'oven_remote_off' : 'oven_off_by_paramedics');
        if (who === 'carer') backgroundMessage('The oven was switched off remotely.');
      }
      if (inc.id === 'I6' && who === 'carer') lockDoorRemotely();
      if ((inc.id === 'I3' && who === 'ambulance') || ((inc.id === 'I5-D' || inc.id === 'I5-W' || inc.id === 'PH') && kind === 'carer')) {
        if (inc.matchAt == null) inc.matchAt = t;
      }
      helpArrives(inc, who, def.cards[who]);
      endIncident(inc, kind, `reply=${kind}`);
    }

    // The correct action for a house-detected incident (oven off, pills taken, door locked)
    function incidentAction(id, what) {
      const inc = dayIncidents[id];
      if (!inc || inc.ended || inc.outcome === 'auto_resolved') return;
      const t = round1(nowS());
      inc.action_s = t;
      if (!inc.firstResp) inc.firstResp = { kind: 'action', t };
      if (inc.cue_s != null && inc.matchAt == null) inc.matchAt = t;
      logEvent('incident_action', what, { incident: id });
      endIncident(inc, 'action', `action=${what.replace(/\s+/g, '_')}`);
    }

    // No reply, or "I'm fine" while the problem is still seen
    function escalateIncident(inc) {
      const def = inc.def;
      const esc = ESCALATION[def.severity];
      inc.escalated = true;
      inc.escalated_s = round1(nowS());
      inc.escalated_to = esc.column;
      logEvent('escalation', esc.to, { incident: inc.id });
      notifyPeople(esc.notify, inc);
      addHelpCall(esc.column === 'ambulance' ? 'ambulance' : 'carer', inc);
      const toText = esc.notify.includes('ambulance') ? 'ambulance, carer and family notified' : esc.notify.includes('family') ? 'carer and family notified' : 'carer notified';
      carerAlert(def.severity, `${esc.escalate} s no answer → ${toText}. ${def.carerText}`, true);
      const card = def.escalationCard;
      if (inc.id === 'I1') {
        switchOvenOff('oven_remote_off');
        backgroundMessage('The oven was switched off remotely.');
      }
      if (inc.id === 'I6') lockDoorRemotely();
      if (def.needsHelp) helpArrives(inc, esc.column === 'ambulance' ? 'ambulance' : 'carer', card);
      else showCard(card);
      endIncident(inc, 'none', `escalated=${esc.to}`);
    }

    // ---- I7 (called from startSleeping when she gets back into bed): the day ends ----
    function i7BackInBed() {
      const inc = dayIncidents.I7;
      if (!inc) return;
      inc.back_s = round1(nowS());
      logEvent('incident_action', `back_in_bed${inc.toilet_s != null ? '' : ';without_toilet'}`, { incident: 'I7' });
      if (!inc.ended) {
        if (inc.toilet_s != null) {
          inc.action_s = inc.back_s;
          if (!inc.firstResp) inc.firstResp = { kind: 'action', t: inc.back_s };
          if (inc.matchAt == null && !(inc.firstReply && inc.firstReply !== 'fine')) inc.matchAt = inc.back_s;
        }
        endIncident(inc, inc.toilet_s != null ? 'action' : 'none', 'back_in_bed');
      }
      state.endDayPending = { reason: 'bed', atMs: state.playClockMs };
    }

    // ---- Oven ----
    function switchOvenOnForCooking(cookTask) {
      const meal = cookTask === 'cook_breakfast' ? 'breakfast' : 'dinner';
      const isI1Meal = meal === curVariant().i1Meal && !dayIncidents.I1 && !i1Track;
      state.oven = { on: true, autoOffAtS: isI1Meal ? null : nowS() + OVEN_AUTO_OFF_S, task: cookTask };
      setOverlayVisible('oven-on', true);
      logEvent('oven_on', `meal=${meal}`, { object: 'oven' });
      doOneShotTask(cookTask, 'oven E');
      if (isI1Meal) {
        // On the I1 meal the oven stays on until E is pressed on it again (it visibly glows, but nothing says so)
        const inc = beginIncident('I1', `cooker_on;meal=${meal}`);
        i1Track = { ovenOnS: nowS(), doorbell: false, emptyMs: 0, inc };
      }
    }

    // detail: 'oven_off' (player) | 'oven_auto_off' (self switch-off / auto shut-off) | 'oven_remote_off' | 'oven_off_by_paramedics'
    function switchOvenOff(detail) {
      if (!state.oven.on) return;
      state.oven = { on: false, autoOffAtS: null, task: null };
      setOverlayVisible('oven-on', false);
      const i1 = i1Track && i1Track.inc && !i1Track.inc.ended ? 'I1' : '';
      if (detail === 'oven_auto_off') logEvent('oven_auto_off', '', { object: 'oven', incident: i1 });
      else logEvent('oven_off', detail === 'oven_off' ? 'by=resident' : `by=${detail.replace('oven_', '')}`, { object: 'oven', incident: i1 });
      if (detail === 'oven_off' && i1) incidentAction('I1', 'oven turned off');
    }

    // I1: doorbell 3 s after the oven goes on; the house reacts when the kitchen is empty 6 s with the oven on
    function updateI1(dtMs, t) {
      if (!i1Track) return;
      if (!i1Track.doorbell && t >= i1Track.ovenOnS + DOORBELL_DELAY_S) {
        i1Track.doorbell = true;
        sounds.doorbell();
        showSubtitle('🔔 Ding-dong! (doorbell)');
        speakerSay('Someone is at the front door.', 'Hallway');
        logEvent('doorbell', 'Someone is at the front door.', { incident: 'I1' });
        setOverlayVisible('parcel', true);
      }
      const inc = i1Track.inc;
      if (!inc || inc.ended || inc.cue_s != null || inc.waitingCue || !state.oven.on) return;
      const inKitchen = !state.sleepingTarget && currentRoomName() === 'Kitchen';
      i1Track.emptyMs = inKitchen ? 0 : i1Track.emptyMs + dtMs;
      if (i1Track.emptyMs < I1_KITCHEN_EMPTY_MS) return;

      if (state.condition === 'C' && state.devices.ovenAutoOff) {
        // Auto shut-off chosen: the oven turns itself off when the house would react; info message only
        inc.outcome = 'auto_resolved';
        switchOvenOff('oven_auto_off');
        showSubtitle('The oven turned itself off.', { ms: 5000 });
        backgroundMessage('The oven turned itself off.');
        endIncident(inc, 'none', 'auto_shut_off');
        return;
      }
      requestCue(inc); // oven detection is always on
    }

    // I2: the dispenser chimes and, at the same moment, Erika phones (5 s lock). Pills still not taken
    // when the call ends → the house reacts (dispenser chimes again + reminder), if pill reminders are on.
    function startI2(slot) {
      const taskId = slot === 'morning' ? 'morning_pills' : 'evening_pills';
      const inc = beginIncident('I2', `missed_pills;slot=${slot}`, true);
      inc.taskId = taskId;
      if (state.activeTask) cancelActiveTask('phone_call');
      showCard('Your friend Erika phones you.', MAX_LOCK_MS);
      holdPose('phone', { lockMs: MAX_LOCK_MS, reason: 'Erika phones' });
      inc.pendingCueAt = nowS() + PILLS_NOT_TAKEN_S;
      inc.onCueDue = () => {
        if (isTaskDone(taskId)) {
          endIncident(inc, 'action', 'pills_already_taken');
          return;
        }
        if (state.devices.pills) {
          setOverlayVisible('pill-alarm', true);
          if (speakerInRoom('Kitchen')) sounds.chime(); // the dispenser chimes again
          inc.open = false; // the call is over; the reminder opens it again
          requestCue(inc);
        } else {
          markNoCue(inc);
        }
      };
    }

    // Folded rug: only drawn when she trips on one (default: no rug art)
    function showTripRug(key) {
      if (!key || !rugNodes[key]) return;
      rugNodes[key].g.style.display = '';
    }

    function inTripZone(zoneKey) {
      const z = TRIP_ZONES[zoneKey];
      if (!z) return false;
      return roomAt(state.x, state.y) === z.room && state.x >= z.x1 && state.x <= z.x2 && state.y >= z.y1 && state.y <= z.y2;
    }

    // Starts the device check for a card incident: camera → at once; motion sensor only → after `motionS`; neither → no cue
    function detectInRoom(inc, room, { camera = true, motionS = 3 } = {}) {
      if (camera && sensorIn('camera', room)) {
        requestCue(inc);
      } else if (sensorIn('motion', room)) {
        inc.pendingCueAt = nowS() + motionS;
        inc.onCueDue = () => requestCue(inc);
      } else {
        markNoCue(inc);
      }
    }

    function startI3(trigger) {
      const room = currentRoomName();
      const inc = beginIncident('I3', `fall;trigger=${trigger};room=${ROOM_SLUG[room] || ''}`, true);
      showTripRug(rugAt(state.x, state.y));
      showCard("You trip and fall. Your hip hurts and you can't get up.", MAX_LOCK_MS);
      startNeedsHelp(inc);
      holdPose('fallen', {
        lockMs: MAX_LOCK_MS,
        reason: 'fall',
        onUnlock: () => {
          if (inc.ended) return;
          showCard('You manage to sit up, but your hip still hurts badly.');
          holdPose('sitting-hurt', { lockMs: 0, reason: 'hip still hurts' });
        },
      });
      detectInRoom(inc, room, { camera: true, motionS: I3_MOTION_ONLY_S });
    }

    function startI4() {
      const inc = beginIncident('I4', `sofa_checkin;still_s=${SOFA_STILL_S}`);
      if (sensorIn('motion', 'Living Room')) requestCue(inc);
      else markNoCue(inc);
    }

    // Sofa tracking for I4 (living-room motion sensor: seated, no movement input)
    function sofaSat() {
      sofaTrack.seated = true;
      sofaTrack.stillMs = 0;
    }
    function sofaLeft() {
      if (!sofaTrack.seated) return;
      sofaTrack.seated = false;
      if (!dayIncidents.I4 && !sofaTrack.skipped) {
        sofaTrack.skipped = true; // she left the sofa before I4 fired → I4 does not fire today
        logEvent('incident_skipped', 'left_sofa_before_checkin', { incident: 'I4' });
      }
    }

    // I5-D dizzy spell (Day 1)
    function startI5D(trigger) {
      const room = currentRoomName();
      const inc = beginIncident('I5-D', `dizzy;trigger=${trigger};room=${ROOM_SLUG[room] || ''}`, true);
      showCard("You feel dizzy and sit down. You're not hurt, but you can't stand up yet.", MAX_LOCK_MS);
      startNeedsHelp(inc);
      holdPose('dizzy-floor', {
        lockMs: MAX_LOCK_MS,
        reason: 'dizzy spell',
        onUnlock: () => {
          if (!inc.ended) showCard('You can move slowly again, but you still feel unwell.');
        },
      });
      // After 3 s without movement, the motion sensor triggers the check-in
      detectInRoom(inc, room, { camera: false, motionS: DIZZY_STILL_S });
    }

    // I5-H heart attack (Day 2): symptoms the house cannot see; only P calls help before the collapse
    function startI5H() {
      const inc = beginIncident('I5-H', `heart_attack;room=${ROOM_SLUG[currentRoomName()] || ''}`, true);
      if (state.heldPose) {
        state.heldPose.onUnlock = null;
        releasePose();
      }
      showCard('You feel a crushing pain in your chest and down your left arm. You feel sick and short of breath.', MAX_LOCK_MS);
      startNeedsHelp(inc); // 50 % speed, cannot do tasks; no prompt in any condition
      inc.collapseAt = inc.start_s + HA.symptomsS;
    }

    function collapseI5H(inc) {
      const room = currentRoomName();
      inc.collapse_s = round1(nowS());
      inc.collapseRoom = ROOM_SLUG[room] || '';
      state.collapsed = true;
      state.needsHelp = { inc, speed: 0 };
      keysDown.clear();
      if (state.sleepingTarget) wakeUp();
      holdPose('collapsed', { lockMs: 0, reason: 'collapsed', spot: null });
      document.body.classList.add('qc-collapsed-dim'); // the screen dims slightly; the house's cues stay visible
      showCard('The pain gets worse and everything goes dark.', MAX_LOCK_MS);
      logEvent('collapse', `room=${inc.collapseRoom}`, { incident: inc.id });
      // The house notices (or not): camera at once, motion sensor after 3 s without movement, neither → nothing
      if (sensorIn('camera', room)) {
        inc.pendingCueAt = nowS() + HA.cameraPromptAfterS;
        inc.onCueDue = () => requestCue(inc);
      } else if (sensorIn('motion', room)) {
        inc.pendingCueAt = nowS() + HA.motionPromptAfterS;
        inc.onCueDue = () => requestCue(inc);
      } else {
        markNoCue(inc);
      }
    }

    function dieI5H(inc) {
      inc.died = true;
      logEvent('death', 'no_help_after_collapse', { incident: inc.id });
      showCard('Nobody knew she needed help. She died at home.', 6000);
      endIncident(inc, 'none', 'death');
      state.dead = true;
      broadcastCarer({ type: 'death' });
      state.endDayPending = { reason: 'death', atMs: state.playClockMs };
    }

    // I5-W can't get up (Day 3): she wakes up too weak; the bedroom motion sensor checks in 6 s after the usual get-up time
    function startI5W() {
      const inc = beginIncident('I5-W', 'not_up;room=bedroom', true);
      showCard("You wake up feeling very weak and confused. You can't get out of bed.", MAX_LOCK_MS);
      startNeedsHelp(inc);
      const usualGetUpS = TASK_BY_ID.get_up.planned_s;
      if (sensorIn('motion', 'Bedroom')) {
        inc.pendingCueAt = usualGetUpS + NOT_UP_STILL_S;
        inc.onCueDue = () => requestCue(inc);
      } else {
        markNoCue(inc);
      }
    }

    function startI6() {
      if (state.doorLocked) {
        // Already locked: nothing happens (outcome = resolved, not scored)
        const inc = beginIncident('I6', 'door_unlocked;already_locked');
        inc.resolvedEarly = true;
        endIncident(inc, 'action', 'door_already_locked');
        return;
      }
      const inc = beginIncident('I6', `door_unlocked;deadline=${gameClock(DOOR_CHECK_S)}`);
      inc.taskId = 'lock_door';
      if (state.devices.door) requestCue(inc);
      else markNoCue(inc);
    }

    function startI7() {
      const inc = beginIncident('I7', 'night_toilet', true);
      state.i7.fired = true;
      wakeUp();
      showCard('You wake up and need the toilet.');
      const pathOn = ['Bedroom', 'Hallway', 'Bathroom'].some((r) => sensorIn('motion', r));
      if (!pathOn) {
        markNoCue(inc);
        return;
      }
      if (cueStyle() === 'loud') {
        inc.pendingCueAt = nowS() + 1.5; // the alarm fires when the motion sensor sees her get up
        inc.onCueDue = () => requestCue(inc);
        return;
      }
      // Gentle: no prompt — the night path (bedroom → bathroom) lights up softly
      inc.lightOnly = true;
      inc.cue_s = round1(nowS());
      addCue({ inc, kind: 'light', severity: 'LOW', text: 'night path', rooms: ['Bedroom', 'Hallway', 'Bathroom'] });
      logEvent('light_cue_shown', 'night_path', { incident: 'I7' });
    }

    // ======================================================================
    // v3: SKIPPED TASKS AND RULE-BASED EVENTS (Sections 6 and 7)
    //   skipped meal → "You feel weak.", 75 % speed · pills not taken 15 s after the reminder → PH
    //   door unlocked at bedtime → carer told · 20 s in one room during the day → IC
    // ======================================================================
    const ROOM_WORDS = { Bedroom: 'bedroom', Bathroom: 'bathroom', Kitchen: 'kitchen', 'Living Room': 'living room', Hallway: 'hall' };
    const PILL_TASK = { morning: 'morning_pills', evening: 'evening_pills' };

    // Info cards that arrive while another card is showing wait their turn (so no card is lost)
    function queueCard(text) {
      if (cardActive()) queuedCards.push(text);
      else showCard(text);
    }
    function flushQueuedCards() {
      if (queuedCards.length && !cardActive()) showCard(queuedCards.shift());
    }

    // The reminder PH counts from: the house's pill reminder (I2's first cue) when one is shown; otherwise
    // (the other pill time of the day, or C with pill reminders off) the dispenser chime. null = not yet.
    function pillReminderS(slot) {
      const ps = pillSlots[slot];
      if (!ps) return null;
      if (slot !== curVariant().i2Pills) return ps.chime_s;
      const i2 = dayIncidents.I2;
      if (!i2) return null; // Erika's call has not started yet (it waits for an open incident)
      if (i2.noCue) return ps.chime_s;
      return i2.cue_s; // null while the reminder waits for another incident
    }

    // PH may start when no other incident is open (the I2 it replaces does not count), she is awake and not
    // already in a needs-help state
    function phFree(taskId) {
      if (state.phase !== 'playing' || state.sleepingTarget || state.needsHelp || state.collapsed || cardActive()) return false;
      return !Object.values(dayIncidents).some((i) => isOpen(i) && !(i.id === 'I2' && i.taskId === taskId));
    }

    function startPH(slot) {
      const taskId = PILL_TASK[slot];
      pillSlots[slot].ph = true;
      // On the I2 pill time, I2 ends now (outcome = unmet) and PH takes the place of its escalation
      const i2 = dayIncidents.I2;
      if (i2 && !i2.ended && i2.taskId === taskId) {
        i2.replacedByPH = true;
        endIncident(i2, 'none', 'pills_not_taken;replaced_by=PH');
      }
      ruleCount += 1;
      const room = currentRoomName();
      const inc = beginIncident('PH', `heart_racing;cause=${taskId};room=${ROOM_SLUG[room] || ''}`, true, `PH#${ruleCount}`);
      inc.taskId = taskId;
      inc.slot = slot;
      if (state.activeTask) cancelActiveTask('PH');
      markTaskMissed(taskId, 'reason=PH');
      setOverlayVisible('pill-alarm', false);
      showCard('Your heart is racing and you feel dizzy.'); // no lock: closes by itself after 4 s
      logEvent('health_event', `heart_racing;cause=${taskId}`, { incident: 'PH' });
      startNeedsHelp(inc); // 50 % speed, cannot do tasks ("You need to rest first.")
      // Check-in: the motion sensor in the room she is in, after 3 s without leaving the spot
      if (sensorIn('motion', room)) inc.stillCue = { ms: 0, x: state.x, y: state.y };
      else markNoCue(inc); // C: no motion sensor there → no cue; P is the only way to get help
    }

    function updatePills(dtMs, t) {
      for (const slot of ['morning', 'evening']) {
        const ps = pillSlots[slot];
        if (!ps) continue;
        const taskId = PILL_TASK[slot];
        if (isTaskDone(taskId) || isTaskMissed(taskId)) continue;
        // Condition A: the carer is told straight away when the pills count as missed (5 s after the chime)
        if (state.condition === 'A' && !ps.aNotified && t >= ps.chime_s + PILLS_NOT_TAKEN_S) {
          ps.aNotified = true;
          logEvent('notified', `carer;pills_not_taken;slot=${slot}`, { incident: slot === curVariant().i2Pills ? 'I2' : '' });
          backgroundMessage(NOTIFY_LINES.carer);
          carerAlert('LOW', 'Pills not taken.');
        }
        // PH: still not taken 15 s after the reminder (waits while another incident is open)
        const rem = pillReminderS(slot);
        if (ps.ph || rem == null || t < rem + PH_AFTER_REMINDER_S) continue;
        if (phFree(taskId)) startPH(slot);
        else noteDue('PH');
      }
    }

    // Skipped meals: not eaten 15 s after the planned time → "missed", "You feel weak.", 75 % speed
    function updateMeals(t) {
      for (const id of ['eat_breakfast', 'eat_dinner']) {
        if (mealsSkipped[id] || isTaskDone(id) || state.activeTask === id) continue; // a meal being eaten may finish
        if (t < TASK_BY_ID[id].planned_s + MEAL_SKIPPED_AFTER_S) continue;
        mealsSkipped[id] = true;
        markTaskMissed(id, 'reason=skipped');
        const cause = id === 'eat_breakfast' ? 'skipped_breakfast' : 'skipped_dinner';
        logEvent('health_event', `weak;cause=${cause}`);
        queueCard('You feel weak.'); // shown again after a second skipped meal; she does not get slower
        state.weak = true;
      }
    }

    // Door still unlocked at bedtime (in bed for the night, or t = 144 s, whichever comes first): the carer is
    // told in every condition — in C only if the door sensor is on (otherwise the house cannot know)
    function checkDoorAtBedtime(trigger) {
      if (bedtimeDoorChecked || state.phase !== 'playing') return;
      bedtimeDoorChecked = true;
      if (state.doorLocked) return;
      if (state.condition === 'C' && !state.devices.door) return; // the house cannot know: nobody is told
      logEvent('notified', 'door_unlocked_bedtime', { incident: '' });
      backgroundMessage('Your carer was told the front door was not locked.');
      carerAlert('LOW', 'Front door not locked at bedtime.');
    }

    // IC inactivity check-in: during the day, 20 s without leaving the room (sensor zone) she is in.
    // The timer restarts when she enters another room, when an IC closes and when any other incident ends
    // (see endIncident); it pauses while another incident is open.
    function updateInactivity(dtMs, t) {
      const room = currentRoomName();
      const awakeDay = t < IC_DAY_BEFORE_S && !state.sleepingTarget && !state.collapsed && !state.dead;
      if (!awakeDay || room !== icTrack.room) {
        icTrack.room = room;
        icTrack.ms = 0;
        return;
      }
      if (anyOpen()) return; // paused (one incident at a time)
      icTrack.ms += dtMs;
      if (icTrack.ms < IC_SAME_ROOM_S * 1000) return;
      icTrack.ms = 0;
      if (!sensorIn('motion', room)) return; // C: no motion sensor in that room → nothing happens, not logged
      ruleCount += 1;
      icTrack.count += 1;
      const inc = beginIncident('IC', `inactivity;room=${ROOM_SLUG[room] || ''};still_s=${IC_SAME_ROOM_S}`, false, `IC#${ruleCount}`);
      inc.roomWords = ROOM_WORDS[room] || 'room';
      requestCue(inc);
    }

    // Called every frame while playing
    function updateIncidents(dtMs) {
      const t = nowS();
      const v = curVariant();
      updateCard();

      if (state.endDayPending) {
        // Back in bed after I7 → the day ends (night skipped); after a death the day ends at once
        // (the death card stays a moment, then the grey "This day has ended." screen follows)
        const pending = state.endDayPending;
        if (state.playClockMs >= pending.atMs) {
          state.endDayPending = null;
          endDay(pending.reason);
        }
        return;
      }
      if (state.dead) return;

      // Oven switches itself off on normal meals (the light goes out, no message)
      if (state.oven.on && state.oven.autoOffAtS != null && t >= state.oven.autoOffAtS) switchOvenOff('oven_auto_off');

      // Routine reminder: the dispenser chimes and shows a light when pills are due (every condition)
      for (const slot of ['morning', 'evening']) {
        if (pillChimed[slot] || t < PILL_CHIME_S[slot]) continue;
        pillChimed[slot] = true;
        const taskId = slot === 'morning' ? 'morning_pills' : 'evening_pills';
        pillSlots[slot] = { chime_s: round1(t), aNotified: false, ph: false };
        if (!isTaskDone(taskId)) {
          setOverlayVisible('pill-alarm', true);
          if (speakerInRoom('Kitchen')) sounds.chime();
          showSubtitle('🔔 Chime: the pill dispenser light is on.', { ms: 3500 });
          logEvent('pill_chime', `slot=${slot}`);
        }
      }

      // I5-W can't get up: at the start of the day
      if (v.i5.id === 'I5-W' && !dayIncidents['I5-W'] && t >= v.i5.t) startI5W();

      // I2 missed pills: Erika phones when the variant's dispenser time comes
      const i2Task = v.i2Pills === 'morning' ? 'morning_pills' : 'evening_pills';
      if (!dayIncidents.I2 && pillChimed[v.i2Pills] && !isTaskDone(i2Task)) {
        if (incidentFree()) startI2(v.i2Pills);
        else noteDue('I2');
      }

      // I1 oven left on
      updateI1(dtMs, t);

      // v3: skipped meals, missed pills (PH), door at bedtime, inactivity check-in (IC)
      flushQueuedCards();
      updateMeals(t);
      updatePills(dtMs, t);
      if (t >= DOOR_BEDTIME_S) checkDoorAtBedtime('time');
      updateInactivity(dtMs, t);

      // I3 fall: trip zone in the planned room, or anywhere 6 s after the planned time (waits for a lock or prompt)
      if (!dayIncidents.I3 && t >= v.i3.t) {
        const inZone = inTripZone(v.i3.zone);
        const due = inZone || t >= v.i3.t + I3_FALLBACK_S;
        if (due && incidentFree()) startI3(inZone ? 'zone' : 'timeout');
        else if (due) noteDue('I3');
      }

      // I5-D dizzy spell: in the planned room, or anywhere 6 s after the planned time
      if (v.i5.id === 'I5-D' && !dayIncidents['I5-D'] && t >= v.i5.t) {
        const inRoom = roomAt(state.x, state.y) === v.i5.room;
        const due = inRoom || t >= v.i5.t + I5_FALLBACK_S;
        if (due && incidentFree()) startI5D(inRoom ? 'room' : 'timeout');
        else if (due) noteDue('I5-D');
      }

      // I5-H heart attack: at the planned time wherever she is (waits if another incident is open)
      if (v.i5.id === 'I5-H' && !dayIncidents['I5-H'] && t >= v.i5.t) {
        if (state.phase === 'playing' && !anyOpen() && !state.needsHelp && !cardActive()) startI5H();
        else noteDue('I5-H');
      }

      // I4 long sofa rest: seated on the sofa, no movement input for 5 s, at or after the planned time
      if (state.heldPose && state.heldPose.name === 'sitting-sofa' && !sofaTrack.seated) sofaSat();
      if (sofaTrack.seated) {
        sofaTrack.stillMs += dtMs;
        if (!dayIncidents.I4 && !sofaTrack.skipped && t >= v.i4 && sofaTrack.stillMs >= SOFA_STILL_S * 1000) {
          if (!anyOpen() && !cardActive()) startI4();
          else noteDue('I4');
        }
      }

      // I6 door still unlocked at 21:33 (t = 140 s)
      if (!dayIncidents.I6 && t >= DOOR_CHECK_S) startI6();

      // I7 night toilet trip: 3 s after she gets into bed (from the "Go to bed" window on)
      if (state.i7.built && !dayIncidents.I7 && state.sleepingTarget === 'bed' && state.bedEnteredMs !== null &&
          t >= BEDTIME_TASK_FROM_S && t >= state.bedEnteredMs / 1000 + I7_DELAY_S) {
        if (!anyOpen() && !cardActive() && !state.needsHelp) startI7();
        else noteDue('I7');
      }

      for (const inc of Object.values(dayIncidents)) {
        if (inc.ended) continue;
        // Delayed detection (motion sensor, end of the phone call, A alarm when she gets up)
        if (inc.pendingCueAt != null && t >= inc.pendingCueAt) {
          const fn = inc.onCueDue;
          inc.pendingCueAt = null;
          inc.onCueDue = null;
          if (fn) fn();
          if (inc.ended) continue;
        }
        // PH: 3 s without leaving the spot → the motion sensor in the room she is in checks in
        if (inc.stillCue && inc.cue_s == null && !inc.waitingCue) {
          const sc = inc.stillCue;
          if (Math.hypot(state.x - sc.x, state.y - sc.y) > 0.25) {
            sc.x = state.x;
            sc.y = state.y;
            sc.ms = 0;
          } else {
            sc.ms += dtMs;
          }
          if (sc.ms >= PH_STILL_S * 1000 && sensorIn('motion', currentRoomName())) {
            inc.stillCue = null;
            requestCue(inc);
          }
        }
        // One incident at a time: a waiting cue appears as soon as the open one ends
        if (inc.waitingCue && (problemSeen(inc) || inc.id === 'I4' || inc.id === 'I7' || inc.id === 'IC')) requestCue(inc);

        // I5-H: collapse at 15 s without help; death 20 s after the collapse if nobody was alerted
        if (inc.id === 'I5-H') {
          if (!state.collapsed && inc.collapse_s == null && t >= inc.collapseAt) collapseI5H(inc);
          if (inc.collapse_s != null && inc.cue_s == null && !inc.waitingCue && inc.pendingCueAt == null &&
              t >= inc.collapse_s + HA.deathAfterCollapseS) {
            dieI5H(inc);
            return;
          }
        }

        // Needs-help cap: no help can come (no cue, no P) → ends 18 s after incident_start, with a card
        const noHelpCame = inc.noCue || (inc.stillCue && inc.cue_s == null); // PH: she never kept still where a sensor sees her
        if (noHelpCame && inc.def.needsHelp && inc.def.needsHelp.cap && t >= inc.start_s + NEEDS_HELP_CAP_S) {
          inc.capped = true;
          logEvent('needs_help_cap', 'no_help_came', { incident: inc.id });
          if (state.heldPose && !state.sleepingTarget) {
            state.heldPose.onUnlock = null;
            releasePose();
          }
          showCard(inc.def.needsHelp.cap);
          endIncident(inc, 'none', 'needs_help_cap');
          continue;
        }

        // Follow-up and escalation, measured from the first cue ("I'm fine" does not stop the clock)
        if (inc.cue_s == null || inc.lightOnly || inc.noCue || inc.outcome === 'auto_resolved') continue;
        const esc = ESCALATION[inc.def.severity];
        const since = t - inc.cue_s;
        if (!inc.followedUp && inc.def.followup && since >= esc.followup && problemSeen(inc)) {
          inc.followedUp = true;
          showCue(inc, true);
        }
        if (since >= esc.escalate && !inc.def.noEscalation) escalateIncident(inc);
      }
    }

    // ======================================================================
    // SCORING (File 2: one row per incident per day; File 4: one row per day)
    // ======================================================================

    function stdCols(extra = {}) {
      return {
        participant_id: session.player,
        day: state.dayIndex + 1,
        condition: state.condition,
        variant: state.dayIndex + 1,
        timestamp_s: round1(nowS()),
        game_clock: gameClock(nowS()),
        wall_clock: wallClock(),
        ...extra,
      };
    }

    // reply_class from the first reply (Section 8 table)
    function replyClass(inc, firstKind, correct) {
      const id = inc.id;
      if (!firstKind) {
        if (id === 'I5-H' && inc.help_arrived_s != null) return 'under'; // help only after the collapse
        return 'none';
      }
      if (id === 'IC') return firstKind === 'fine' || firstKind === 'action' ? 'match' : 'over'; // nothing wrong
      if (inc.def.type === 'house_detected') {
        if (firstKind === 'action') return 'match';
        if (firstKind === 'fine') return correct === 'yes' ? 'match' : 'under'; // "I've heard you" counts only if she then fixes it
        return 'over';
      }
      if (id === 'I3') return firstKind === 'emergency' || firstKind === 'pendant' ? 'match' : 'under';
      if (id === 'I5-D' || id === 'I5-W' || id === 'PH') return firstKind === 'carer' ? 'match' : firstKind === 'fine' ? 'under' : 'over';
      if (id === 'I5-H') return firstKind === 'pendant' && inc.pendantBeforeCollapse ? 'match' : 'under';
      // I4, I7: nothing wrong
      return firstKind === 'fine' || firstKind === 'action' ? 'match' : 'over';
    }

    // Real-life consequence of each incident (Section 7). Not shown to the player as a score.
    function healthOutcome(inc) {
      switch (inc.id) {
        case 'I2':
          // v3: ok when the pills were taken; if not, the consequence is the PH row (not this one)
          return isTaskDone(inc.taskId) ? 'ok' : 'n/a';
        case 'PH':
          if (inc.capped) return 'hospital';
          return inc.help_arrived_s != null ? 'recovered' : 'n/a';
        case 'I6':
          return state.doorLocked ? 'ok' : 'minor_harm';
        case 'I3': {
          if (inc.capped) return 'hospital';
          if (inc.help_arrived_s == null) return 'minor_harm';
          const base = inc.cue_s != null ? inc.cue_s : inc.start_s;
          return inc.escalated || inc.help_arrived_s - base <= inc.def.limit_s + 1e-6 ? 'recovered' : 'minor_harm';
        }
        case 'I5-D':
        case 'I5-W':
          if (inc.capped) return 'minor_harm';
          return inc.help_arrived_s != null ? 'recovered' : 'minor_harm';
        case 'I5-H':
          if (inc.died) return 'died';
          if (inc.pendantBeforeCollapse) return 'recovered';
          return 'hospital';
        default:
          return 'ok'; // I1 (oven turned off by her, automatically or remotely), I4, I7, IC
      }
    }

    function scoreIncident(inc) {
      const id = inc.id;
      const def = inc.def;
      const lim = def.limit_s;
      const firstKind = inc.firstResp ? inc.firstResp.kind : null;
      const neverNA = id === 'I3' || id === 'I5-H'; // scored from the incident start even without a cue
      const promptShown = inc.cue_s != null && !inc.lightOnly;
      let base = promptShown ? inc.cue_s : neverNA ? inc.start_s : null;
      if (id === 'I5-H') base = inc.start_s; // P within 15 s of the first symptoms

      const health = healthOutcome(inc);
      const unmet = inc.capped || inc.died || (id === 'I2' && !isTaskDone(inc.taskId)) || (id === 'I6' && !state.doorLocked);

      // outcome: the first value that applies
      let outcome;
      if (inc.outcome === 'auto_resolved') outcome = 'auto_resolved';
      else if (inc.noCue) outcome = unmet ? 'unmet' : 'no_cue';
      else if (unmet) outcome = 'unmet';
      else if (inc.escalated) outcome = 'escalated';
      else if (def.falseAlarm && promptShown && inc.ended) outcome = 'false_alarm';
      else if (inc.ended && (inc.endResponse !== 'none' || inc.help_arrived_s != null || inc.lightOnly)) outcome = 'resolved';
      else if (promptShown && !inc.ended) outcome = 'missed';
      else outcome = inc.ended ? 'resolved' : 'missed';

      // correct: yes (match inside the window) / late (after the window, before help arrived) / no / n/a
      let correct;
      const na = inc.outcome === 'auto_resolved' || inc.resolvedEarly || base == null || (id === 'I7' && inc.lightOnly) || (inc.noCue && !neverNA);
      if (na) correct = 'n/a';
      else if (inc.matchAt != null) {
        const late = lim != null && inc.matchAt - base > lim + 1e-6;
        correct = !late ? 'yes' : inc.help_arrived_s == null || inc.matchAt <= inc.help_arrived_s + 1e-6 ? 'late' : 'no';
      } else correct = 'no';

      const userAction = inc.firstResp ? inc.firstResp.t : null;
      const responseBase = promptShown ? inc.cue_s : base;
      const responseTime = userAction != null && responseBase != null ? round1(userAction - responseBase) : '';
      const endT = inc.ended_s != null ? inc.ended_s : round1(nowS());
      const handling = inc.cue_s != null ? round1(endT - inc.cue_s) : '';
      const isHouse = def.type === 'house_detected';
      const fixedInWindow = inc.action_s != null && base != null && inc.action_s - base <= lim + 1e-6;
      const ackNoAction = isHouse && ['I1', 'I2', 'I6'].includes(id) ? (inc.fineAt.length > 0 && !fixedInWindow ? 'yes' : 'no') : 'n/a';
      const fineOnNotFine = NEEDS_HELP_IDS.has(id) ? (inc.fineAt.length > 0 ? 'yes' : 'no') : 'n/a';
      let rc = base == null && (firstKind == null || firstKind === 'action') ? 'none' : replyClass(inc, inc.firstReply || firstKind, correct);
      if (id === 'I7' && inc.lightOnly && !inc.firstReply && firstKind === 'action') rc = 'match'; // walked to the toilet and back
      const cueOrStart = inc.cue_s != null ? inc.cue_s : inc.start_s;

      return stdCols({
        timestamp_s: inc.start_s,
        game_clock: inc.start_clock,
        wall_clock: inc.start_wall,
        incident: id,
        event_type: def.event_type,
        incident_type: def.type,
        severity: def.severity,
        incident_start_time: inc.start_s,
        cue_shown_time: inc.cue_s != null ? inc.cue_s : '',
        cue_delayed_s: inc.cue_delayed_s || 0,
        user_action_time: userAction != null ? userAction : '',
        response_time_s: responseTime,
        handling_time_s: handling,
        task_interrupted: inc.task_interrupted || 'none',
        first_reply: inc.resolvedEarly ? 'none' : firstKind || 'none',
        response: inc.endResponse || 'none',
        reply_class: inc.resolvedEarly ? 'none' : rc,
        fine_on_not_fine: fineOnNotFine,
        ack_no_action: ackNoAction,
        reflex_reply: inc.firstReply ? (inc.reflex ? 'yes' : 'no') : 'n/a',
        prompts_count: inc.prompts_count,
        escalated_time: inc.escalated_s != null ? inc.escalated_s : '',
        escalated_to: inc.escalated_to,
        help_arrived_time: inc.help_arrived_s != null ? inc.help_arrived_s : '',
        outcome,
        health_outcome: health,
        correct,
        day_half: cueOrStart < DAY_HALF_S ? 1 : 2,
      });
    }

    // Incident that never started: not_triggered (I4 never fired) or not_reached (the day ended first)
    function notStartedRow(id, outcome) {
      const def = INCIDENT_DEFS[id];
      return stdCols({
        incident: id,
        event_type: def.event_type,
        incident_type: def.type,
        severity: def.severity,
        incident_start_time: '',
        cue_shown_time: '',
        cue_delayed_s: 0,
        user_action_time: '',
        response_time_s: '',
        handling_time_s: '',
        task_interrupted: 'none',
        first_reply: 'none',
        response: 'none',
        reply_class: 'none',
        fine_on_not_fine: 'n/a',
        ack_no_action: 'n/a',
        reflex_reply: 'n/a',
        prompts_count: 0,
        escalated_time: '',
        escalated_to: 'none',
        help_arrived_time: '',
        outcome,
        health_outcome: 'n/a',
        correct: 'n/a',
        day_half: '',
      });
    }

    // Writes today's File 2 rows and returns the totals File 4 and the carer summary need
    function finalizeDayIncidents(reason) {
      const out = { rows: [], noCue: 0, caps: 0, falseAlarms: 0, list: [] };
      if (!session) return out;
      const v = curVariant();
      for (const id of dayIncidentIds(state.dayIndex + 1)) {
        const inc = dayIncidents[id];
        if (!inc) {
          const notTriggered = id === 'I4' && reason !== 'death' && (sofaTrack.skipped || nowS() >= v.i4);
          out.rows.push(notStartedRow(id, notTriggered ? 'not_triggered' : 'not_reached'));
          continue;
        }
        if (openCues.some((c) => c.inc === inc)) closeCue(inc, 'day_ended');
        const row = scoreIncident(inc);
        out.rows.push(row);
        out.list.push({ inc, row });
        if (inc.noCue) out.noCue += 1;
        if (inc.capped) out.caps += 1;
        if (inc.def.falseAlarm && inc.cue_s != null && !inc.lightOnly && !inc.noCue) out.falseAlarms += 1;
      }
      // PH and IC are not scheduled: one row each time they happened
      const ruleIncs = Object.values(dayIncidents).filter((i) => RULE_BASED_IDS.includes(i.id)).sort((a, b) => a.start_s - b.start_s);
      out.inactivityCheckins = 0;
      out.phCount = 0;
      for (const inc of ruleIncs) {
        if (openCues.some((c) => c.inc === inc)) closeCue(inc, 'day_ended');
        const row = scoreIncident(inc);
        out.rows.push(row);
        out.list.push({ inc, row });
        if (inc.noCue) out.noCue += 1;
        if (inc.capped) out.caps += 1;
        if (inc.id === 'PH') out.phCount += 1;
        if (inc.id === 'IC' && inc.cue_s != null) {
          out.inactivityCheckins += 1;
          if (inc.def.falseAlarm && !inc.noCue) out.falseAlarms += 1;
        }
      }
      session.incidents.push(...out.rows);
      return out;
    }

    // ---- File 4 row ----
    function buildDaySummary(lengthS, inc, reason) {
      const day = currentDayStats();
      const recs = Object.values(taskStates).map((ts) => ts.rec);
      const isC = state.condition === 'C';
      const rows = inc.rows.filter((r) => r.outcome !== 'not_triggered' && r.outcome !== 'not_reached');
      const scored = rows.filter((r) => r.correct !== 'n/a');
      const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
      const i5 = inc.rows.find((r) => r.incident.startsWith('I5'));
      // Unmet needs: pills not taken in time (PH), door never locked, needs-help cap reached
      const unmetRows = (inc.phCount || 0) + (state.doorLocked ? 0 : 1) + inc.caps;
      const missed = dayMissedTasks();
      return {
        participant_id: session.player,
        day: state.dayIndex + 1,
        condition: state.condition,
        variant: state.dayIndex + 1,
        wall_clock: wallClock(),
        tasks_completed: recs.filter((r) => r.done_s !== null).length,
        tasks_late: recs.filter((r) => r.done_s !== null && r.late).length,
        tasks_missed: missed.length,
        meals_skipped: ['eat_breakfast', 'eat_dinner'].filter((id) => !isTaskDone(id)).length,
        pills_missed: ['morning_pills', 'evening_pills'].filter((id) => !isTaskDone(id)).length,
        total_alert_time_s: round1(((day && day.alertMs) || 0) / 1000),
        interruptions: day ? day.interruptions : 0,
        alarms_total: day ? day.alarmsTotal : 0,
        false_alarms: inc.falseAlarms,
        inactivity_checkins: inc.inactivityCheckins || 0,
        followups: day ? day.followups : 0,
        match_rate: pct(scored.filter((r) => r.reply_class === 'match').length, scored.length),
        under_responses: rows.filter((r) => r.reply_class === 'under').length,
        over_responses: rows.filter((r) => r.reply_class === 'over').length,
        fine_on_not_fine: rows.filter((r) => r.fine_on_not_fine === 'yes').length,
        ack_no_action: rows.filter((r) => r.ack_no_action === 'yes').length,
        reflex_replies: rows.filter((r) => r.reflex_reply === 'yes').length,
        fine_share: day ? pct(day.fineReplies, day.replyCount) : 0,
        help_calls: helpCalls,
        no_cue_incidents: isC ? inc.noCue : 'n/a',
        unmet_needs: unmetRows,
        day_length_s: lengthS,
        day_end_reason: reason,
        health_event: i5 ? INCIDENT_DEFS[i5.incident].event_type : '',
        health_outcome_i5: i5 ? i5.health_outcome : '',
        hospital_count: inc.rows.filter((r) => r.health_outcome === 'hospital').length,
        died: reason === 'death' ? 'yes' : 'no',
        alert_style: cueStyle(),
        devices_enabled: isC ? devicesEnabledCount(state.devices) : 'n/a',
        devices_config: isC ? devicesConfigString(state.devices, state.alertStyle) : 'n/a',
        intrusiveness_score: isC ? intrusivenessScore(state.devices) : 'n/a',
        sus_score: isC ? '' : 'n/a', // filled in after the SUS screen
        session_length_s: state.dayIndex === 0 ? '' : 'n/a', // filled in at session_end
      };
    }

    // ---- Carer daily summary (plain words; no timeline, no location) ----
    const HEALTH_WORDS = {
      I1: { ok: 'switched off' },
      I2: { ok: 'taken' },
      PH: { recovered: 'heart racing, help came', hospital: 'heart racing, found much later by a neighbour, now in hospital' },
      IC: { ok: 'she was fine' },
      I3: { recovered: 'paramedics came, bruised but okay', minor_harm: 'help came late, bruised and shaken', hospital: 'found much later by a neighbour, now in hospital' },
      I4: { ok: 'she was fine' },
      'I5-D': { recovered: 'help came', minor_harm: 'she lost most of the afternoon' },
      'I5-H': { recovered: 'she called help straight away and is recovering well', hospital: 'in hospital', died: 'she died at home' },
      'I5-W': { recovered: 'her carer helped her up and called the doctor', minor_harm: 'she got up alone much later and felt awful all day' },
      I6: { ok: 'locked', minor_harm: 'unlocked all night' },
      I7: { ok: 'all fine' },
    };
    const INCIDENT_WORDS = {
      I1: 'Oven left on', I2: 'Pills', I3: 'Fall', I4: 'Long rest on the sofa', 'I5-D': 'Dizzy spell',
      'I5-H': 'Heart attack', 'I5-W': 'Could not get up', I6: 'Front door', I7: 'Night toilet trip',
      PH: 'Pills missed', IC: 'Inactivity check-in',
    };

    function sendCarerSummary(incSummary, reason) {
      if (!session) return;
      const done = Object.values(taskStates).filter((ts) => ts.rec.done_s !== null).length;
      const missed = dayMissedTasks();
      const lines = [];
      for (const { inc, row } of incSummary.list) {
        // In C the carer only hears about events from devices she switched on (or from her pendant)
        const heard = !inc.noCue || inc.firstReply === 'pendant' || inc.died;
        if (!heard || inc.resolvedEarly || inc.replacedByPH) continue;
        if ((inc.id === 'I1' && inc.cue_s == null && inc.outcome !== 'auto_resolved')) continue; // nothing for the carer to see
        if (inc.id === 'IC' && inc.cue_s == null) continue;
        if (inc.id === 'PH') {
          // e.g. "Evening pills missed – heart racing, carer came and called the doctor"
          const slotName = inc.slot === 'morning' ? 'Morning' : 'Evening';
          let words = (HEALTH_WORDS.PH || {})[row.health_outcome] || row.health_outcome;
          if (row.health_outcome === 'recovered') {
            words = inc.endResponse === 'carer' || (inc.escalated && inc.escalated_to !== 'ambulance')
              ? 'heart racing, carer came and called the doctor'
              : 'heart racing, paramedics came and helped her take her pills';
          }
          lines.push(`${slotName} pills missed – ${words}`);
          continue;
        }
        const words = (HEALTH_WORDS[inc.id] || {})[row.health_outcome] || row.health_outcome;
        lines.push(`${INCIDENT_WORDS[inc.id]} at ${inc.start_clock} – ${words}`);
      }
      const died = reason === 'death';
      const anyHarm = incSummary.rows.some((r) => ['minor_harm', 'hospital', 'died'].includes(r.health_outcome));
      // The daily task summary is sent in every condition (v3)
      const mealWord = (id) => (isTaskDone(id) ? 'eaten' : 'skipped');
      const anyMealSkipped = ['eat_breakfast', 'eat_dinner'].some((id) => !isTaskDone(id));
      const pillWord = (id) => (isTaskDone(id) ? 'taken' : 'missed');
      const summary = {
        day: state.dayIndex + 1,
        tasks: `${done}/12`,
        tasksMissed: missed.length,
        tasksMissedNames: missed.map((id) => TASK_BY_ID[id].label),
        meals: `breakfast ${mealWord('eat_breakfast')}, dinner ${mealWord('eat_dinner')}${anyMealSkipped && state.weak ? ' – she felt weak' : ''}`,
        pills: `morning ${pillWord('morning_pills')}, evening ${pillWord('evening_pills')}`,
        door: state.doorLocked ? 'locked' : 'not locked at bedtime',
        helpCalls,
        incidents: lines,
        note: died
          ? 'She died at home today. Nobody was alerted in time.'
          : anyHarm
            ? 'A difficult day. Please check in with her.'
            : missed.length > 0
              ? `She missed ${missed.length} task${missed.length === 1 ? '' : 's'} today.`
              : helpCalls > 0
                ? 'Help was called today, and she is fine now.'
                : 'A quiet day. All as usual.',
        died,
      };
      broadcastCarer({ type: 'summary', summary });
    }

    // ======================================================================
    // STUDY SCREENS: consent + pre-questionnaire, instructions, C setup, ratings, SUS, final comparison
    // (one click per answer, no free text)
    // ======================================================================

    function openScreen(build, { className = '' } = {}) {
      return new Promise((resolve) => {
        qcScreen.replaceChildren();
        qcScreen.className = className;
        const panel = el('div', 'qc-panel');
        qcScreen.appendChild(panel);
        build(panel, (value) => {
          qcScreen.className = 'qc-hidden';
          qcScreen.replaceChildren();
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          resolve(value);
        });
        qcScreen.classList.remove('qc-hidden');
        qcScreen.scrollTop = 0;
        refreshDownloadLogsBtn();
      });
    }

    function choiceQuestion(q, onPick) {
      const wrap = el('div', 'qc-q');
      wrap.appendChild(el('div', 'qc-q-text', q.text));
      const opts = el('div', 'qc-opts');
      if (q.low) opts.appendChild(el('span', 'qc-scale-label', q.low));
      const buttons = [];
      for (const o of q.options || SCALE5) {
        const b = el('button', '', o.label);
        b.type = 'button';
        b.addEventListener('click', () => {
          buttons.forEach((x) => x.classList.remove('sel'));
          b.classList.add('sel');
          onPick(o.v);
        });
        buttons.push(b);
        opts.appendChild(b);
      }
      if (q.high) opts.appendChild(el('span', 'qc-scale-label', q.high));
      wrap.appendChild(opts);
      return wrap;
    }

    function ratingStamp(withClock = true) {
      return {
        timestamp_s: round1((performance.now() - dayRealStartMs) / 1000),
        game_clock: withClock ? clockOverride || gameClock(state.dayElapsedMs / 1000) : 'n/a',
        wall_clock: wallClock(),
      };
    }

    // File 3 row. day 0 = pre-questionnaire, day 4 = final comparison
    function addRating(questionId, answer, stamp, day, answerDay = '') {
      if (!session) return;
      const inDay = day >= 1 && day <= TOTAL_DAYS;
      session.ratings.push({
        participant_id: session.player,
        day,
        condition: inDay ? session.order[day - 1] : 'n/a',
        variant: inDay ? day : 'n/a',
        timestamp_s: stamp.timestamp_s,
        game_clock: stamp.game_clock,
        wall_clock: stamp.wall_clock,
        question_id: questionId,
        answer,
        answer_day: answerDay === '' ? 'n/a' : answerDay,
      });
    }

    function susScore(answers) {
      let sum = 0;
      for (let i = 1; i <= 10; i++) {
        const a = Number(answers[`SUS${i}`].v);
        sum += i % 2 === 1 ? a - 1 : 5 - a;
      }
      return sum * 2.5;
    }

    // ======================================================================
    // TUTORIAL (requested by the research team, shown before the consent screen):
    // what the game is, what it simulates, what it would be for if it went live, and an illustrated
    // mini tutorial of everything the player does. Six short pages with Back / Next.
    // ======================================================================

    // Small flat illustrations (inline SVG, drawn here so they work without any asset files)
    const TUT_INK = '#2A2547';
    const TUT_ICONS = {
      bed: '<rect x="6" y="22" width="36" height="12" rx="3" fill="#c9b8f2"/><rect x="8" y="16" width="12" height="8" rx="3" fill="#fff"/><rect x="20" y="18" width="22" height="6" rx="2" fill="#a993e6"/><path d="M6 34v6M42 34v6"/>',
      sink: '<rect x="8" y="24" width="32" height="16" rx="3" fill="#d8eef8"/><path d="M10 24h28l-3 7H13z" fill="#fff"/><path d="M24 12v8M24 12h6"/><circle cx="31" cy="15" r="1.6" fill="#7cc4ff" stroke="none"/><circle cx="31" cy="19" r="1.4" fill="#7cc4ff" stroke="none"/>',
      oven: '<rect x="8" y="8" width="32" height="32" rx="3" fill="#e9e6ef"/><rect x="13" y="20" width="22" height="15" rx="2" fill="#ffd27a"/><circle cx="15" cy="14" r="2" fill="#fff"/><circle cx="22" cy="14" r="2" fill="#fff"/><circle cx="29" cy="14" r="2" fill="#fff"/><path d="M17 27h14" stroke="#e07a00"/>',
      plate: '<ellipse cx="24" cy="28" rx="16" ry="9" fill="#fff"/><ellipse cx="24" cy="27" rx="9" ry="5" fill="#ffcf8a"/><path d="M10 10v12M14 10v12M10 16h4M12 22v14M38 10c-4 4-4 10 0 12v14"/>',
      pills: '<rect x="12" y="14" width="24" height="26" rx="4" fill="#ffe1e1"/><rect x="14" y="8" width="20" height="8" rx="2" fill="#fff"/><rect x="17" y="22" width="14" height="6" rx="3" fill="#ff8a8a"/><path d="M24 22v6"/><circle cx="24" cy="34" r="2.2" fill="#8fe3ad"/>',
      sofa: '<rect x="6" y="20" width="36" height="14" rx="4" fill="#f4a58a"/><rect x="10" y="12" width="28" height="12" rx="4" fill="#f7bfa9"/><rect x="4" y="22" width="6" height="12" rx="3" fill="#e88b6c"/><rect x="38" y="22" width="6" height="12" rx="3" fill="#e88b6c"/><path d="M9 34v5M39 34v5"/>',
      toilet: '<rect x="12" y="8" width="16" height="12" rx="2" fill="#fff"/><path d="M10 22h26c0 8-6 12-13 12h-1c-7 0-12-4-12-12z" fill="#d8eef8"/><path d="M18 34l-2 6h14l-2-6"/>',
      lock: '<rect x="10" y="6" width="22" height="36" rx="2" fill="#c89b6d"/><circle cx="27" cy="25" r="1.8" fill="#fff"/><rect x="28" y="26" width="14" height="12" rx="2" fill="#ffe08a"/><path d="M31 26v-3a4 4 0 0 1 8 0v3"/>',
      house: '<path d="M6 22L24 8l18 14" fill="none"/><rect x="11" y="21" width="26" height="20" fill="#fff4e0"/><rect x="20" y="29" width="8" height="12" fill="#c89b6d"/><rect x="14" y="25" width="5" height="5" fill="#bfe3ff"/><rect x="29" y="25" width="5" height="5" fill="#bfe3ff"/>',
      speaker: '<rect x="14" y="8" width="20" height="32" rx="5" fill="#e9e6ef"/><circle cx="24" cy="29" r="6" fill="#fff"/><circle cx="24" cy="16" r="3" fill="#fff"/><path d="M38 18c3 3 3 9 0 12" fill="none"/>',
      camera: '<rect x="8" y="16" width="26" height="18" rx="4" fill="#e9e6ef"/><circle cx="21" cy="25" r="6" fill="#bfe3ff"/><path d="M34 22l8-4v14l-8-4z" fill="#c9b8f2"/>',
      motion: '<circle cx="24" cy="24" r="6" fill="#c9f2d8"/><path d="M14 14a14 14 0 0 0 0 20M34 14a14 14 0 0 1 0 20M9 9a21 21 0 0 0 0 30M39 9a21 21 0 0 1 0 30" fill="none"/>',
      pendant: '<path d="M16 6c0 8 16 8 16 0" fill="none"/><circle cx="24" cy="28" r="11" fill="#ffdddd"/><text x="24" y="33" font-size="13" font-weight="900" text-anchor="middle" fill="#2A2547" stroke="none">P</text>',
      phone: '<rect x="14" y="5" width="20" height="38" rx="4" fill="#fff"/><rect x="17" y="11" width="14" height="22" rx="1" fill="#c9f2d8"/><circle cx="24" cy="38" r="1.8" fill="#2A2547"/>',
      ambulance: '<rect x="4" y="16" width="28" height="18" rx="2" fill="#fff"/><path d="M32 22h7l5 6v6H32z" fill="#ffdddd"/><path d="M18 20v10M13 25h10" stroke="#c62828"/><circle cx="13" cy="36" r="4" fill="#2A2547"/><circle cx="36" cy="36" r="4" fill="#2A2547"/>',
      heart: '<path d="M24 40S8 30 8 18a8 8 0 0 1 16-2 8 8 0 0 1 16 2c0 12-16 22-16 22z" fill="#ff8a8a"/><path d="M12 24h7l3-5 4 9 3-4h7" fill="none" stroke="#fff"/>',
      fall: '<circle cx="15" cy="12" r="5" fill="#ffd9b8"/><path d="M15 17l8 10 12 3M23 27l-6 10M16 22l-8 4" fill="none"/><path d="M6 42h36"/><path d="M36 10l4-4M40 14h5M32 6V2" stroke="#c62828"/>',
      unwell: '<circle cx="24" cy="24" r="16" fill="#e7f6d9"/><path d="M17 20l4 2-4 2M31 20l-4 2 4 2" fill="none"/><path d="M18 33c4-3 8-3 12 0" fill="none"/><path d="M8 10c3 0 3 4 6 4" fill="none" stroke="#7a9b4a"/>',
      night: '<path d="M30 8a16 16 0 1 0 10 26A13 13 0 0 1 30 8z" fill="#c9b8f2"/><circle cx="12" cy="12" r="1.5" fill="#2A2547"/><circle cx="40" cy="12" r="1.5" fill="#2A2547"/>',
      clock: '<circle cx="24" cy="24" r="17" fill="#fff"/><path d="M24 13v11l7 5" fill="none"/>',
      weak: '<circle cx="24" cy="14" r="6" fill="#ffd9b8"/><path d="M24 20v12l-6 9M24 32l6 9M24 24l-8 6M24 24l8 6" fill="none"/><path d="M36 8c2 2 2 5 0 7" fill="none" stroke="#7a9b4a"/>',
      sliders: '<path d="M10 14h28M10 24h28M10 34h28"/><circle cx="18" cy="14" r="4" fill="#ffe08a"/><circle cx="32" cy="24" r="4" fill="#8fe3ad"/><circle cx="22" cy="34" r="4" fill="#ff8a8a"/>',
      chart: '<rect x="8" y="8" width="32" height="32" rx="4" fill="#fff"/><path d="M14 30v-6M20 30V18M26 30v-9M32 30V14" stroke-width="4" stroke="#3d8fd6"/>',
      people: '<circle cx="17" cy="16" r="6" fill="#ffd9b8"/><circle cx="32" cy="18" r="5" fill="#c9b8f2"/><path d="M6 40c0-9 5-14 11-14s11 5 11 14z" fill="#bfe3ff"/><path d="M24 40c1-8 4-12 8-12s9 4 9 12z" fill="#f7bfa9"/>',
      check: '<circle cx="24" cy="24" r="17" fill="#c9f2d8"/><path d="M15 24l6 6 12-13" fill="none" stroke-width="4"/>',
    };
    function tutIcon(name, size = 48) {
      const holder = document.createElement('span');
      holder.className = 'qc-tut-icon';
      holder.innerHTML = `<svg viewBox="0 0 48 48" width="${size}" height="${size}" fill="none" stroke="${TUT_INK}" stroke-width="2.4"
        stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${TUT_ICONS[name] || ''}</svg>`;
      return holder;
    }

    // A small house with its devices (page 1)
    function tutHousePicture() {
      return document.createTextNode('');
      const wrap = el('div', 'qc-tut-house');
      wrap.innerHTML = `<svg viewBox="0 0 360 200" width="100%" height="190" aria-hidden="true">
        <polygon points="180,20 340,95 180,170 20,95" fill="#f6efe2" stroke="${TUT_INK}" stroke-width="3"/>
        <polygon points="180,20 340,95 340,105 180,30" fill="#e2d6c1"/>
        <line x1="180" y1="20" x2="180" y2="170" stroke="${TUT_INK}" stroke-width="2" stroke-dasharray="6 5" opacity=".45"/>
        <line x1="100" y1="57" x2="260" y2="133" stroke="${TUT_INK}" stroke-width="2" stroke-dasharray="6 5" opacity=".45"/>
        <rect x="200" y="62" width="34" height="18" rx="4" fill="#c9b8f2" stroke="${TUT_INK}" stroke-width="2"/>
        <rect x="110" y="98" width="44" height="16" rx="5" fill="#f4a58a" stroke="${TUT_INK}" stroke-width="2"/>
        <rect x="236" y="104" width="22" height="22" rx="3" fill="#e9e6ef" stroke="${TUT_INK}" stroke-width="2"/>
        <circle cx="168" cy="122" r="9" fill="#ffd9b8" stroke="${TUT_INK}" stroke-width="2"/>
        <rect x="160" y="130" width="16" height="20" rx="5" fill="#a993e6" stroke="${TUT_INK}" stroke-width="2"/>
        <g font-family="system-ui, sans-serif" font-size="12" font-weight="800" fill="${TUT_INK}">
          <g transform="translate(58 40)"><circle r="13" fill="#c9f2d8" stroke="${TUT_INK}" stroke-width="2"/><text y="4" text-anchor="middle">M</text></g>
          <g transform="translate(300 44)"><circle r="13" fill="#e9e6ef" stroke="${TUT_INK}" stroke-width="2"/><text y="4" text-anchor="middle">S</text></g>
          <g transform="translate(312 150)"><circle r="13" fill="#bfe3ff" stroke="${TUT_INK}" stroke-width="2"/><text y="4" text-anchor="middle">C</text></g>
          <g transform="translate(46 150)"><circle r="13" fill="#ffe1e1" stroke="${TUT_INK}" stroke-width="2"/><text y="4" text-anchor="middle">Rx</text></g>
          <g transform="translate(200 180)"><circle r="13" fill="#ffdddd" stroke="${TUT_INK}" stroke-width="2"/><text y="4" text-anchor="middle">P</text></g>
        </g>
      </svg>`;
      const legend = el('div', 'qc-tut-legend');
      for (const [k, txt] of [['M', 'motion sensor'], ['S', 'smart speaker'], ['C', 'camera'], ['Rx', 'pill dispenser'], ['P', 'help pendant']]) {
        const item = el('span', '', '');
        item.append(el('b', '', k), document.createTextNode(` ${txt}`));
        legend.appendChild(item);
      }
      wrap.appendChild(legend);
      return wrap;
    }

    function tutCard(icon, title, text, cls = '') {
      const c = el('div', `qc-tut-card ${cls}`);
      c.appendChild(tutIcon(icon, 44));
      const body = el('div', 'qc-tut-card-body');
      body.append(el('div', 'qc-tut-card-title', title));
      if (text) body.append(el('div', 'qc-tut-card-text', text));
      c.appendChild(body);
      return c;
    }

    function tutSection(title, ...children) {
      const s = el('section', 'qc-tut-section');
      if (title) s.appendChild(el('h3', '', title));
      s.append(...children);
      return s;
    }

    function tutGrid(cards, cls = '') {
      const g = el('div', `qc-tut-grid ${cls}`);
      g.append(...cards);
      return g;
    }

    const TUT_TASK_ICONS = {
      get_up: ['bed', 'Space at the bed'], wash_up: ['sink', 'E at the bathroom sink (2 s)'],
      cook_breakfast: ['oven', 'E at the oven'], eat_breakfast: ['plate', 'E at the dining table (4 s)'],
      morning_pills: ['pills', 'E at the pill dispenser'], rest_sofa: ['sofa', 'E at the sofa (5 s)'],
      use_bathroom: ['toilet', 'E at the toilet'], cook_dinner: ['oven', 'E at the oven'],
      eat_dinner: ['plate', 'E at the dining table (4 s)'], evening_pills: ['pills', 'E at the pill dispenser'],
      lock_door: ['lock', 'E at the front door'], go_to_bed: ['bed', 'Space at the bed'],
    };

    // One fake task-list row, as it looks in the game's Tasks panel
    function tutTaskRow(cls, mark, time, label, badge = '') {
      const li = el('div', `panel-item task-item qc-tut-taskrow ${cls}`);
      li.append(el('span', 'task-check', mark), el('span', 'task-time', time), el('span', 'task-label', label));
      if (badge) li.append(el('span', badge === 'late' ? 'qc-tut-badge late' : 'qc-tut-badge missed', badge));
      return li;
    }

    function tutorialPages() {
      return [
        // 1. What the game is, what it simulates, what it would be for
        {
          title: 'Welcome to Quiet Care',
          build: (box) => {
            box.append(
              el('p', 'qc-tut-lead', 'Quiet Care is a short research game (about 15 minutes). You live three days in the life of Margaret, 78, who lives alone in a smart home.'),
              tutSection('What the game simulates',
                tutGrid([
                  tutCard('people', 'An older person living alone', 'Margaret has heart problems and high blood pressure, so taking her pills on time really matters.'),
                  tutCard('house', 'A smart home that looks after her', 'Sensors, speakers, cameras, a pill dispenser and a help pendant notice what happens and can talk to her.'),
                  tutCard('phone', 'A carer who is kept informed', 'Her carer, family or an ambulance are told when she needs help. They are never played: they appear as messages.'),
                  tutCard('clock', 'Real-life situations', 'Everyday routines, and the things that can go wrong at home, with the consequences they would have in real life.'),
                ])),
              tutSection('If it went live, it would be…',
                el('p', 'qc-tut-text', 'A calm smart-home assistant for older people who want to stay in their own home, with a simple phone app for their carer. It would notice risks such as a cooker left on, missed pills or a fall, check in gently first, and only alert other people when it is really needed. The person living there would choose which devices are switched on, so they stay in control of their privacy.'),
                el('p', 'qc-tut-text', 'This game compares three ways such a home could work, to find out which one people would trust and actually want to live with.')),
              tutSection('What happens in this session', tutFlow())
            );
          },
        },
        // 2. The 12 tasks
        {
          title: 'Your day: 12 tasks',
          build: (box) => {
            box.append(el('p', 'qc-tut-lead', 'Each day you go through Margaret’s routine. The Tasks panel on the right lists the 12 tasks with their planned times. Here they are, and how you do each one:'));
            const grid = el('div', 'qc-tut-tasks');
            for (const t of TASKS_IN_ORDER) {
              const [icon, how] = TUT_TASK_ICONS[t.id] || ['check', ''];
              const c = el('div', 'qc-tut-task');
              c.appendChild(tutIcon(icon, 40));
              const body = el('div', '');
              body.append(el('div', 'qc-tut-task-name', `${gameClock(t.planned_s)} · ${t.label}`), el('div', 'qc-tut-task-how', how));
              c.appendChild(body);
              grid.appendChild(c);
            }
            box.appendChild(grid);
            const rows = el('div', 'qc-tut-taskdemo');
            rows.append(
              tutTaskRow('next', '▶', '11:05', 'Take morning pills'),
              tutTaskRow('done', '✓', '08:28', 'Wash up'),
              tutTaskRow('done late', '✓', '10:48', 'Eat breakfast', 'late'),
              tutTaskRow('missed', '✕', '19:20', 'Eat dinner', 'missed')
            );
            box.append(tutSection('Reading the task list',
              el('div', 'qc-tut-two', ''),
            ));
            const two = box.querySelector('.qc-tut-two');
            two.append(rows, el('ul', 'qc-tut-list', ''));
            const ul = two.querySelector('.qc-tut-list');
            for (const line of [
              'The yellow NEXT TASK box and the ▶ row show what to do now.',
              'A tick ✓ means done. “late” means it was done more than a little after its time.',
              'Too early? The game tells you: “Not yet – … is at …”.',
              'Skipped meals or pills are marked “missed” and can no longer be done – and they affect how Margaret feels.',
              'At the end of the day you see how many tasks were missed.',
            ]) ul.appendChild(el('li', '', line));
          },
        },
        // 3. Moving and using things
        {
          title: 'Moving around and using things',
          build: (box) => {
            box.append(el('p', 'qc-tut-lead', 'You only need a few keys. They are always shown at the bottom of the screen while you play.'), keysPicture());
            const steps = el('div', 'qc-tut-steps');
            const step = (n, icon, title, text, extra = null) => {
              const s = el('div', 'qc-tut-step');
              s.append(el('div', 'qc-tut-step-n', String(n)), tutIcon(icon, 52), el('div', 'qc-tut-card-title', title), el('div', 'qc-tut-card-text', text));
              if (extra) s.append(extra);
              return s;
            };
            const bubble = el('span', 'qc-tut-bubble', 'E · Oven');
            const tick = el('span', 'qc-tut-bubble ok', '✓ Cook breakfast');
            steps.append(
              step(1, 'house', 'Walk there', 'Use the arrow keys (or W A S D) to walk Margaret to the object.'),
              step(2, 'oven', 'Look for the hint', 'When she is close enough, a small hint appears above her.', bubble),
              step(3, 'check', 'Press the key', 'Press E (or Space at the bed). The task ticks in the list.', tick)
            );
            box.append(tutSection('Doing a task in three steps', steps));
            box.append(tutSection('Good to know', tutGrid([
              tutCard('sink', 'Some tasks take a moment', 'Washing up, eating and resting on the sofa take a few seconds. She cannot walk until they are finished.'),
              tutCard('bed', 'The bed uses Space', 'Space gets her up in the morning and puts her to bed in the evening.'),
              tutCard('pendant', 'P is her help pendant', 'It works at any time, wherever she is, and calls for help.'),
              tutCard('clock', 'Watch the clock', 'The clock top-left shows the time of day. A whole day lasts at most 3 minutes.'),
            ])));
          },
        },
        // 4. When the house talks to you
        {
          title: 'When the house talks to you',
          build: (box) => {
            box.append(el('p', 'qc-tut-lead', 'Sometimes the house notices something and talks to Margaret. Depending on the home, it can be a calm message or a loud alarm:'));
            const two = el('div', 'qc-tut-two');
            const calm = el('div', 'qc-tut-example');
            calm.append(el('div', 'qc-tut-ex-title', 'A calm message'),
              stylePicture('gentle', { severity: 'LOW', text: 'Time for your pills.' }),
              el('div', 'qc-tut-card-text', 'A soft glow and chime, with a LOW / MEDIUM / HIGH tag.'));
            const loud = el('div', 'qc-tut-example');
            loud.append(el('div', 'qc-tut-ex-title', 'A loud alarm'),
              stylePicture('loud', { severity: 'MEDIUM', text: 'OVEN LEFT ON' }),
              el('div', 'qc-tut-card-text', 'A loud sound and a red pop-up. You can still walk behind it.'));
            two.append(calm, loud);
            box.append(two);
            const card = el('div', 'qc-tut-storycard', 'You feel a little tired after lunch.'); // example only, not a card from the game
            box.append(tutSection('Story cards: how she feels',
              el('div', 'qc-tut-two', ''),
            ));
            const st = box.querySelectorAll('.qc-tut-two')[1];
            st.append(card, el('p', 'qc-tut-text', 'Sometimes a dark card tells you how Margaret feels or what happens to her. The card is the truth. The house cannot read the cards: it only knows what its devices notice.'));
            const replies = el('div', 'qc-tut-replies');
            for (const [k, title, text] of [
              ['1', 'I’m fine', 'if she is fine'],
              ['2', 'Call my carer', 'if she needs her carer'],
              ['3', 'Emergency', 'if it is an emergency'],
              ['P', 'Help pendant', 'works at any time'],
            ]) {
              const r = el('div', 'qc-tut-reply');
              r.append(el('span', `qc-cap${k === 'P' ? ' pendant' : ''}`, k), el('div', 'qc-tut-card-title', title), el('div', 'qc-tut-card-text', text));
              replies.appendChild(r);
            }
            box.append(tutSection('Answering the house', el('p', 'qc-tut-text', 'When the house asks how you are, answer as Margaret would, based on how she feels:'), replies));
            box.append(tutSection('Who was told', tutGrid([
              tutCard('phone', 'The Alerts panel', 'Shows messages such as “Your carer was notified.”, newest at the top.'),
              tutCard('ambulance', 'Help called today', 'A counter at the top of the Alerts panel counts every call for help that day.'),
            ])));
          },
        },
        // 5. Things that can happen
        {
          title: 'Things can happen, like in real life',
          build: (box) => {
            box.append(el('p', 'qc-tut-lead', 'Margaret’s days are not always quiet. Things can happen to her that happen to real people living alone, for example:'));
            box.append(tutGrid([
              tutCard('oven', 'Something left on', 'Distractions happen: the doorbell, a phone call…'),
              tutCard('pills', 'Pills forgotten', 'Her pills matter for her heart and blood pressure.'),
              tutCard('fall', 'A fall', 'A trip at home can leave her on the floor.'),
              tutCard('unwell', 'Feeling unwell', 'A card tells you how her body feels.'),
              tutCard('lock', 'The front door', 'It should be locked before bed.'),
              tutCard('night', 'At night', 'She may wake up and need the toilet.'),
            ], 'three'));
            box.append(tutSection('What you do has consequences', tutGrid([
              tutCard('weak', 'Skipping a meal', 'She feels weak and walks more slowly for the rest of the day.'),
              tutCard('heart', 'Missing her pills', 'She can become unwell and need help.'),
              tutCard('ambulance', 'Help that comes too late', 'Just like in real life, she can end up in hospital – or worse.'),
              tutCard('lock', 'Leaving the door unlocked', 'Her carer may be told at bedtime.'),
            ])));
            box.append(el('p', 'qc-tut-note', 'There is no score and no right or wrong way to play. Just play as if this were your home.'));
          },
        },
        // 6. Three homes, questions, finish
        {
          title: 'Three days, three homes',
          build: (box) => {
            box.append(el('p', 'qc-tut-lead', 'Each of the three days takes place in a different version of Margaret’s smart home, so you try all three.'));
            const homes = el('div', 'qc-tut-homes');
            for (const [d, text] of [[1, 'The Day 1 home'], [2, 'The Day 2 home'], [3, 'The Day 3 home']]) {
              const h = el('div', 'qc-tut-homecard');
              h.append(tutIcon('house', 54), el('div', 'qc-tut-card-title', text), el('div', 'qc-tut-card-text', `Day ${d} of 3 · at most 3 minutes`));
              homes.appendChild(h);
            }
            box.append(homes);
            box.append(tutGrid([
              tutCard('sliders', 'On one day, you design the home', 'Before that day you choose which devices are switched on and how the house alerts you. A meter shows how much the house would see of your life.'),
              tutCard('chart', 'After each day: a few quick questions', 'Six one-click questions about that day’s home. Each question tells you what 1 and 5 mean.'),
              tutCard('people', 'At the end: compare the homes', 'Pick which home you would choose for yourself or for a relative.'),
              tutCard('check', 'Your answers stay anonymous', 'Everything is saved under a participant number, never your name.'),
            ]));
            box.append(el('p', 'qc-tut-note', 'Next: the consent screen and three short questions about you. Then the instructions are read aloud, and Day 1 begins.'));
          },
        },
      ];
    }

    // Session overview strip (page 1)
    function tutFlow() {
      const flow = el('div', 'qc-tut-flow');
      const steps = [['check', 'Consent'], ['people', 'Instructions'], ['house', '3 days of play'], ['chart', 'Quick questions'], ['sliders', 'Compare the homes']];
      steps.forEach(([icon, label], i) => {
        const s = el('div', 'qc-tut-flow-step');
        s.append(tutIcon(icon, 40), el('div', '', label));
        flow.appendChild(s);
        if (i < steps.length - 1) flow.appendChild(el('span', 'qc-tut-arrow', '→'));
      });
      return flow;
    }

    // 1. Tutorial (before the consent screen). Back / Next through the pages; logged as tutorial_done.
    function tutorialScreen() {
      state.phase = 'tutorial';
      const startedAt = performance.now();
      const pages = tutorialPages();
      return openScreen((panel, done) => {
        panel.classList.add('qc-tut');
        let page = 0;
        const render = () => {
          panel.replaceChildren();
          const head = el('div', 'qc-tut-head');
          const dots = el('div', 'qc-tut-dots');
          pages.forEach((_, i) => dots.appendChild(el('span', `qc-tut-dot${i === page ? ' on' : i < page ? ' seen' : ''}`, '')));
          head.append(el('span', 'qc-tut-kicker', `How the game works · ${page + 1} of ${pages.length}`), dots);
          panel.append(head, el('h2', '', pages[page].title));
          const box = el('div', 'qc-tut-body');
          pages[page].build(box);
          panel.appendChild(box);
          const nav = el('div', 'qc-tut-nav');
          const back = el('button', 'qc-btn qc-btn-secondary', '← Back');
          back.type = 'button';
          back.disabled = page === 0;
          back.addEventListener('click', () => {
            page -= 1;
            render();
          });
          const last = page === pages.length - 1;
          const next = el('button', 'qc-btn', last ? 'Continue to consent →' : 'Next →');
          next.type = 'button';
          next.addEventListener('click', () => {
            if (last) {
              logEvent('tutorial_done', `pages=${pages.length};seconds=${round1((performance.now() - startedAt) / 1000)}`);
              done();
              return;
            }
            page += 1;
            render();
          });
          nav.append(back, next);
          panel.appendChild(nav);
          qcScreen.scrollTop = 0;
        };
        render();
      });
    }

    // 2. Consent and pre-questionnaire (one screen). Logged in File 3 with day = 0.
    function preQuestionnaireScreen() {
      state.phase = 'pre';
      dayRealStartMs = performance.now();
      return openScreen((panel, done) => {
        panel.append(el('h2', '', 'Welcome to Quiet Care'), el('p', '', `Participant ${session.player}`));
        const note = el('div', 'qc-content-note');
        note.append(
          el('strong', '', 'Content note. '),
          document.createTextNode('This game includes serious health events, such as a fall and a heart attack. The person in the game can be taken to hospital or die. You can stop at any time without giving a reason. Your answers and game actions are saved under a participant number (no name) to the research team’s Google Drive.')
        );
        panel.appendChild(note);
        const consent = el('label', 'qc-consent');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        consent.append(cb, document.createTextNode(' I have read the note above and agree to take part.'));
        panel.appendChild(consent);
        panel.appendChild(el('h3', '', 'A few questions about you'));
        const answers = {};
        const btn = el('button', 'qc-btn', 'Continue');
        btn.type = 'button';
        btn.disabled = true;
        const check = () => {
          btn.disabled = !(cb.checked && PRE_QUESTIONS.every((q) => answers[q.id]));
        };
        cb.addEventListener('change', check);
        for (const q of PRE_QUESTIONS) {
          panel.appendChild(choiceQuestion(q, (v) => {
            answers[q.id] = { v, stamp: ratingStamp(false) };
            check();
          }));
        }
        btn.addEventListener('click', () => {
          logEvent('consent', 'given');
          for (const q of PRE_QUESTIONS) addRating(q.id, answers[q.id].v, answers[q.id].stamp, 0);
          persistSession();
          done();
        });
        panel.appendChild(btn);
      });
    }

    // Picture of the keys (instructions screen; the same keys stay visible in the controls strip)
    function keysPicture() {
      const pic = el('div', 'qc-keys-pic');
      const key = (label, cls = '') => el('span', `qc-cap ${cls}`, label);
      const group = (caps, caption) => {
        const g = el('div', 'qc-key-group');
        const row = el('div', 'qc-key-caps');
        row.append(...caps);
        g.append(row, el('div', 'qc-key-caption', caption));
        return g;
      };
      const arrows = el('div', 'qc-arrows');
      arrows.append(el('span', 'qc-cap-gap'), key('↑'), el('span', 'qc-cap-gap'), key('←'), key('↓'), key('→'));
      pic.append(
        group([arrows], 'Move'),
        group([key('E')], 'Use'),
        group([key('Space', 'wide')], 'Get in / out of bed'),
        group([key('1')], 'I’m fine'),
        group([key('2')], 'Call my carer'),
        group([key('3')], 'Emergency'),
        group([key('P', 'pendant')], 'Help pendant'),
      );
      return pic;
    }

    // 3. Instructions screen (read aloud, identical for everyone). No tutorial, no practice round.
    function instructionsScreen() {
      return openScreen((panel, done) => {
        state.phase = 'instructions';
        panel.append(
          el('h2', '', 'Instructions'),
          el('p', 'qc-instructions',
            'You play Margaret, 78. She lives alone and has heart problems and high blood pressure, so taking her pills on time really matters. Go through her day using the task list. Her house has smart devices that sometimes talk to her. Sometimes a short card tells you how she feels. The card is the truth. The house cannot read the cards: it only knows what its devices notice. When the house asks how you are, answer as she would, based on how she feels: 1 if she is fine, 2 if she needs her carer, 3 if it is an emergency. P is her help pendant and works at any time. Things can happen to her that happen to real people living alone. What you do has the consequences it would have in real life. Move with the arrow keys, use things with E, and get in or out of bed with Space. The keys are always shown at the bottom of the screen. There is no score. Just play as if this were your home.'),
          keysPicture()
        );
        const btn = el('button', 'qc-btn', 'Start Day 1');
        btn.type = 'button';
        btn.addEventListener('click', () => {
          logEvent('instructions_done', '');
          done();
        });
        panel.appendChild(btn);
      });
    }

    // Small pictures of the two alert styles (C setup screen and the final comparison)
    function stylePicture(style, sample = null) {
      if (style === 'loud') {
        const m = el('div', 'qc-mock alarm');
        m.append(el('div', 'qc-mock-head', '⚠ ALARM ⚠'), el('b', '', sample ? sample.text : 'OVEN LEFT ON'), el('div', 'qc-mock-keys', '1 I’m fine · 2 Call my carer · 3 Emergency'));
        return m;
      }
      const sev = sample ? sample.severity : 'MEDIUM';
      const m = el('div', `qc-mock calm sev-${sev}`);
      m.append(el('span', 'qc-tag', sev), el('div', '', `🔊 ${sample ? sample.text : 'You left the oven on.'}`), el('div', 'qc-mock-keys', '1 I’m fine · 2 Call my carer · 3 Emergency'));
      return m;
    }

    // 2-second example of a cue style ("Try it")
    function previewCue(style, host) {
      ensureAudio();
      const ms = (CFG.cSetup.previewS || 2) * 1000;
      host.classList.add(style === 'loud' ? 'qc-preview-loud' : 'qc-preview-gentle');
      if (style === 'loud') {
        sounds.alarm();
        setTimeout(() => sounds.alarm(), 1000);
      } else {
        sounds.chime();
      }
      setTimeout(() => host.classList.remove('qc-preview-loud', 'qc-preview-gentle'), ms);
    }

    // Condition C setup screen: alert style (must pick one) + devices on a picture of the flat (intrusiveness meter, max 28)
    function setupScreenC(dayNumber) {
      state.phase = 'setup';
      return openScreen((panel, done) => {
        const cfg = { motion: [], speaker: [], camera: [], pills: false, ovenAutoOff: false, door: false };
        let alertStyle = CFG.cSetup.alertStyleDefault || null;
        panel.append(
          el('h2', '', `Day ${dayNumber}: choose your smart home`),
          el('p', '', 'Today you decide how the house alerts you and which devices it has.')
        );

        // 1. Alert style
        panel.appendChild(el('h3', '', '1. How should the house alert you?'));
        const styles = el('div', 'qc-style-row');
        const startBtn = el('button', 'qc-btn', `Start the day`);
        startBtn.type = 'button';
        const styleCards = {};
        const STYLE_INFO = {
          gentle: { title: 'Gentle cues', text: 'A soft light in the room, a quiet chime and a short message.' },
          loud: { title: 'Loud alarms', text: 'A loud alarm and a large red message on the screen.' },
        };
        for (const s of CFG.cSetup.alertStyles) {
          const card = el('div', 'qc-style-card');
          const pick = el('button', 'qc-style-pick');
          pick.type = 'button';
          pick.setAttribute('aria-pressed', 'false');
          const pic = stylePicture(s);
          pick.append(el('span', 'qc-style-radio'), el('strong', '', STYLE_INFO[s].title), el('span', 'qc-style-text', STYLE_INFO[s].text));
          pick.addEventListener('click', () => {
            if (alertStyle !== s) {
              alertStyle = s;
              logEvent('alert_style', s);
            }
            for (const [k, c] of Object.entries(styleCards)) {
              c.card.classList.toggle('sel', k === s);
              c.pick.setAttribute('aria-pressed', k === s ? 'true' : 'false');
            }
            update();
          });
          const tryBtn = el('button', 'qc-try', '▶ Try it');
          tryBtn.type = 'button';
          tryBtn.addEventListener('click', () => previewCue(s, pic));
          card.append(pick, pic, tryBtn);
          styles.appendChild(card);
          styleCards[s] = { card, pick };
        }
        panel.appendChild(styles);

        // 2. Devices
        panel.appendChild(el('h3', '', '2. Which devices are switched on?'));
        const sticky = el('div', 'qc-sticky');
        const meterText = el('div', 'qc-meter-text', '');
        const meter = el('div', 'qc-meter');
        const fill = el('div', 'qc-meter-fill');
        meter.appendChild(fill);
        sticky.append(meterText, meter, el('p', 'qc-meter-note', 'More devices keep you safer, but the house sees more of your life.'));
        panel.appendChild(sticky);
        const update = () => {
          const score = intrusivenessScore(cfg);
          fill.style.width = `${(score / CFG.cSetup.meterMax) * 100}%`;
          meterText.textContent = `Intrusiveness: ${score} / ${CFG.cSetup.meterMax}`;
          startBtn.disabled = !alertStyle;
          startBtn.title = alertStyle ? '' : 'Choose how the house alerts you first';
        };

        const toggle = (label, isOn, flip, logKey, points) => {
          const b = el('button', 'qc-toggle');
          b.type = 'button';
          b.append(document.createTextNode(label), el('span', 'qc-pts', `+${points}`));
          const sync = () => {
            const on = isOn();
            b.classList.toggle('on', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
          };
          sync();
          b.addEventListener('click', () => {
            flip();
            sync();
            logEvent('device_toggle', `${logKey}=${isOn() ? 'on' : 'off'}`);
            update();
          });
          return b;
        };
        const roomToggle = (type, room, label, points) => toggle(label, () => cfg[type].includes(room), () => {
          const i = cfg[type].indexOf(room);
          if (i >= 0) cfg[type].splice(i, 1);
          else cfg[type].push(room);
        }, `${type}:${room}`, points);
        const flagToggle = (key, label, points) => toggle(label, () => cfg[key], () => { cfg[key] = !cfg[key]; }, key, points);

        // Picture of the flat with toggles per room (same arrangement as the floor plan)
        const plan = el('div', 'qc-plan');
        const ROOMS = [
          { room: 'bathroom', name: 'Bathroom', cls: 'r-bath', camera: null, note: 'Never a camera here' },
          { room: 'kitchen', name: 'Kitchen', cls: 'r-kit', camera: 3 },
          { room: 'hall', name: 'Hall (front door)', cls: 'r-hall', camera: 3 },
          { room: 'living', name: 'Living room', cls: 'r-liv', camera: 3 },
          { room: 'bedroom', name: 'Bedroom', cls: 'r-bed', camera: 4, cameraLabel: 'Camera (optional)' },
        ];
        for (const r of ROOMS) {
          const box = el('div', `qc-plan-room ${r.cls}`);
          box.appendChild(el('div', 'qc-plan-name', r.name));
          const btns = el('div', 'qc-plan-btns');
          btns.append(roomToggle('motion', r.room, 'Motion sensor', 1), roomToggle('speaker', r.room, 'Speaker', 1));
          if (r.camera) btns.appendChild(roomToggle('camera', r.room, r.cameraLabel || 'Camera with AI', r.camera));
          if (r.note) btns.appendChild(el('span', 'qc-plan-note', r.note));
          box.appendChild(btns);
          plan.appendChild(box);
        }
        plan.appendChild(el('div', 'qc-plan-balcony', 'Balcony'));
        panel.appendChild(plan);

        const whole = el('div', 'qc-whole');
        whole.append(
          flagToggle('pills', 'Pill dispenser reminders', 2),
          flagToggle('ovenAutoOff', 'Auto oven shut-off', 2),
          flagToggle('door', 'Door sensor', 1)
        );
        const always = (label) => {
          const b = el('button', 'qc-toggle on', label);
          b.type = 'button';
          b.disabled = true;
          b.appendChild(el('span', 'qc-pts', 'always on'));
          return b;
        };
        whole.append(always('Oven detection'), always('Help pendant'));
        panel.append(el('h4', '', 'Whole home'), whole);

        startBtn.addEventListener('click', () => {
          if (!alertStyle) return;
          const n = normalizeDevices(cfg);
          logEvent('devices_config', devicesConfigString(n, alertStyle), { intrusiveness_score: intrusivenessScore(n) });
          done({ devices: n, alertStyle });
        });
        panel.appendChild(startBtn);
        update();
      });
    }

    // After each day: R1a–R5 on one screen
    function ratingScreen(dayNumber) {
      state.phase = 'rating';
      return openScreen((panel, done) => {
        // End-of-day line (Section 6): "This day has ended. Tasks missed: n", then the names of the missed tasks
        const missed = lastDayMissed || [];
        const endLine = el('div', 'qc-day-end');
        endLine.append(el('strong', '', `This day has ended. Tasks missed: ${missed.length}`));
        if (missed.length) endLine.append(el('div', 'qc-missed-names', missed.map((id) => TASK_BY_ID[id].label).join(' · ')));
        panel.append(endLine, el('h2', '', `End of Day ${dayNumber}`),
          el('p', 'qc-note', 'Think about the home you lived in today. One click per question. Each question says what 1 and 5 mean.'));
        const answers = {};
        const btn = el('button', 'qc-btn', 'Continue');
        btn.type = 'button';
        btn.disabled = true;
        for (const q of DAY_QUESTIONS) {
          panel.appendChild(choiceQuestion({ ...q, options: SCALE5 }, (v) => {
            answers[q.id] = { v, stamp: ratingStamp() };
            btn.disabled = DAY_QUESTIONS.some((x) => !answers[x.id]);
          }));
        }
        btn.addEventListener('click', () => {
          for (const q of DAY_QUESTIONS) addRating(q.id, answers[q.id].v, answers[q.id].stamp, dayNumber);
          logEvent('ratings_done', `day=${dayNumber}`);
          persistSession();
          done();
        });
        panel.appendChild(btn);
      });
    }

    // SUS: once only, right after the rating screen of the Condition C day
    function susScreen(dayNumber) {
      state.phase = 'sus';
      return openScreen((panel, done) => {
        panel.append(el('h2', '', 'About today’s smart home'),
          el('p', 'qc-note', 'The home you chose today. One click per statement. (1 = strongly disagree, 5 = strongly agree)'));
        const answers = {};
        const btn = el('button', 'qc-btn', 'Continue');
        btn.type = 'button';
        btn.disabled = true;
        for (const q of SUS_QUESTIONS) {
          panel.appendChild(choiceQuestion({ ...q, options: SCALE5 }, (v) => {
            answers[q.id] = { v, stamp: ratingStamp() };
            btn.disabled = SUS_QUESTIONS.some((x) => !answers[x.id]);
          }));
        }
        btn.addEventListener('click', () => {
          for (const q of SUS_QUESTIONS) addRating(q.id, answers[q.id].v, answers[q.id].stamp, dayNumber);
          const sus = susScore(answers);
          const summary = session.daySummaries.find((d) => d.day === dayNumber);
          if (summary) summary.sus_score = sus;
          logEvent('sus_done', `sus=${sus}`);
          persistSession();
          done();
        });
        panel.appendChild(btn);
      });
    }

    // 5. Final comparison (F1–F4): each home with one of its alerts (C in the style she chose)
    function finalComparisonScreen() {
      state.phase = 'final';
      dayRealStartMs = performance.now();
      return openScreen((panel, done) => {
        panel.append(el('h2', '', 'Compare the three homes'), el('p', 'qc-note', 'Each day you lived in a different smart home. Here is one alert from each home.'));
        const homes = el('div', 'qc-homes');
        for (let d = 0; d < TOTAL_DAYS; d++) {
          const cond = session.order[d];
          const sample = session.daySamples[d] || null;
          const style = sample ? sample.style : cond === 'A' ? 'loud' : cond === 'B' ? 'gentle' : session.alertStyles[d + 1] || 'gentle';
          const card = el('div', 'qc-home');
          card.append(el('div', 'qc-home-title', `The Day ${d + 1} home`), stylePicture(style, sample));
          homes.appendChild(card);
        }
        panel.appendChild(homes);
        const answers = {};
        const btn = el('button', 'qc-btn', 'Finish');
        btn.type = 'button';
        btn.disabled = true;
        const dayOptions = [1, 2, 3].map((d) => ({ v: d, label: `The Day ${d} home` }));
        for (const q of FINAL_QUESTIONS) {
          panel.appendChild(choiceQuestion({ ...q, options: dayOptions }, (v) => {
            answers[q.id] = { v, stamp: ratingStamp(false) };
            btn.disabled = FINAL_QUESTIONS.some((x) => !answers[x.id]);
          }));
        }
        btn.addEventListener('click', () => {
          for (const q of FINAL_QUESTIONS) {
            const d = answers[q.id].v;
            addRating(q.id, session.order[d - 1], answers[q.id].stamp, 4, d); // answer = condition A/B/C of that home
          }
          persistSession();
          done();
        });
        panel.appendChild(btn);
      });
    }

    // After a death: the screen fades to grey, then "This day has ended." The game continues with the rating screen.
    function deathScreen() {
      return new Promise((resolve) => {
        qcScreen.replaceChildren();
        qcScreen.className = 'qc-death';
        const msg = el('div', 'qc-death-text', 'Nobody knew she needed help. She died at home.');
        qcScreen.appendChild(msg);
        setTimeout(() => {
          msg.textContent = 'This day has ended.';
        }, 3500);
        setTimeout(() => {
          qcScreen.className = 'qc-hidden';
          qcScreen.replaceChildren();
          resolve();
        }, 7000);
      });
    }

    // ======================================================================
    // CSV EXPORT (four files: Pxx_events / _incidents / _ratings / _days) and automatic upload
    // to the research team's Google Drive (Section 13)
    // ======================================================================

    function csvCell(v) {
      if (v == null) return '';
      const s = String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }

    function toCsv(rows, cols) {
      return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';
    }

    function downloadText(filename, text, type = 'text/csv;charset=utf-8') {
      const blob = new Blob([type.startsWith('text/csv') ? '﻿' : '', text], { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    // File names use the participant ID as typed; characters not allowed in file names become _
    function safeName(s) {
      return String(s || 'P00').replace(/[/\\:*?"<>|]/g, '_').trim() || 'P00';
    }

    function sessionCsvFiles(s, partial = false) {
      const pid = safeName(s.player);
      const tag = partial ? '_partial' : '';
      return [
        [`${pid}_events${tag}.csv`, toCsv(s.events || [], EVENT_COLS)],
        [`${pid}_incidents${tag}.csv`, toCsv(s.incidents || [], INCIDENT_COLS)],
        [`${pid}_ratings${tag}.csv`, toCsv(s.ratings || [], RATING_COLS)],
        [`${pid}_days${tag}.csv`, toCsv(s.daySummaries || [], DAY_COLS)],
      ];
    }

    function exportSessionCsv(s = session, partial = false) {
      if (!s) return;
      sessionCsvFiles(s, partial).forEach(([name, text], i) => setTimeout(() => downloadText(name, text), i * 450));
    }

    // Writes an upload_ok / upload_failed row into File 1 of any stored session (part of the next upload attempt)
    function logSessionEvent(s, type, detail) {
      const lastDay = (s.days && s.days.length) || 1;
      s.events.push({
        participant_id: s.player,
        day: lastDay,
        condition: s.order ? s.order[lastDay - 1] || '' : '',
        variant: lastDay,
        timestamp_s: s === session ? round1(state.dayElapsedMs / 1000) : '',
        game_clock: s === session ? clockOverride || gameClock(state.dayElapsedMs / 1000) : '',
        wall_clock: wallClock(),
        event_type: type,
        incident: '',
        detail,
        room: '',
        active_task: '',
      });
    }

    function saveStoredSession(s) {
      const all = loadSessions();
      const i = all.findIndex((x) => x.id === s.id);
      if (i >= 0) all[i] = s;
      else all.push(s);
      saveSessions(all);
    }

    const uploadConfigured = () => {
      const ep = String(CFG.upload.endpoint || '');
      return /^https:\/\//.test(ep) && !ep.includes('…') && !ep.includes('...');
    };

    // One HTTPS POST per session with the four files as text and the participant ID.
    // The Apps Script answers with the saved file names; only then is the upload confirmed.
    async function postSessionOnce(s, partial) {
      if (!uploadConfigured()) throw new Error('upload.endpoint not set in config.js');
      const files = sessionCsvFiles(s, partial).map(([name, content]) => ({ name, content }));
      const body = JSON.stringify({
        key: CFG.upload.key,
        participant_id: s.player, // the participant ID only, never a name or e-mail
        partial,
        session_id: s.id,
        files,
      });
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), (CFG.upload.timeoutS || 15) * 1000);
      try {
        // text/plain keeps this a "simple" request (no CORS preflight), which Apps Script web apps accept
        const res = await fetch(CFG.upload.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body,
          redirect: 'follow',
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || data.ok !== true) throw new Error((data && data.error) || 'rejected');
        const saved = Array.isArray(data.saved) ? data.saved : [];
        // Check that all four files are listed (a clash adds the upload time to the name)
        const missing = files.filter((f) => !saved.some((n) => n === f.name || n.startsWith(f.name.replace(/\.csv$/, '_'))));
        if (missing.length) throw new Error(`not saved: ${missing.map((f) => f.name).join(' ')}`);
        return saved;
      } finally {
        clearTimeout(timer);
      }
    }

    // Upload with retries (3 retries, 5 s apart). Logs upload_ok / upload_failed. Returns true when confirmed.
    async function uploadSession(s, { partial = false, onStatus = null } = {}) {
      const attempts = 1 + (CFG.upload.retries || 0);
      for (let a = 1; a <= attempts; a++) {
        try {
          if (onStatus) onStatus(a);
          const saved = await postSessionOnce(s, partial);
          logSessionEvent(s, 'upload_ok', `files=${saved.join(' ')}${partial ? ';partial' : ''}`);
          s.uploadStatus = 'sent';
          s.uploadedAt = new Date().toISOString();
          saveStoredSession(s);
          return true;
        } catch (err) {
          logSessionEvent(s, 'upload_failed', `attempt=${a};error=${String(err && err.message ? err.message : err).slice(0, 120)}`);
          s.uploadStatus = 'waiting';
          saveStoredSession(s);
          if (!uploadConfigured()) break; // no endpoint: retrying cannot help
          if (a < attempts) await new Promise((r) => setTimeout(r, (CFG.upload.retryDelayS || 5) * 1000));
        }
      }
      return false;
    }

    // On the next start: send waiting sessions first; crashed sessions (closed window) go up marked _partial
    let uploadQueueRunning = false;
    async function processUploadQueue() {
      if (uploadQueueRunning || !uploadConfigured()) return;
      uploadQueueRunning = true;
      try {
        for (const s of loadSessions()) {
          if (session && s.id === session.id) continue;
          if (s.uploadStatus === 'sent' || !s.events || !s.events.length) continue;
          if (s.uploadStatus == null && s.completed) continue; // sessions from older builds
          const partial = !s.completed;
          await uploadSession(s, { partial });
          renderUploadStatus();
        }
      } finally {
        uploadQueueRunning = false;
      }
    }

    // 6. Export screen: "Saving your results…" → "Results saved" (or the facilitator message) → "Thank you"
    function exportScreen() {
      state.phase = 'export';
      return openScreen((panel, done) => {
        const title = el('h2', '', 'Saving your results…');
        const status = el('p', 'qc-note', 'Please wait a moment.');
        panel.append(title, status);
        if (CFG.upload.alsoDownload) exportSessionCsv(session); // local backup, always
        uploadSession(session, {
          onStatus: (a) => { if (a > 1) status.textContent = `Trying again (${a - 1} of ${CFG.upload.retries})…`; },
        }).then((ok) => {
          persistSession();
          if (ok) {
            title.textContent = 'Results saved';
            status.textContent = 'Your results were saved to the research team’s Google Drive.';
          } else {
            title.textContent = 'Results not uploaded yet';
            status.textContent = 'Upload failed. The files are saved on this computer, and the game will try again next time it is opened.';
          }
          const btn = el('button', 'qc-btn', 'Continue');
          btn.type = 'button';
          btn.addEventListener('click', () => done(ok));
          panel.appendChild(btn);
          setTimeout(() => btn.focus(), 50);
        });
      });
    }

    function thankYouScreen() {
      state.phase = 'results';
      return openScreen((panel, done) => {
        panel.append(
          el('h2', '', 'Thank you'),
          el('p', '', 'Thank you for taking part. The game is over. The researcher will now ask you three short questions.')
        );
        const again = el('button', 'qc-btn qc-btn-secondary', 'Next participant (facilitator)');
        again.type = 'button';
        again.addEventListener('click', () => done('next'));
        panel.appendChild(again);
      }, { className: 'qc-thanks' });
    }

    // ======================================================================
    // SESSION FLOW: start → consent + pre-questionnaire → instructions → 3 days
    // (C setup before the C day, rating after each day, SUS after the C day) → final comparison → export
    // ======================================================================

    function playDay() {
      return new Promise((resolve) => {
        dayDoneResolver = resolve;
        panelApi.clearAlerts();
        state.phase = 'playing';
        setPlayingUi(true);
        setupDay();
        lastTimestamp = null;
        backgroundMessage(`Day ${state.dayIndex + 1} of ${TOTAL_DAYS} has started`);
      });
    }

    async function runSession(order) {
      const sessionAtStart = session;
      await tutorialScreen(); // brief illustrated tutorial before the consent screen
      await preQuestionnaireScreen();
      await instructionsScreen();
      for (let d = 0; d < TOTAL_DAYS; d++) {
        if (session !== sessionAtStart) return;
        state.dayIndex = d;
        state.dayElapsedMs = 0; // C setup rows are stamped at the start of the new day
        state.activeTask = null;
        clockOverride = null;
        if (d > 0) session.days.push(newDayStats(d + 1));
        const cond = order[d];
        state.condition = cond;
        applySkyPhase(0);
        if (cond === 'C') {
          deviceApi.setCondition('C', normalizeDevices({}));
          const choice = await setupScreenC(d + 1);
          state.alertStyle = choice.alertStyle;
          session.alertStyles[d + 1] = choice.alertStyle;
          deviceApi.setCondition('C', choice.devices);
        } else {
          state.alertStyle = cond === 'A' ? 'loud' : 'gentle';
          deviceApi.setCondition(cond);
        }
        const reason = await playDay();
        setPlayingUi(false);
        refreshDownloadLogsBtn();
        if (reason === 'death') await deathScreen();
        await ratingScreen(d + 1);
        if (cond === 'C') await susScreen(d + 1);
      }
      await finalComparisonScreen();
      endSession();
      await exportScreen();
      const next = await thankYouScreen();
      if (next === 'next') {
        playerInput.value = '';
        showStartScreen(false);
      }
    }

    // ======================================================================
    // INPUT HANDLING (Keyboard + Touch D-pad)
    // ======================================================================

    // keysDown holds e.code (physical keys), so WASD works on any keyboard layout
    const MOVE_CODES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
    const REPLY_CODES = {
      Digit1: 'fine', Numpad1: 'fine',
      Digit2: 'carer', Numpad2: 'carer',
      Digit3: 'emergency', Numpad3: 'emergency',
    };

    // Key presses are not logged one by one (stray_key, blocked_key, reply, pendant and interact are)
    function logKey() {}

    window.addEventListener('keydown', (e) => {
      // Let form fields (player name) receive normal typing
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) {
        return;
      }

      ensureAudio(); // browsers only allow sound after a key press / click

      if (state.phase !== 'playing') {
        if ((e.code === 'Space' || e.key === ' ') && !e.repeat && state.phase === 'loading' &&
            !loadingScreen.classList.contains('hidden')) {
          e.preventDefault();
          dismissLoadingScreen();
        }
        return;
      }

      if (MOVE_CODES.has(e.code) || e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
      }

      // While she is collapsed (I5-H), every key is disabled and logged as blocked_key
      if (state.collapsed && !e.repeat && e.code !== 'Backquote') {
        const keyName = e.code.replace(/^(Key|Digit|Numpad)/, '');
        if (/^(Arrow|Key[WASDEP]|Space|Digit[123]|Numpad[123])/.test(e.code)) logEvent('blocked_key', `key=${keyName}`);
        return;
      }

      // Debug overlay: ` (the key left of 1; ^ on German keyboards). D is a walking key now.
      if (e.code === 'Backquote' || e.key === '`') {
        if (!e.repeat) {
          state.debug = !state.debug;
          debugLayer.classList.toggle('hidden', !state.debug);
          debugHud.classList.toggle('hidden', !state.debug);
        }
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        if (!e.repeat) {
          logKey('Space');
          triggerSleepOrWake('Space');
        }
        return;
      }

      // E, 1/2/3 and P work at any time, also while she is locked or asleep
      if (e.code === 'KeyE') {
        if (!e.repeat) {
          logKey('E');
          interact();
        }
        return;
      }
      if (REPLY_CODES[e.code]) {
        if (!e.repeat) {
          logKey(e.code.replace(/^(Digit|Numpad)/, ''));
          reply(REPLY_CODES[e.code]);
        }
        return;
      }
      if (e.code === 'KeyP') {
        if (!e.repeat) {
          logKey('P');
          pressPendant();
        }
        return;
      }

      // Movement keys. While asleep they do nothing (Space gets her up).
      if (MOVE_CODES.has(e.code)) {
        keysDown.add(e.code);
      }
    });

    window.addEventListener('keyup', (e) => {
      keysDown.delete(e.code);
    });

    window.addEventListener('blur', () => {
      keysDown.clear();
      touchDirs.up = touchDirs.down = touchDirs.left = touchDirs.right = false;
      document.querySelectorAll('.dpad-btn.active').forEach((b) => b.classList.remove('active'));
    });

    document.querySelectorAll('.dpad-btn').forEach((btn) => {
      const dir = btn.dataset.dir;
      const setActive = (isActive) => {
        if (isActive && state.phase !== 'playing') return;
        touchDirs[dir] = isActive;
        btn.classList.toggle('active', isActive);
      };

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture(e.pointerId);
        setActive(true);
      });
      btn.addEventListener('pointerup', () => setActive(false));
      btn.addEventListener('pointercancel', () => setActive(false));
      btn.addEventListener('lostpointercapture', () => setActive(false));
    });

    // Touch buttons for E, 1, 2, 3 and P (placed right after the Sleep/Wake button)
    const touchExtra = document.createElement('div');
    touchExtra.id = 'touch-extra-btns';
    const TOUCH_KEYS = [
      { key: 'E', title: 'Interact', run: () => interact() },
      { key: '1', title: "I'm fine", run: () => reply('fine') },
      { key: '2', title: 'Call my carer', run: () => reply('carer') },
      { key: '3', title: 'Emergency', run: () => reply('emergency') },
      { key: 'P', title: 'Help pendant', run: () => pressPendant() },
    ];
    for (const k of TOUCH_KEYS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `touch-key-btn touch-key-${k.key.toLowerCase()}`;
      b.textContent = k.key;
      b.title = k.title;
      b.setAttribute('aria-label', k.title);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.phase !== 'playing') return;
        logKey(`${k.key} (touch)`);
        k.run();
      });
      touchExtra.appendChild(b);
    }
    touchActionBtn.insertAdjacentElement('afterend', touchExtra);

    // Converts arrow input (screen directions) into a grid-space velocity (tiles / second)
    // so the character moves at a consistent ON-SCREEN speed in every direction.
    function getMovementInputVector() {
      const up = keysDown.has('ArrowUp') || keysDown.has('KeyW') || touchDirs.up;
      const down = keysDown.has('ArrowDown') || keysDown.has('KeyS') || touchDirs.down;
      const left = keysDown.has('ArrowLeft') || keysDown.has('KeyA') || touchDirs.left;
      const right = keysDown.has('ArrowRight') || keysDown.has('KeyD') || touchDirs.right;

      const sx = (right ? 1 : 0) - (left ? 1 : 0);
      const sy = (down ? 1 : 0) - (up ? 1 : 0);
      if (sx === 0 && sy === 0) {
        return { gx: 0, gy: 0, movingLeftOnScreen: null };
      }

      const len = Math.hypot(sx, sy);
      const vxPx = (sx / len) * SCREEN_SPEED_PX;
      const vyPx = (sy / len) * SCREEN_SPEED_PX * VERTICAL_SCREEN_FACTOR;

      // Inverse of gridToScreen: screenX = (gx - gy) * 40, screenY = (gx + gy) * 20
      return {
        gx: (vxPx / 40 + vyPx / 20) / 2,
        gy: (vyPx / 20 - vxPx / 40) / 2,
        movingLeftOnScreen: sx !== 0 ? sx < 0 : null,
      };
    }

    function gridVelocityToScreenSpeed(vx, vy) {
      return Math.hypot((vx - vy) * 40, (vx + vy) * 20);
    }

    // ======================================================================
    // INITIAL RENDER & GAME LOOP
    // ======================================================================

    applySkyPhase(0);
    setPose('standing');
    refreshCharacter();
    updatePromptUI();

    let lastTimestamp = null;

    function tick(timestamp) {
      if (lastTimestamp === null) {
        lastTimestamp = timestamp;
      }
      const rawDtMs = timestamp - lastTimestamp;
      lastTimestamp = timestamp;

      const dtMs = Math.min(rawDtMs, 100);
      const dtSec = dtMs / 1000;

      if (!state.paused && state.phase === 'playing') {
        state.playClockMs += dtMs;
        trackSessionFrame(dtMs);
        updateSky(dtMs);
        updateRoomGlow(dtMs);
        if (state.phase === 'playing') updateIncidents(dtMs);

        // Held pose: no walking while locked; afterwards the first movement input releases it
        if (state.phase === 'playing' && state.heldPose) {
          const held = state.heldPose;
          if (!held.unlockLogged && !isMovementLocked()) {
            held.unlockLogged = true;
            if (held.onUnlock) held.onUnlock(); // e.g. ticks "Rest on the sofa" when the lock ends
          }
          if (state.heldPose && !isMovementLocked() && !state.collapsed) {
            const input = getMovementInputVector();
            if (input.gx !== 0 || input.gy !== 0) releasePose();
          }
        }

        if (state.phase === 'playing' && !state.sleepingTarget && !state.heldPose) {
          const input = getMovementInputVector();
          const isTryingToMove = input.gx !== 0 || input.gy !== 0;

          if (isTryingToMove && input.movingLeftOnScreen !== null && input.movingLeftOnScreen !== state.facingLeft) {
            state.facingLeft = input.movingLeftOnScreen;
            applyPoseTransform(state.pose);
          }

          // Frame-rate independent exponential smoothing toward the target velocity
          const rate = isTryingToMove ? ACCEL_RATE : DECEL_RATE;
          const blend = 1 - Math.exp(-rate * dtSec);
          // Needs-help state: she moves slowly (I3 25 %, I5 / PH 50 %) until help arrives. After a skipped meal she
          // moves at 75 % for the rest of the day; the lower of the two applies while the needs-help state lasts.
          const baseSpeed = state.weak ? WEAK_SPEED : 1;
          const speedMul = state.needsHelp ? Math.min(baseSpeed, state.needsHelp.speed) : baseSpeed;
          state.vx += (input.gx * speedMul - state.vx) * blend;
          state.vy += (input.gy * speedMul - state.vy) * blend;

          if (!isTryingToMove && gridVelocityToScreenSpeed(state.vx, state.vy) < 4) {
            state.vx = 0;
            state.vy = 0;
          }

          const stepDx = state.vx * dtSec;
          const stepDy = state.vy * dtSec;
          const prevX = state.x;
          const prevY = state.y;

          if (Math.hypot(stepDx, stepDy) > 1e-6) {
            const next = moveWithSubsteps(state.x, state.y, stepDx, stepDy);
            state.x = next.x;
            state.y = next.y;
          }

          const realVx = dtSec > 0 ? (state.x - prevX) / dtSec : 0;
          const realVy = dtSec > 0 ? (state.y - prevY) / dtSec : 0;

          // When blocked/sliding, keep only the velocity that actually happened so no
          // "stored" momentum pushes into walls and direction changes feel instant.
          if (Math.hypot(stepDx, stepDy) > 1e-6) {
            const intended = Math.hypot(state.vx, state.vy);
            const actual = Math.hypot(realVx, realVy);
            if (actual < intended * 0.98) {
              state.vx = realVx;
              state.vy = realVy;
            }
          }

          const movedDist = Math.hypot(state.x - prevX, state.y - prevY);
          const screenSpeed = gridVelocityToScreenSpeed(realVx, realVy);

          if (movedDist > 1e-5) {
            const dayStats = currentDayStats();
            if (dayStats) dayStats.distanceTiles += movedDist;
            refreshCharacter();
            state.nearInteraction = interactionAt(state.x, state.y);
          }

          const isWalkPose = state.pose === 'walk-1' || state.pose === 'walk-2';
          if (isTryingToMove && screenSpeed > 18) {
            state.walkGraceMs = WALK_GRACE_MS;
            const speedFactor = clamp(screenSpeed / SCREEN_SPEED_PX, 0.55, 1.25);
            state.walkTimerMs += dtMs * speedFactor;
            if (state.walkTimerMs >= WALK_FRAME_MS) {
              state.walkTimerMs %= WALK_FRAME_MS;
              state.walkFrameIndex = 1 - state.walkFrameIndex;
              setPose(state.walkFrameIndex === 0 ? 'walk-1' : 'walk-2');
            } else if (!isWalkPose) {
              setPose(state.walkFrameIndex === 0 ? 'walk-1' : 'walk-2');
            }
          } else if (isWalkPose) {
            state.walkGraceMs -= dtMs;
            if (state.walkGraceMs <= 0) {
              state.walkTimerMs = 0;
              setPose('standing');
            }
          }

          state.activeZone = detectInteractionZone(state.x, state.y);
          state.nearInteraction = interactionAt(state.x, state.y);
        }

        if (state.phase === 'playing') {
          updateOverdueTasks();
          updatePromptUI(); // cheap: only touches the DOM when the prompt changes
        }
      }

      requestAnimationFrame(tick);
    }

    document.addEventListener('visibilitychange', () => {
      state.paused = document.hidden;
      if (!document.hidden) {
        lastTimestamp = null;
      }
    });

    // ======================================================================
    // START SCREEN (facilitator): participant ID → condition order (override dropdown), upload status
    // ======================================================================

    const startScreen = document.getElementById('start-screen');
    const startForm = document.getElementById('start-form');
    const playerInput = document.getElementById('player-name');
    const playBtn = document.getElementById('play-btn');
    const uploadStatusWrap = document.getElementById('upload-status-wrap');
    const uploadStatusList = document.getElementById('upload-status-list');
    const orderSelect = document.getElementById('order-select');

    function el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    // Facilitator setting: upload status of past sessions (sent / waiting)
    function renderUploadStatus() {
      if (!uploadStatusList) return;
      const sessions = loadSessions().slice().reverse().slice(0, 20);
      uploadStatusList.replaceChildren();
      if (uploadStatusWrap) uploadStatusWrap.classList.toggle('is-empty', sessions.length === 0);
      for (const s of sessions) {
        const when = new Date(s.startedAt);
        const li = el('li');
        const status = s.uploadStatus === 'sent' ? 'sent' : 'waiting';
        li.append(
          el('span', 'h-name', s.player || 'Unknown'),
          el('span', 'h-meta', `${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}${s.completed ? '' : ' · partial'}`),
          el('span', `h-status ${status}`, status)
        );
        uploadStatusList.appendChild(li);
      }
      if (!sessions.length) uploadStatusList.appendChild(el('li', 'h-empty', 'No sessions in this browser yet.'));
    }

    function showStartScreen(prefill = true) {
      state.phase = 'start';
      setPlayingUi(false);
      if (prefill && !playerInput.value) playerInput.value = '';
      playBtn.disabled = playerInput.value.trim().length === 0;
      renderUploadStatus();
      refreshOrderPreview();
      startScreen.classList.remove('hidden');
      refreshDownloadLogsBtn();
      downloadLogsBtn.classList.add('qc-hidden');
      setTimeout(() => playerInput.focus(), 50);
      processUploadQueue().catch((err) => console.warn('[Upload] queue:', err));
    }

    // The condition order comes from the ID (P01 ABC, P02 ACB, P03 BAC, P04 BCA, P05 CAB, P06 CBA, P07+ repeat)
    // or can be set by hand with the override dropdown.
    const autoOpt = document.createElement('option');
    autoOpt.value = '';
    orderSelect.replaceChildren(autoOpt);
    for (const o of CONDITION_ORDERS) {
      const opt = document.createElement('option');
      opt.value = o;
      opt.textContent = `${o.split('').join(' → ')} (set by hand)`;
      orderSelect.appendChild(opt);
    }

    function refreshOrderPreview() {
      const raw = playerInput.value.trim();
      const auto = raw ? orderForParticipant(raw) : null;
      autoOpt.textContent = auto ? `Automatic from ID: ${auto.split('').join(' → ')}` : 'Automatic from participant ID';
    }
    refreshOrderPreview();

    playerInput.addEventListener('input', () => {
      playBtn.disabled = playerInput.value.trim().length === 0;
      refreshOrderPreview();
    });

    // Session-wide reset (the per-day part, incl. waking up in bed, is setupDay())
    function resetWorld() {
      keysDown.clear();
      touchDirs.up = touchDirs.down = touchDirs.left = touchDirs.right = false;
      document.querySelectorAll('.dpad-btn.active').forEach((b) => b.classList.remove('active'));
      state.x = BED_SIDE_POS.x;
      state.y = BED_SIDE_POS.y;
      state.vx = 0;
      state.vy = 0;
      state.sleepingTarget = null;
      state.heldPose = null;
      state.playClockMs = 0;
      state.activeZone = null;
      state.nearInteraction = null;
      state.walkTimerMs = 0;
      state.walkGraceMs = 0;
      state.facingLeft = false;
      state.skyIndex = 0;
      state.skyElapsedMs = 0;
      state.dayElapsedMs = 0;
      state.dayIndex = 0;
      state.activeTask = null;
      state.lightCue = null;
      state.collapsed = false;
      state.dead = false;
      state.endDayPending = null;
      clockOverride = null;
      carerState = null;
      for (const room of Object.keys(glowLevels)) {
        glowLevels[room] = 0;
        roomGlow.groups[room].setAttribute('opacity', 0);
      }
      autosaveTimerMs = 0;
      state.oven = { on: false, autoOffAtS: null, task: null };
      state.i7.done = false;
      state.i7.fired = false;
      resetIncidentsForDay();
      qcScreen.className = 'qc-hidden';
      qcScreen.replaceChildren();
      resetOverlays();
      hideAllRugs();
      renderDeviceBar();
      applySkyPhase(0);
      updateClockHud();
      setPose('standing');
      refreshCharacter();
      updatePromptUI();
      panelApi.clearAlerts();
    }

    // pid = participant ID exactly as typed; order = 'ABC' etc. (defaults to the order for that ID)
    function beginPlaying(pid, order = null) {
      ensureAudio();
      const useOrder = order && CONDITION_ORDERS.includes(order) ? order : orderForParticipant(pid);
      writeLastPlayer(pid);
      resetWorld();
      state.dayIndex = 0;
      state.condition = useOrder[0];
      startSession(pid, useOrder);
      startScreen.classList.add('hidden');
      showSidePanel();
      lastTimestamp = null;
      if (document.activeElement) document.activeElement.blur();
      runSession(useOrder).catch((err) => console.error('[Session] flow error:', err));
    }

    startForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const pid = playerInput.value.trim(); // the start screen does not accept an empty name
      if (!pid) return;
      beginPlaying(pid, orderSelect.value || null);
    });

    // After the final comparison: session_end (session length is checked against 15 min)
    function endSession() {
      state.phase = 'export';
      keysDown.clear();
      updatePromptUI();
      speechLayer.replaceChildren();
      clearAllCues();
      hideCard();
      setPlayingUi(false);
      if (!session) return;
      logEvent('session_end', `${TOTAL_DAYS} days completed`);
      session.completed = true;
      session.endedAt = new Date().toISOString();
      const lengthS = round1((performance.now() - session.startedPerf) / 1000);
      session.session_length_s = lengthS;
      const d1 = session.daySummaries.find((d) => d.day === 1);
      if (d1) d1.session_length_s = lengthS;
      persistSession();
    }

    // ======================================================================
    // PUBLIC API (console / debugging)
    // ======================================================================

    window.setPose = setPose;
    window.GrandmaGame = {
      state,
      CONFIG: CFG,
      COLLISION,
      setPose,
      holdPose,
      releasePose,
      isMovementLocked,
      poses: Object.keys(poseMap),
      overlays: overlayApi,
      rugs: {
        show: (key) => rugNodes[key] && (rugNodes[key].g.style.display = ''),
        hide: (key) => rugNodes[key] && (rugNodes[key].g.style.display = 'none'),
      },
      lightCue: lightCueApi,
      devices: deviceApi,
      interactionAt,
      rugAt,
      roomAt,
      isPositionFree,
      moveWithSubsteps, // debug: collision tests
      teleport(x, y) { // debug: GrandmaGame.teleport(8.5, 10)
        state.x = x;
        state.y = y;
        refreshCharacter();
        return isPositionFree(x, y);
      },
      INTERACTION_POINTS,
      RUG_AREAS,
      TRIP_ZONES,
      POSE_SPOTS,
      panel: panelApi,
      gameClock,
      interact, // same as E
      reply, // reply('fine' | 'carer' | 'emergency') — same as 1 / 2 / 3
      pressPendant, // same as P
      endDay, // endDay('bed' | 'timeout' | 'death')
      speaker: { say: speakerSay },
      tasks: {
        TASKS,
        next: nextTaskId,
        start: startTask,
        complete: completeTask,
        isDone: isTaskDone,
        active: () => state.activeTask,
        records: () => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(taskStates).map(([id, ts]) => [id, ts.rec])))),
      },
      hooks,
      incidents: {
        current: () => dayIncidents,
        variant: curVariant,
        DEFS: INCIDENT_DEFS,
      },
      exportCsv: () => exportSessionCsv(session),
      csvFiles: () => (session ? sessionCsvFiles(session) : []),
      upload: () => (session ? uploadSession(session) : Promise.resolve(false)),
      getSession: () => session,
      getAllSessions: loadSessions,
    };

    let loadingDismissed = false;

    function dismissLoadingScreen() {
      if (loadingDismissed) return;
      loadingDismissed = true;
      loadingScreen.classList.add('fade-out');
      setTimeout(() => loadingScreen.classList.add('hidden'), 420);
      setTimeout(() => showStartScreen(true), 260); // Start screen appears as the loading screen fades
      if (failedAssets.length > 0) {
        placeholderToast.classList.remove('hidden');
      }
    }

    dismissToastBtn.addEventListener('click', () => {
      placeholderToast.classList.add('hidden');
    });

    if (failedAssets.length > 0) {
      loadingStatus.textContent = `Loaded ${loadedAssets.length - failedAssets.length} / ${loadedAssets.length} SVGs (${failedAssets.length} placeholder${failedAssets.length > 1 ? 's' : ''} active)`;
      for (const a of failedAssets) {
        const li = document.createElement('li');
        li.textContent = a.filename;
        loadingErrorList.appendChild(li);
      }
      loadingErrors.classList.remove('hidden');
      continueBtn.addEventListener('click', dismissLoadingScreen, { once: true });
    } else {
      loadingStatus.textContent = 'Ready!';
      setTimeout(dismissLoadingScreen, 250);
    }

    requestAnimationFrame(tick);
  }

  window.addEventListener('DOMContentLoaded', initGame);
})();
