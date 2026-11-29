// Ordered screenshot scenes. Each scene navigates the already-launched app to a
// state, lets it settle, then a screencap is taken. Steps run in order:
//   { tap: 'testID' }  tap a view by its RN testID (resource-id)
//   { sleep: ms }      wait
//   { key: 'BACK' }    send a key event
// `cleanup` runs after the capture to reset state for the next scene.
//
// Order matters: the Add "start" screen (01) is captured before (02) creates a
// draft; (02) cleanup cancels the draft so the Today/Report/More scenes are clean.

export const SCENES = [
  {
    id: '01-add-start',
    caption: 'Start tracking in one tap',
    steps: [{ tap: 'tab-Add' }, { sleep: 500 }],
  },
  {
    id: '02-add-progress',
    caption: 'Log intensity & focus in the moment',
    steps: [
      { tap: 'tab-Add' },
      { tap: 'add-start' },
      { sleep: 600 },
      { tap: 'intensity-medium' },
      { sleep: 400 },
    ],
    cleanup: [{ tap: 'add-cancel' }, { sleep: 400 }],
  },
  {
    id: '03-today',
    caption: 'See your whole day at a glance',
    steps: [{ tap: 'tab-Today' }, { sleep: 600 }],
  },
  {
    id: '04-report',
    caption: 'Spot your patterns over 10 days',
    steps: [{ tap: 'tab-Report' }, { sleep: 900 }],
  },
  {
    id: '05-more-goal',
    caption: 'Set a daily goal that fits you',
    steps: [{ tap: 'tab-More' }, { sleep: 400 }, { tap: 'more-goal' }, { sleep: 600 }],
    cleanup: [{ key: 'BACK' }, { sleep: 300 }],
  },
];

// How long to wait for the first element after a cold app launch (bundle
// download from Metro on first run can be slow).
export const APP_READY_TESTID = 'tab-Add';
