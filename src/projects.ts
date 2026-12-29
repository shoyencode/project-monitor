/** What GET /api/projects answers. The rules for the state and the counts are in docs/DECISIONS.md. */
export type Project = {
  name: string;
  url: string;
  state: 'In progress' | 'Blocked' | 'To do' | 'Done';
  currentWork: { number: number; title: string; url: string }[];
  done: number;
  left: number;
};

const UNREACHABLE = 'Check your connection, then try again.';

/** Fails with a sentence for the reader. */
export async function fetchProjects(): Promise<Project[] | 'signed-out'> {
  let response: Response;
  let answer: { projects?: Project[]; error?: string };
  try {
    response = await fetch('/api/projects');
    if (response.status === 401) return 'signed-out';
    answer = await response.json();
  } catch {
    throw new Error(UNREACHABLE);
  }
  if (!response.ok || !answer.projects) throw new Error(answer.error ?? UNREACHABLE);
  return answer.projects;
}
