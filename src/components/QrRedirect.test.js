import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import QrRedirect from './QrRedirect';

afterEach(() => vi.unstubAllEnvs());
const show = (go) =>
  render(
    <MemoryRouter initialEntries={['/q/card']}>
      <Routes>
        <Route path="/q/:slug" element={<QrRedirect go={go} />} />
      </Routes>
    </MemoryRouter>
  );

test('forwards a QR visit to the API host', () => {
  vi.stubEnv('REACT_APP_API_BASE', 'https://api.example.test');
  const go = vi.fn();
  show(go);
  expect(go).toHaveBeenCalledWith('https://api.example.test/q/card');
});

test('without a separate API host it does not loop', () => {
  const go = vi.fn();
  show(go);
  expect(go).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: /home/i })).toBeInTheDocument();
});
