import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Answer, Question } from '../api';
import { AnswerField, answerReady, display } from './AnswerField';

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
  fireEvent.click(screen.getByRole('button', { name: /Поменять местами 2/ }));
  expect(send).toHaveBeenLastCalledWith({ type: 'order', value: [1, 2, 3] }, true);
  fireEvent.click(screen.getByRole('button', { name: 'Убрать «I» из позиции 1' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'order', value: [2, 3] }, true);
  fireEvent.click(screen.getByRole('button', { name: 'Шаг назад' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'order', value: [2] }, true);
  fireEvent.click(screen.getByRole('button', { name: 'Сначала' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'order', value: [] }, true);
  expect(screen.getAllByRole('button', { name: 'Добавить «I»' })).toHaveLength(2);
});

it('swaps an occupied pair and keeps the question order in the answer preview', () => {
  const task: Question = {
    kind: 'match',
    prompt: 'Match',
    options: [
      { id: 1, text: 'one', side: 'left' },
      { id: 2, text: 'two', side: 'left' },
      { id: 3, text: 'II', side: 'right' },
      { id: 4, text: 'I', side: 'right' },
    ],
  };
  const edit = vi.fn();
  const previous: Answer = {
    type: 'match',
    value: [
      { left: 2, right: 4 },
      { left: 1, right: 3 },
    ],
  };
  const view = render(<AnswerField question={task} answer={previous} edit={edit} />);
  const variants = screen.getByRole('list', { name: 'Варианты для пар' });
  expect(Array.from(variants.children, (item) => item.textContent)).toEqual(['II', 'I']);
  fireEvent.change(screen.getByLabelText('one'), { target: { value: '4' } });
  const exchanged: Answer = {
    type: 'match',
    value: [
      { left: 2, right: 3 },
      { left: 1, right: 4 },
    ],
  };
  expect(edit).toHaveBeenCalledExactlyOnceWith(exchanged, true);
  expect(display(exchanged, task)).toBe('one — I\ntwo — II');
  expect(answerReady(task, exchanged)).toBe(true);
  const partial: Answer = { type: 'match', value: [{ left: 2, right: 3 }] };
  expect(answerReady(task, partial)).toBe(false);
  view.rerender(<AnswerField question={task} answer={partial} edit={edit} />);
  fireEvent.change(screen.getByLabelText('one'), { target: { value: '3' } });
  expect(edit).toHaveBeenLastCalledWith({ type: 'match', value: [{ left: 1, right: 3 }] }, true);
});

it('requires a selection or a non-blank response to every listening question', () => {
  const multi = { ...question, kind: 'multi' };
  expect(answerReady(multi, { type: 'multi', value: [] })).toBe(false);
  expect(answerReady(multi, { type: 'multi', value: [2] })).toBe(true);
  const task = {
    ...question,
    kind: 'listening',
    options: [
      { id: 1, text: 'When?' },
      { id: 2, text: 'Where?' },
    ],
  };
  const first = { id: 1, text: 'Today' };
  const second = { id: 2, text: 'Here' };
  expect(answerReady(task, { type: 'listening', value: [first] })).toBe(false);
  expect(answerReady(task, { type: 'listening', value: [first, { id: 2, text: ' ' }] })).toBe(false);
  const full: Answer = { type: 'listening', value: [second, first] };
  expect(answerReady(task, full)).toBe(true);
  expect(display(full, task)).toBe('When? — Today\nWhere? — Here');
  render(<AnswerField question={task} answer={full} edit={vi.fn()} />);
  expect(screen.getByLabelText<HTMLInputElement>('When?').maxLength).toBe(2000);
});
it('includes the other occurrence by id even when its label is already present', () => {
  const send = vi.fn();
  render(<AnswerField question={question} answer={{ type: 'order', value: [3, 2] }} edit={send} />);
  fireEvent.click(screen.getByRole('button', { name: 'Добавить «I»' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'order', value: [3, 2, 1] }, true);
});
