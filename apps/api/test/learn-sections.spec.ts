// D5 on core_course_get_contents (quizSections): a section is kept when it holds a quiz, directly or in a subsection.
import './test-env.js';
import { describe, expect, it } from 'vitest';
import { quizSections } from '../src/learn/learn.controller.js';

const quiz = (id: number) => ({ id, name: `Quiz ${id}`, modname: 'quiz', visible: 1, uservisible: true, visibleoncoursepage: 1, completion: 0 });
const subsection = (id: number, sectionid: number) => ({ id, name: `Part ${id}`, modname: 'subsection', visible: 1, uservisible: true, customdata: `{"sectionid":"${sectionid}"}` });

describe('quizSections', () => {
  it('keeps a section whose only quizzes are in a subsection; drops one whose subsection has none', () => {
    const out = quizSections([
      { id: 70, name: 'Week 2', section: 1, summary: '', modules: [subsection(700, 71)] },
      { id: 71, name: 'Exams', section: 2, component: 'mod_subsection', modules: [quiz(710), quiz(711)] },
      { id: 72, name: 'Week 3', section: 3, summary: '', modules: [subsection(720, 73), { id: 721, name: 'Notes', modname: 'page' }] },
      { id: 73, name: 'Reading', section: 4, component: 'mod_subsection', modules: [{ id: 730, name: 'Lesson', modname: 'page' }] },
    ] as Parameters<typeof quizSections>[0]);
    expect(out.map((s) => s.id)).toEqual([70]);
    expect(out[0]!.items).toMatchObject([{ sub: { id: 71, name: 'Exams', quizzes: [{ id: 710 }, { id: 711 }] } }]);
  });
});
