/**
 * The four one-tap demo scenarios on the home screen. Each plays the full voice flow
 * (listening -> transcript -> result card -> spoken summary) without a mic or API key.
 * Written for demo class 6A (40 students); see demoScenarios.test.ts.
 */
export interface DemoScenario {
  id: string;
  label: string;
  hint: string;
  /** What the teacher "says". */
  transcript: string;
  /** Switches the simulated classroom noise on, so the noise gate rejects it. */
  noisy: boolean;
}

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: 'hinglish',
    label: 'Hinglish',
    hint: 'Attendance + meals + parent SMS',
    transcript:
      'Class 6A attendance: Ravi Kumar aur Seeta absent hain. Total 38 present. Mid day meal 38. Ravi Kumar ke parents ko message bhejo',
    noisy: false,
  },
  {
    id: 'tenglish',
    label: 'Tenglish',
    hint: 'Telugu-English mix',
    transcript: '6A lo Arjun Reddy mariyu Meena raledu, 38 mandi vacharu, mid day meal 37, Arjun parents ki SMS pampu',
    noisy: false,
  },
  {
    id: 'which-ravi',
    label: 'Which Ravi?',
    hint: 'Two Ravis - agent asks',
    transcript: 'Ravi absent, 39 present, MDM 39',
    noisy: false,
  },
  {
    id: 'multi-grade',
    label: 'Multi-grade',
    hint: 'Two classes, one sentence',
    transcript: '6A mein Ravi Kumar aur Seeta absent, 38 present, MDM 38. 3B mein Aarav aur Diya absent, 30 present, MDM 30',
    noisy: false,
  },
  {
    id: 'noisy',
    label: 'Noisy class',
    hint: 'Garbled audio is rejected',
    transcript: 'Class 6A... kshhh... avi ##### absen... [shor] ...MDM ??? kshhh',
    noisy: true,
  },
];
