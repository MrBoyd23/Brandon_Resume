import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import ContactForm from './html';

vi.mock('react-google-recaptcha', async () => {
  const React = await import('react');
  return {
    default: React.forwardRef(({ onChange }, ref) => {
      React.useImperativeHandle(ref, () => ({ reset: () => {} }));
      return (
        <button type="button" onClick={() => onChange('captcha-token')}>
          solve captcha
        </button>
      );
    }),
  };
});

afterEach(() => vi.unstubAllGlobals());

function fill() {
  fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Ada' } });
  fireEvent.change(screen.getByLabelText(/email address/i), {
    target: { value: 'ada@example.com' },
  });
  fireEvent.change(document.getElementById('message'), { target: { value: 'Hi there' } });
  fireEvent.click(screen.getByText('solve captcha'));
  fireEvent.click(screen.getByRole('button', { name: /send message/i }));
}
const answer = (body, status, type = 'application/json') =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': type } }))
  );

test('sends the message and only then reports success', async () => {
  answer('{"ok":true}', 200);
  render(<ContactForm />);
  fill();
  await screen.findByText(/message sent/i);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    name: 'Ada',
    captchaToken: 'captcha-token',
  });
});

test.each([
  ['a server error', '{"error":"x"}', 500, 'application/json'],
  ['the SPA page', '<!doctype html>', 200, 'text/html'],
])(
  '%s shows the error, keeps the text and never claims success',
  async (_n, body, status, type) => {
    answer(body, status, type);
    render(<ContactForm />);
    fill();
    await screen.findByText(/something went wrong/i);
    expect(screen.queryByText(/message sent/i)).toBeNull();
    expect(screen.getByLabelText(/full name/i).value).toBe('Ada');
  }
);

test('has no attachment field', () => {
  render(<ContactForm />);
  expect(document.querySelector('input[type="file"]')).toBeNull();
});

test.each(['application/json', 'text/html'])(
  'a timeout (%s) says the mail server was too slow',
  async (type) => {
    answer('{"error":"x"}', 504, type);
    render(<ContactForm />);
    fill();
    await screen.findByText(/took too long/i);
    expect(screen.queryByText(/message sent/i)).toBeNull();
    expect(screen.getByLabelText(/full name/i).value).toBe('Ada');
  }
);
