export interface DemoChip {
  id: string;
  label: string;
  hint: string;
  transcript: string;
  /** When true the chip switches the simulated classroom noise on before running. */
  noisy: boolean;
}

export const DEMO_CHIPS: DemoChip[] = [
  {
    id: 'hinglish-admin',
    label: 'Hinglish Admin',
    hint: 'Attendance + MDM + parent SMS',
    transcript:
      'Class 6A: Ravi Kumar aur Sita absent hain, 10 present, MDM 9, Ravi Kumar ke parents ko SMS bhejo',
    noisy: false,
  },
  {
    id: 'tenglish-marks',
    label: 'Tenglish Marks',
    hint: 'Fuzzy name + mark over max',
    transcript: 'Unit Test 2 Maths marks: Ravi Kumar 18, Seeta 20, Arjun absent, Meena 25',
    noisy: false,
  },
  {
    id: 'ambiguous-name',
    label: 'Ambiguous Name',
    hint: 'Two Ravis in the class',
    transcript: 'Class 6A lo Ravi absent, MDM 10',
    noisy: false,
  },
  {
    id: 'daily-diary',
    label: 'Daily Diary',
    hint: "Teacher's diary entry",
    transcript:
      'Period 3 Class 6A: Fractions chapter complete kiya, 10 present, 3 students need extra practice',
    noisy: false,
  },
  {
    id: 'noisy-classroom',
    label: 'Noisy Classroom',
    hint: 'Garbled audio is rejected',
    transcript: 'Class 6A... kshhh... avi ##### absen... [shor] ...MDM ??? kshhh',
    noisy: true,
  },
];
