import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { NoProjects } from './Dashboard';

test('with no followed project, the screen says what a followed project is', () => {
  const screen = renderToStaticMarkup(createElement(NoProjects));
  expect(screen).toContain('No projects yet');
  expect(screen).toContain('topic “agent-team” without being archived');
});
