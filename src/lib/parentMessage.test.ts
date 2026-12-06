import { describe, expect, it } from 'vitest';
import { parentMessage } from './insights';

describe('needs-attention parent message (SF-30)', () => {
  it('a reading-only flag does not claim the child was absent', () => {
    const m = parentMessage('Chandu Rao', '6A', ['Reading accuracy 62%']);
    expect(m).not.toMatch(/absent/i);
    expect(m).toContain('needs some extra help with reading');
  });
  it('names the real reasons', () => {
    const m = parentMessage('Ganesh Babu', '6A', ['Absent 3 days in a row', 'Below pass in 2 subjects']);
    expect(m).toContain('Ganesh has been absent for 3 days in a row and is finding 2 subjects difficult');
  });
});
