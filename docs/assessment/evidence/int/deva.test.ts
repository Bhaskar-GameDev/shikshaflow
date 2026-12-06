import { it } from 'vitest';
import { parseLocal } from '/home/user/shikshaflow/src/agent/localParser';
it('devanagari vs roman', () => {
  for (const t of ['रवि नहीं आया, एमडीएम तीस', 'Ravi nahi aaya, MDM tees', 'రవి రాలేదు', 'Ravi raledu']) {
    const r = parseLocal(t);
    console.log('[INT] parseLocal', t, '=>', JSON.stringify({ abs: r.absentees, mdm: r.mdmCount, lang: r.language }));
  }
});
