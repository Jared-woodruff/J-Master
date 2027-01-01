// The map of the app: four steps a song goes through, the tabs inside each,
// and what they are called. Every screen, key, command and tooltip that
// names a part of the app takes its words from here.

export type StepId = 'clean' | 'sound' | 'loudness' | 'export';

/** Where you are: the overview, or one tab of one step. */
export type Place =
  | 'start'
  | 'problems' | 'edges'
  | 'style' | 'parts' | 'eq' | 'time' | 'match'
  | 'loudness'
  | 'export' | 'video';

export interface Tab {
  place: Place;
  name: string;
  /** What you do there, in one line. */
  hint: string;
  /** What somebody wants who looks for it, the way they would say it: the way in from the overview. */
  wish: string;
}

export interface Step {
  id: StepId;
  name: string;
  hint: string;
  tabs: readonly Tab[];
}

export const STEPS: readonly Step[] = [
  {
    id: 'clean', name: 'Clean up', hint: 'Put right what is wrong with the song',
    tabs: [
      { place: 'problems', name: 'Problems', hint: 'What is wrong with the song, and a fix for each', wish: 'Fix what is wrong' },
      { place: 'edges', name: 'Start and end', hint: 'Cut silence, fade in, fade out', wish: 'Cut or fade the start and end' },
    ],
  },
  {
    id: 'sound', name: 'Sound', hint: 'Give the song its colour, punch and width',
    tabs: [
      { place: 'style', name: 'Style', hint: 'Pick a style, and make it warmer, wider or punchier', wish: 'Pick a style' },
      { place: 'parts', name: 'Vocals, drums, bass', hint: 'Turn each one up or down, add stems, or sing over it', wish: 'Turn the vocals up, or sing over it' },
      { place: 'eq', name: 'Equaliser', hint: 'More or less of any range, from the deepest bass to the highest highs', wish: 'Take out boom, mud or harshness' },
      { place: 'time', name: 'Part by part', hint: 'Change the chorus, the intro or any other part by itself', wish: 'Make just the chorus louder' },
      { place: 'match', name: 'Match a song', hint: 'Sound like a song you like, or like your own releases', wish: 'Sound like a song you like' },
    ],
  },
  {
    id: 'loudness', name: 'Loudness', hint: 'Make it as loud as the place it goes to',
    tabs: [{ place: 'loudness', name: 'Loudness', hint: 'Choose where the song will be played', wish: 'Choose where it will be played' }],
  },
  {
    id: 'export', name: 'Export', hint: 'Save the finished master',
    tabs: [
      { place: 'export', name: 'Audio file', hint: 'Choose a format, add a cover and save the file', wish: 'Choose a format, add a cover' },
      { place: 'video', name: 'Video', hint: 'A video of the song, for YouTube, Shorts, Reels and TikTok', wish: 'Make a video for YouTube or TikTok' },
    ],
  },
];

export const PLACES: readonly Place[] = ['start', ...STEPS.flatMap((s) => s.tabs.map((t) => t.place))];

/** The step a place belongs to; null for the overview. */
export function stepOf(place: Place): Step | null {
  return STEPS.find((s) => s.tabs.some((t) => t.place === place)) ?? null;
}

/** The step after this one, or null after the last. */
export function nextStep(step: Step): Step | null {
  return STEPS[STEPS.indexOf(step) + 1] ?? null;
}

/** The tab each step opens on until you have been to another one. */
export const FIRST_TABS: Readonly<Record<StepId, Place>> = {
  clean: 'problems', sound: 'style', loudness: 'loudness', export: 'export',
};
