// Names NOT in 6A roster: does the planner silently resolve them to a real student?
import { turn, describe } from './harness';
import { splitByClass } from '/home/user/shikshaflow/src/agent/multiClass';
const names = ['Ramesh','Rajesh','Mahesh','Naresh','Priyanka','Anil','Sunil','Kavita','Ramya','Rani','Sai','Deepa','Ravi Shankar','Kiran Kumar','Meenakshi','Arjun Kumar','Pooja Reddy','Divya Rao','Rahul','Imran','Farha','Sneha Reddy'];
let silent = 0;
for (const n of names) {
  const d = describe(await turn(`${n} absent`));
  if (/ABSENT=/.test(d) && !/AMB:/.test(d)) silent++;
  console.log(n.padEnd(14), d);
}
console.log(`silently resolved to a real student: ${silent}/${names.length}`);
for (const t of ['Class 6A: Ravi Kumar absent. Note: 3B ke bacche bhi aaj aaye', '6A aur 3B dono mein sab present']) {
  for (const s of splitByClass(t, ['6A','3B'])) console.log('seg', s.label, JSON.stringify(s.text), '->', describe(await turn(s.text, { label: s.label as any })));
}
