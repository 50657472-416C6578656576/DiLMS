import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Answer, Question } from '../api';
import { AnswerField } from './AnswerField';

afterEach(cleanup);
const question: Question = {
  kind: 'order',
  prompt: 'Put in order',
  options: [
    { id: 1, text: 'I' },
    { id: 2, text: 'know' },
    { id: 3, text: 'I' },
  ],
};
it('finishes the transferred order draft without merging repeated words or editing on load', () => {
  const send = vi.fn();
  function Saved() {
    const [answer, set] = useState<Answer>({ type: 'order', value: [1, 3] });
    return (
      <AnswerField
        question={question}
        answer={answer}
        edit={(value, now) => {
          set(value);
          send(value, now);
        }}
      />
    );
  }
  render(<Saved />);
  expect(screen.getAllByText('I')).toHaveLength(2);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Добавить «know»' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'order', value: [1, 3, 2] }, true);
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['I', 'I', 'know']);
  expect(screen.queryByRole('button', { name: /Добавить/ })).toBeNull();
});
it('includes the other occurrence by id even when its label is already present', () => {
  const send = vi.fn();
  render(<AnswerField question={question} answer={{ type: 'order', value: [3, 2] }} edit={send} />);
  fireEvent.click(screen.getByRole('button', { name: 'Добавить «I»' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'order', value: [3, 2, 1] }, true);
});
