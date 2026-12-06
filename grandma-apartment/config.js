/* ==========================================================================
   Quiet Care — configuration (spec Section 15)
   Every timing lives here so it can be tuned after the pilot without touching
   game logic. Keep every lock at 5 s or less. Then freeze for all participants.
   ========================================================================== */
window.QC_CONFIG = {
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
  meals: { skippedAfterPlannedS: 15, weakSpeed: 0.75 }, // a meal not eaten 15 s after its planned time is skipped
  inactivity: { sameRoomS: 20, dayOnlyBeforeS: 144 }, // IC: 20 s in one room, during the day only
  sofa: { stillS: 5 },
  dizzy: { stillBeforeCheckInS: 3 },
  heartAttack: { symptomsS: 15, symptomSpeed: 0.5, cameraPromptAfterS: 0, motionPromptAfterS: 3, deathAfterCollapseS: 20 },
  notUp: { stillAfterWakeS: 6 },
  fall: { fallbackAfterS: 6, motionOnlyPromptAfterS: 3 },
  healthEvent: { fallbackAfterS: 6 }, // I5-D: fires wherever she is 6 s after the planned time
  night: { toiletAfterBedS: 3 },
  door: { deadlineS: 140, bedtimeCheckS: 144 },
  tasks: { washS: 2, eatS: 4, sofaLockS: 5 },
  dayHalfS: 90,

  // Walking speed in screen px / s. Tuned so the walk from the front door to the oven takes 4 s or less.
  walkSpeedPx: 190,

  // Automatic upload to Google Drive (Section 13). Paste the URL of the deployed Apps Script web app
  // (google-apps-script/Code.gs) and the same shared key that is set in that script.
  upload: {
    endpoint: 'https://script.google.com/macros/s/AKfycbymiYOjbFNVbFpoNZbooN7EaVx3w30dw5AFIJye8jn0vIjryeVT-9uhdEuutc2FiSp2mg/exec',
    key: 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAt',
    timeoutS: 15,
    retries: 3,
    retryDelayS: 5,
    alsoDownload: true,
  },

  cSetup: { alertStyles: ['gentle', 'loud'], alertStyleDefault: null, previewS: 2, meterMax: 28 },
  conditionOrders: ['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA'],

  // Carer phone view (carer.html) listens on this BroadcastChannel
  carerChannel: 'quiet-care-carer',

  // Optional overrides (uncomment to tune after the pilot):
  // schedule: [ { id: 'wash_up', open_s: 0, planned_s: 15 } ],          // task windows (t in seconds)
  // variants: { 1: { i3: { t: 126 } } },                                // incident times per day variant
  // tripZones: { living: { x1: 0.3, y1: 6.5, x2: 6.0, y2: 9.2 } },     // I3 trip zones (grid tiles)
};
