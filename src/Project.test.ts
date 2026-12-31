import { expect, test } from 'vitest';
import { statusChoices } from './Project';

test('the chosen status stays a choice when a new reading has no item with it', () => {
  expect(statusChoices([{ status: 'To do' }], 'Blocked')).toEqual(['Blocked', 'To do']);
});
